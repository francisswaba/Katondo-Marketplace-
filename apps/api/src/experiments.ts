import express, { type Router } from 'express';
import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import {
  assignVariant, experimentMetrics, experimentTemplate, experimentTemplates, visitorKeyPattern,
  type ExperimentMetric, type RunningExperiment,
} from '@katondo/contracts';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { measurementAllowed } from './analytics.js';
import { findPlatformUserId } from './identity.js';
import {
  compareProportions, sampleRatioCheck, sampleSizePerVariant, verdictFor, type MetricResult,
} from './experimentStats.js';

/**
 * A/B experiments.
 *
 * Public:  GET  /api/experiments?surface=web|app   running experiments (no personal data)
 *          POST /api/experiments/events            exposures and conversions from the website/app
 * Staff:   GET  /api/admin/experiments, POST /api/admin/experiments,
 *          PATCH /api/admin/experiments/:id, GET /api/admin/experiments/:id/results
 *
 * Nothing is stored unless activity measurement is on in /admin and for the person.
 * Without it, people still see their variant; they just aren't counted.
 */

const viewRoles = ['super_administrator', 'administrator', 'platform_operator', 'auditor'] as const;
const manageRoles = ['super_administrator', 'administrator', 'platform_operator'] as const;
const alpha = 0.05;
const retentionDays = 30;

type ExperimentRow = {
  id: string; template_key: string; name: string; hypothesis: string; status: 'draft' | 'running' | 'paused' | 'stopped';
  surfaces: string[]; variants: Array<{ key: string; name: string; weight: number }>; primary_metric: ExperimentMetric;
  guardrail_metrics: ExperimentMetric[]; traffic_percent: number; baseline_rate: string; min_detectable_effect: string;
  planned_units_per_variant: number; duration_days: number; started_at: Date | null; paused_at: Date | null; ends_at: Date | null;
  stopped_at: Date | null; stop_reason: string | null; decision: string | null; decision_note: string | null;
  results_snapshot: unknown; created_at: Date; updated_at: Date;
};

function unitHash(experimentId: string, visitorKey: string) {
  const secret = process.env.EXPERIMENT_UNIT_SECRET || process.env.ACTIVITY_IP_HASH_SECRET || 'katondo-experiments';
  return createHmac('sha256', secret).update(`${experimentId}:${visitorKey}`).digest('hex').slice(0, 40);
}

const metricSide = (metric: string) => experimentMetrics.find((item) => item.id === metric)?.side ?? 'buyer';

/* ---------- Running experiments, cached briefly ---------- */

let runningCache: { at: number; rows: ExperimentRow[] } = { at: 0, rows: [] };
async function runningExperiments(pool: Pool): Promise<ExperimentRow[]> {
  if (Date.now() - runningCache.at < 15_000) return runningCache.rows;
  const result = await pool.query<ExperimentRow>(`SELECT * FROM experiments WHERE status = 'running' AND (ends_at IS NULL OR ends_at > NOW())`);
  runningCache = { at: Date.now(), rows: result.rows };
  return result.rows;
}
export function clearExperimentCache() { runningCache = { at: 0, rows: [] }; }

export function publicShape(row: ExperimentRow): RunningExperiment {
  return { id: row.id, key: row.template_key, trafficPercent: row.traffic_percent, variants: row.variants.map((variant) => ({ key: variant.key, weight: variant.weight })) };
}

/* ---------- Results ---------- */

export async function computeResults(pool: Pool, row: ExperimentRow) {
  const units = await pool.query<{ variant_key: string; units: string }>(
    `SELECT variant_key, COUNT(*) AS units FROM experiment_units WHERE experiment_id = $1 GROUP BY variant_key`, [row.id]);
  const conversions = await pool.query<{ variant_key: string; metric: string; converted: string }>(`
    SELECT u.variant_key, c.metric, COUNT(*) AS converted FROM experiment_conversions c
    JOIN experiment_units u ON u.experiment_id = c.experiment_id AND u.unit_hash = c.unit_hash
    WHERE c.experiment_id = $1 GROUP BY u.variant_key, c.metric`, [row.id]);
  const daily = await pool.query<{ day: string; variant_key: string; units: string }>(`
    SELECT to_char(first_exposed_at AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS day, variant_key, COUNT(*) AS units
    FROM experiment_units WHERE experiment_id = $1 GROUP BY 1, 2 ORDER BY 1`, [row.id]);

  const unitsBy = new Map(units.rows.map((item) => [item.variant_key, Number(item.units)]));
  const convertedBy = new Map(conversions.rows.map((item) => [`${item.variant_key}:${item.metric}`, Number(item.converted)]));
  const control = row.variants[0];
  const comparisons = Math.max(1, row.variants.length - 1);
  const adjustedAlpha = alpha / comparisons;

  const metricResult = (metric: string, role: 'primary' | 'guardrail'): MetricResult => ({
    metric, role,
    variants: row.variants.map((variant) => {
      const n = unitsBy.get(variant.key) ?? 0; const c = convertedBy.get(`${variant.key}:${metric}`) ?? 0;
      const comparison = variant.key === control.key ? null
        : compareProportions(convertedBy.get(`${control.key}:${metric}`) ?? 0, unitsBy.get(control.key) ?? 0, c, n, role === 'primary' ? adjustedAlpha : alpha);
      const significant = Boolean(comparison && comparison.pValue < (role === 'primary' ? adjustedAlpha : alpha));
      return { key: variant.key, units: n, converted: c, rate: n ? c / n : 0, comparison, significant };
    }),
  });

  const primary = metricResult(row.primary_metric, 'primary');
  const guardrails = row.guardrail_metrics.map((metric) => metricResult(metric, 'guardrail'));
  const srm = sampleRatioCheck(row.variants.map((variant) => unitsBy.get(variant.key) ?? 0), row.variants.map((variant) => variant.weight));
  const verdict = verdictFor({ primary, guardrails, plannedUnitsPerVariant: row.planned_units_per_variant, srmMismatch: srm.mismatch, stopped: row.status === 'stopped', names: Object.fromEntries(row.variants.map((variant) => [variant.key, variant.name])) });
  return {
    computedAt: new Date().toISOString(),
    totalUnits: [...unitsBy.values()].reduce((sum, value) => sum + value, 0),
    plannedUnitsPerVariant: row.planned_units_per_variant,
    alpha: adjustedAlpha,
    metrics: [primary, ...guardrails],
    sampleRatio: srm,
    verdict,
    daily: daily.rows.map((item) => ({ day: item.day, variant: item.variant_key, units: Number(item.units) })),
  };
}

function shapeForStaff(row: ExperimentRow, unitsSoFar?: number) {
  const template = experimentTemplate(row.template_key);
  return {
    id: row.id, key: row.template_key, name: row.name, hypothesis: row.hypothesis, status: row.status,
    principle: template?.principle ?? '', wired: Boolean(template?.wired),
    surfaces: row.surfaces, variants: row.variants, primaryMetric: row.primary_metric, guardrailMetrics: row.guardrail_metrics,
    trafficPercent: row.traffic_percent, baselineRate: Number(row.baseline_rate), minDetectableEffect: Number(row.min_detectable_effect),
    plannedUnitsPerVariant: row.planned_units_per_variant, durationDays: row.duration_days,
    startedAt: row.started_at, pausedAt: row.paused_at, endsAt: row.ends_at, stoppedAt: row.stopped_at, stopReason: row.stop_reason,
    decision: row.decision, decisionNote: row.decision_note, createdAt: row.created_at, updatedAt: row.updated_at,
    unitsSoFar: unitsSoFar ?? null,
  };
}

async function stopExperiment(pool: Pool, row: ExperimentRow, reason: 'staff' | 'time_up', actorUserId: string | null, decision?: string | null, note?: string | null) {
  const snapshot = await computeResults(pool, { ...row, status: 'stopped' });
  const result = await pool.query<ExperimentRow>(`
    UPDATE experiments SET status = 'stopped', stopped_at = NOW(), stop_reason = $2, decision = $3, decision_note = $4,
      results_snapshot = $5, updated_at = NOW()
    WHERE id = $1 AND status IN ('running', 'paused') RETURNING *`, [row.id, reason, decision ?? null, note ?? null, snapshot]);
  await pool.query(`INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id, details) VALUES ($1, 'experiment.stopped', 'experiment', $2, $3)`,
    [actorUserId, row.id, { reason, decision: decision ?? null, totalUnits: snapshot.totalUnits, verdict: snapshot.verdict.kind }]);
  clearExperimentCache();
  return result.rows[0] ?? null;
}

/* ---------- Router ---------- */

export function createExperimentsRouter(pool: Pool, authenticate: express.RequestHandler, optionalAuthenticate: express.RequestHandler): Router {
  const router = express.Router();

  router.get('/api/experiments', async (request, response) => {
    const surface = request.query.surface === 'app' ? 'app' : 'web';
    try {
      const rows = await runningExperiments(pool);
      response.set('Cache-Control', 'public, max-age=30');
      response.json({ experiments: rows.filter((row) => row.surfaces.includes(surface)).map(publicShape) });
    } catch (error) {
      console.error('Experiment list failed', (error as Error).message);
      // Nobody is in an experiment if this fails: everyone sees the normal design.
      response.json({ experiments: [] });
    }
  });

  router.post('/api/experiments/events', optionalAuthenticate, async (request: AuthenticatedRequest, response) => {
    const visitorKey = typeof request.body?.visitorKey === 'string' ? request.body.visitorKey : '';
    const surface = request.body?.surface === 'app' ? 'app' : 'web';
    const events = Array.isArray(request.body?.events) ? request.body.events.slice(0, 20) : [];
    if (!visitorKeyPattern.test(visitorKey) || !events.length) return void response.status(202).json({ recorded: 0 });
    let recorded = 0;
    try {
      const rows = (await runningExperiments(pool)).filter((row) => row.surfaces.includes(surface));
      if (!rows.length) return void response.status(202).json({ recorded: 0 });
      const userId = request.user ? await findPlatformUserId(pool, request.user).catch(() => null) : null;
      const allowed = new Map<string, boolean>();
      const allow = async (side: 'buyer' | 'seller') => {
        if (!allowed.has(side)) allowed.set(side, await measurementAllowed(pool, side, userId));
        return allowed.get(side)!;
      };
      for (const event of events) {
        if (event?.type === 'exposure') {
          const row = rows.find((item) => item.template_key === event.experiment);
          if (!row) continue;
          const variant = assignVariant(publicShape(row), visitorKey);
          if (!variant || !(await allow(metricSide(row.primary_metric)))) continue;
          const inserted = await pool.query(`INSERT INTO experiment_units (experiment_id, unit_hash, variant_key, surface) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
            [row.id, unitHash(row.id, visitorKey), variant, surface]);
          recorded += inserted.rowCount ?? 0;
        } else if (event?.type === 'conversion') {
          const metric = event.metric as string;
          if (!experimentMetrics.some((item) => item.id === metric) || !(await allow(metricSide(metric)))) continue;
          for (const row of rows) {
            if (row.primary_metric !== metric && !row.guardrail_metrics.includes(metric as ExperimentMetric)) continue;
            // Counted only for visitors who were shown the experiment first.
            const inserted = await pool.query(`
              INSERT INTO experiment_conversions (experiment_id, unit_hash, metric)
              SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM experiment_units WHERE experiment_id = $1 AND unit_hash = $2)
              ON CONFLICT DO NOTHING`, [row.id, unitHash(row.id, visitorKey), metric]);
            recorded += inserted.rowCount ?? 0;
          }
        }
      }
    } catch (error) {
      console.error('Experiment events failed', (error as Error).message);
    }
    response.status(202).json({ recorded });
  });

  const view = requireAnyRole([...viewRoles]);
  const manage = requireAnyRole([...manageRoles]);

  router.get('/api/admin/experiments', authenticate, view, async (request: AuthenticatedRequest, response) => {
    try {
      const rows = await pool.query<ExperimentRow & { units_so_far: string }>(`
        SELECT e.*, (SELECT COUNT(*) FROM experiment_units u WHERE u.experiment_id = e.id) AS units_so_far
        FROM experiments e ORDER BY CASE e.status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, e.created_at DESC LIMIT 100`);
      response.json({
        canManage: Boolean(request.user?.roles.some((role) => (manageRoles as readonly string[]).includes(role))),
        templates: experimentTemplates,
        metrics: experimentMetrics,
        experiments: rows.rows.map((row) => shapeForStaff(row, Number(row.units_so_far))),
      });
    } catch (error) {
      console.error('Experiments list failed', (error as Error).message);
      response.status(503).json({ error: 'Experiments are temporarily unavailable.' });
    }
  });

  router.post('/api/admin/experiments', authenticate, manage, async (request: AuthenticatedRequest, response) => {
    const body = request.body ?? {};
    const template = experimentTemplate(String(body.templateKey ?? ''));
    if (!template) return void response.status(400).json({ error: 'Choose an experiment from the list.' });
    const trafficPercent = Math.round(Number(body.trafficPercent ?? 100));
    const durationDays = Math.round(Number(body.durationDays ?? 14));
    const baselineRate = Number(body.baselineRate);
    const minDetectableEffect = Number(body.minDetectableEffect ?? 0.2);
    if (!(trafficPercent >= 1 && trafficPercent <= 100)) return void response.status(400).json({ error: 'Traffic share must be between 1% and 100%.' });
    if (!(durationDays >= 7 && durationDays <= 28)) return void response.status(400).json({ error: 'Run it for 7 to 28 days: at least a full week so weekdays and weekends both count.' });
    if (!(baselineRate >= 0.001 && baselineRate <= 0.9)) return void response.status(400).json({ error: 'Enter today’s rate for the main metric, between 0.1% and 90%.' });
    if (!(minDetectableEffect >= 0.05 && minDetectableEffect <= 2)) return void response.status(400).json({ error: 'The smallest change worth finding must be between 5% and 200%.' });
    const weightsIn = (body.weights && typeof body.weights === 'object') ? body.weights as Record<string, unknown> : {};
    const variants = template.variants.map((variant) => ({ key: variant.key, name: variant.name, weight: Math.round(Number(weightsIn[variant.key] ?? 50)) }));
    if (variants.some((variant) => !(variant.weight >= 1 && variant.weight <= 100))) return void response.status(400).json({ error: 'Each variant needs a weight from 1 to 100.' });
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : template.name;
    const hypothesis = typeof body.hypothesis === 'string' && body.hypothesis.trim() ? body.hypothesis.trim().slice(0, 1000) : template.hypothesis;
    const planned = sampleSizePerVariant(baselineRate, minDetectableEffect, alpha / Math.max(1, variants.length - 1));
    if (!Number.isFinite(planned) || planned > 5_000_000) return void response.status(400).json({ error: 'That would need millions of visitors. Look for a bigger change, or a metric that happens more often.' });
    try {
      const actor = await findPlatformUserId(pool, request.user!);
      const result = await pool.query<ExperimentRow>(`
        INSERT INTO experiments (template_key, name, hypothesis, surfaces, variants, primary_metric, guardrail_metrics, traffic_percent,
          baseline_rate, min_detectable_effect, planned_units_per_variant, duration_days, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [template.key, name, hypothesis, template.surfaces, JSON.stringify(variants), template.primaryMetric, template.guardrailMetrics,
        trafficPercent, baselineRate, minDetectableEffect, planned, durationDays, actor]);
      await pool.query(`INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id, details) VALUES ($1, 'experiment.created', 'experiment', $2, $3)`,
        [actor, result.rows[0].id, { templateKey: template.key, trafficPercent, durationDays, weights: variants.map((variant) => variant.weight) }]);
      response.status(201).json({ experiment: shapeForStaff(result.rows[0], 0) });
    } catch (error) {
      console.error('Experiment create failed', (error as Error).message);
      response.status(503).json({ error: 'The experiment could not be saved.' });
    }
  });

  router.patch('/api/admin/experiments/:id', authenticate, manage, async (request: AuthenticatedRequest, response) => {
    const action = String(request.body?.action ?? '');
    try {
      const found = await pool.query<ExperimentRow>(`SELECT * FROM experiments WHERE id = $1`, [request.params.id]);
      const row = found.rows[0];
      if (!row) return void response.status(404).json({ error: 'Experiment not found.' });
      const actor = await findPlatformUserId(pool, request.user!);
      const audit = (type: string, details: Record<string, unknown>) => pool.query(
        `INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id, details) VALUES ($1, $2, 'experiment', $3, $4)`, [actor, type, row.id, details]);
      let updated: ExperimentRow | undefined;

      if (action === 'start') {
        if (row.status !== 'draft') return void response.status(409).json({ error: 'Only a draft can be started.' });
        if (!experimentTemplate(row.template_key)?.wired) return void response.status(409).json({ error: 'The website and app don’t show this experiment’s variants yet. A developer has to build them first.' });
        try {
          updated = (await pool.query<ExperimentRow>(`UPDATE experiments SET status = 'running', started_at = NOW(), ends_at = NOW() + make_interval(days => duration_days), updated_at = NOW() WHERE id = $1 AND status = 'draft' RETURNING *`, [row.id])).rows[0];
        } catch (error) {
          if ((error as { code?: string }).code === '23505') return void response.status(409).json({ error: 'This experiment is already running. Stop that one first.' });
          throw error;
        }
        await audit('experiment.started', { trafficPercent: row.traffic_percent });
      } else if (action === 'pause') {
        if (row.status !== 'running') return void response.status(409).json({ error: 'Only a running experiment can be paused.' });
        updated = (await pool.query<ExperimentRow>(`UPDATE experiments SET status = 'paused', paused_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [row.id])).rows[0];
        await audit('experiment.paused', {});
      } else if (action === 'resume') {
        if (row.status !== 'paused') return void response.status(409).json({ error: 'Only a paused experiment can be resumed.' });
        // The time it was paused is added back, so it still gets its planned run.
        updated = (await pool.query<ExperimentRow>(`UPDATE experiments SET status = 'running', ends_at = ends_at + (NOW() - paused_at), paused_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`, [row.id])).rows[0];
        await audit('experiment.resumed', {});
      } else if (action === 'traffic') {
        const next = Math.round(Number(request.body?.trafficPercent));
        if (!(next >= 1 && next <= 100)) return void response.status(400).json({ error: 'Traffic share must be between 1% and 100%.' });
        if (row.status === 'stopped') return void response.status(409).json({ error: 'This experiment has stopped.' });
        // Lowering it would drop people who already saw a variant, which skews the results.
        if (row.status !== 'draft' && next < row.traffic_percent) return void response.status(409).json({ error: 'Once started, the traffic share can only go up. Pause it instead.' });
        updated = (await pool.query<ExperimentRow>(`UPDATE experiments SET traffic_percent = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [row.id, next])).rows[0];
        await audit('experiment.traffic_changed', { from: row.traffic_percent, to: next });
      } else if (action === 'stop') {
        if (row.status !== 'running' && row.status !== 'paused') return void response.status(409).json({ error: 'Only a running or paused experiment can be stopped.' });
        const decision = typeof request.body?.decision === 'string' ? request.body.decision.slice(0, 80) : null;
        const allowedDecisions = [...row.variants.map((variant) => `ship:${variant.key}`), 'inconclusive'];
        if (decision && !allowedDecisions.includes(decision)) return void response.status(400).json({ error: 'Choose what to do with the result.' });
        const note = typeof request.body?.note === 'string' ? request.body.note.trim().slice(0, 2000) || null : null;
        updated = (await stopExperiment(pool, row, 'staff', actor ?? null, decision, note)) ?? undefined;
      } else if (action === 'discard') {
        if (row.status !== 'draft') return void response.status(409).json({ error: 'Only a draft can be deleted.' });
        await pool.query(`DELETE FROM experiments WHERE id = $1 AND status = 'draft'`, [row.id]);
        await audit('experiment.discarded', {});
        return void response.json({ deleted: true });
      } else {
        return void response.status(400).json({ error: 'Unknown action.' });
      }
      clearExperimentCache();
      response.json({ experiment: updated ? shapeForStaff(updated) : null });
    } catch (error) {
      console.error('Experiment change failed', (error as Error).message);
      response.status(503).json({ error: 'The experiment could not be changed.' });
    }
  });

  router.get('/api/admin/experiments/:id/results', authenticate, view, async (request, response) => {
    try {
      const found = await pool.query<ExperimentRow>(`SELECT * FROM experiments WHERE id = $1`, [request.params.id]);
      const row = found.rows[0];
      if (!row) return void response.status(404).json({ error: 'Experiment not found.' });
      // A stopped experiment shows the counts frozen when it stopped (raw rows are deleted after 30 days).
      const results = row.status === 'stopped' && row.results_snapshot ? row.results_snapshot : await computeResults(pool, row);
      response.json({ experiment: shapeForStaff(row), results });
    } catch (error) {
      console.error('Experiment results failed', (error as Error).message);
      response.status(503).json({ error: 'Results are temporarily unavailable.' });
    }
  });

  return router;
}

/** Stops experiments whose time is up, and deletes visitor rows older than 30 days. */
export function startExperimentJobs(pool: Pool) {
  let busy = false;
  const run = async () => {
    if (busy) return; busy = true;
    const client = await pool.connect().catch(() => null);
    if (!client) { busy = false; return; }
    try {
      if (!(await client.query(`SELECT pg_try_advisory_lock(727003) AS ok`)).rows[0].ok) return;
      try {
        const due = await pool.query<ExperimentRow>(`SELECT * FROM experiments WHERE status = 'running' AND ends_at <= NOW()`);
        for (const row of due.rows) await stopExperiment(pool, row, 'time_up', null);
        await pool.query(`DELETE FROM experiment_units WHERE first_exposed_at < NOW() - make_interval(days => $1)`, [retentionDays]);
      } finally {
        await client.query(`SELECT pg_advisory_unlock(727003)`).catch(() => undefined);
      }
    } catch (error) {
      console.error('Experiment jobs failed', (error as Error).message);
    } finally {
      client.release(); busy = false;
    }
  };
  void run();
  const timer = setInterval(run, 10 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
