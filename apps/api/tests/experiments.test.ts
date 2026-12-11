// Statistics and assignment run anywhere. The database test needs DATABASE_URL (all migrations applied).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { assignVariant, experimentHash } from '@katondo/contracts';
import {
  chiSquarePValue, compareProportions, normalCdf, normalQuantile, sampleRatioCheck, sampleSizePerVariant, verdictFor,
} from '../src/experimentStats.js';

const close = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('normal distribution helpers match published values', () => {
  close(normalCdf(1.959964), 0.975, 1e-6);
  close(normalCdf(0), 0.5, 1e-9);
  close(normalQuantile(0.975), 1.959964, 1e-5);
  close(normalQuantile(0.8), 0.841621, 1e-5);
  close(normalQuantile(0.01), -2.326348, 1e-5);
});

test('chi-square p-values match tables', () => {
  close(chiSquarePValue(3.841, 1), 0.05, 1e-3);
  close(chiSquarePValue(10.828, 1), 0.001, 1e-4);
  close(chiSquarePValue(5.991, 2), 0.05, 1e-3);
});

test('two-proportion z-test matches a worked example', () => {
  // 200/2000 vs 250/2000: pooled z ≈ 2.502, p ≈ 0.0124.
  const result = compareProportions(200, 2000, 250, 2000)!;
  close(result.difference, 0.025, 1e-12);
  close(result.relativeLift!, 0.25, 1e-12);
  close(result.pValue, 0.01235, 2e-4);
  assert.ok(result.low > 0 && result.high > result.low);
  assert.equal(compareProportions(0, 0, 1, 10), null);
  assert.equal(compareProportions(0, 100, 0, 100)!.pValue, 1);
});

test('sample size matches the standard formula', () => {
  // 5% → 6% at 95%/80% needs about 8,155 per group.
  close(sampleSizePerVariant(0.05, 0.2), 8155, 15);
  assert.ok(sampleSizePerVariant(0.05, 0.1) > sampleSizePerVariant(0.05, 0.2));
  assert.ok(sampleSizePerVariant(0.05, 0.2, 0.025) > sampleSizePerVariant(0.05, 0.2));
});

test('sample ratio check catches a broken split and passes a fair one', () => {
  assert.equal(sampleRatioCheck([5000, 5050], [50, 50]).mismatch, false);
  assert.equal(sampleRatioCheck([5000, 5600], [50, 50]).mismatch, true);
  assert.equal(sampleRatioCheck([10, 30], [50, 50]).mismatch, false); // too few to judge
});

test('assignment is stable, independent of traffic and evenly split', () => {
  const experiment = { id: '7f1c4b8e-1111-4c4c-9a9a-123456789abc', trafficPercent: 100, variants: [{ key: 'control', weight: 50 }, { key: 'focused', weight: 50 }] };
  const counts: Record<string, number> = { control: 0, focused: 0 };
  for (let index = 0; index < 20000; index += 1) {
    const visitor = `visitor${index.toString(36).padStart(12, '0')}`;
    const variant = assignVariant(experiment, visitor)!;
    counts[variant] += 1;
    assert.equal(assignVariant(experiment, visitor), variant);
    // Raising traffic from 30% to 100% never moves anyone already in.
    const atThirty = assignVariant({ ...experiment, trafficPercent: 30 }, visitor);
    if (atThirty) assert.equal(atThirty, variant);
  }
  assert.equal(sampleRatioCheck([counts.control, counts.focused], [50, 50]).mismatch, false, JSON.stringify(counts));
  let inTraffic = 0;
  for (let index = 0; index < 20000; index += 1) if (assignVariant({ ...experiment, trafficPercent: 25 }, `v${index}abcdefghijklmnop`)) inTraffic += 1;
  close(inTraffic / 20000, 0.25, 0.015);
  assert.equal(assignVariant(experiment, ''), null);
  assert.ok(experimentHash('a') >= 0 && experimentHash('a') < 1);
});

test('verdict refuses to call a winner early and respects guardrails', () => {
  const metric = (units: number, controlConverted: number, variantConverted: number, role: 'primary' | 'guardrail' = 'primary') => {
    const comparison = compareProportions(controlConverted, units, variantConverted, units)!;
    return {
      metric: role === 'primary' ? 'checkout_started' : 'order_placed', role,
      variants: [
        { key: 'control', units, converted: controlConverted, rate: controlConverted / units, comparison: null, significant: false },
        { key: 'tactile', units, converted: variantConverted, rate: variantConverted / units, comparison, significant: comparison.pValue < 0.05 },
      ],
    };
  };
  assert.equal(verdictFor({ primary: metric(1000, 100, 160), guardrails: [], plannedUnitsPerVariant: 5000, srmMismatch: false, stopped: false }).kind, 'collecting');
  assert.equal(verdictFor({ primary: metric(6000, 600, 720), guardrails: [], plannedUnitsPerVariant: 5000, srmMismatch: false, stopped: false }).kind, 'winner');
  assert.equal(verdictFor({ primary: metric(6000, 600, 720), guardrails: [metric(6000, 300, 220, 'guardrail')], plannedUnitsPerVariant: 5000, srmMismatch: false, stopped: false }).kind, 'no_difference');
  assert.equal(verdictFor({ primary: metric(6000, 600, 480), guardrails: [], plannedUnitsPerVariant: 5000, srmMismatch: false, stopped: false }).kind, 'control_better');
  assert.equal(verdictFor({ primary: metric(6000, 600, 610), guardrails: [], plannedUnitsPerVariant: 5000, srmMismatch: false, stopped: false }).kind, 'no_difference');
  assert.equal(verdictFor({ primary: metric(6000, 600, 720), guardrails: [], plannedUnitsPerVariant: 5000, srmMismatch: true, stopped: false }).kind, 'broken');
});

const url = process.env.DATABASE_URL;
test('events are stored only with consent, conversions only after exposure, results add up', { skip: !url }, async () => {
  const { default: express } = await import('express');
  const { createExperimentsRouter, clearExperimentCache } = await import('../src/experiments.js');
  const { clearAnalyticsSettingsCache } = await import('../src/analytics.js');
  const pool = new Pool({ connectionString: url });
  const tag = Math.random().toString(36).slice(2, 8);
  const staffSubject = `exp-staff-${tag}`;
  const staff = (await pool.query(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [staffSubject, `${staffSubject}@test.dev`])).rows[0].id;
  await pool.query(`UPDATE experiments SET status = 'stopped' WHERE template_key = 'home_category_choices' AND status IN ('running', 'paused')`);

  const app = express();
  app.use(express.json());
  const fakeAuth = (roles: string[]) => (request: express.Request, _response: express.Response, next: express.NextFunction) => {
    (request as unknown as { user: unknown }).user = { id: staffSubject, email: `${staffSubject}@test.dev`, roles, actorType: 'staff', permissions: [], emailVerified: true };
    next();
  };
  let roles = ['platform_operator'];
  app.use((request, response, next) => fakeAuth(roles)(request, response, next));
  const pass = (_request: express.Request, _response: express.Response, next: express.NextFunction) => next();
  app.use(createExperimentsRouter(pool, pass, (_request, _response, next) => next()));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, json: await response.json() as Record<string, any> };
  };
  try {
    // Auditors can look but not change anything.
    roles = ['auditor'];
    assert.equal((await call('/api/admin/experiments', 'POST', { templateKey: 'home_category_choices', baselineRate: 0.1 })).status, 403);
    roles = ['platform_operator'];

    assert.equal((await call('/api/admin/experiments', 'POST', { templateKey: 'nope', baselineRate: 0.1 })).status, 400);
    assert.equal((await call('/api/admin/experiments', 'POST', { templateKey: 'home_category_choices', baselineRate: 0.1, durationDays: 3 })).status, 400);
    const created = await call('/api/admin/experiments', 'POST', { templateKey: 'home_category_choices', baselineRate: 0.1, minDetectableEffect: 0.5, durationDays: 7 });
    assert.equal(created.status, 201);
    const id = created.json.experiment.id as string;
    assert.ok(created.json.experiment.plannedUnitsPerVariant > 0);

    // Unwired experiments can't start.
    const unwired = await call('/api/admin/experiments', 'POST', { templateKey: 'listing_trust_cues', baselineRate: 0.1 });
    assert.equal((await call(`/api/admin/experiments/${unwired.json.experiment.id}`, 'PATCH', { action: 'start' })).status, 409);
    assert.equal((await call(`/api/admin/experiments/${unwired.json.experiment.id}`, 'PATCH', { action: 'discard' })).status, 200);

    assert.equal((await call(`/api/admin/experiments/${id}`, 'PATCH', { action: 'start' })).status, 200);
    clearExperimentCache();
    const running = await call('/api/experiments?surface=web');
    assert.ok(running.json.experiments.some((item: { id: string }) => item.id === id));

    const visitors = Array.from({ length: 40 }, (_, index) => `v${tag}${index.toString().padStart(4, '0')}abcdefgh`);
    const send = (visitor: string, events: unknown[]) => call('/api/experiments/events', 'POST', { visitorKey: visitor, surface: 'web', events });

    // With buyer activity collection off, nothing is stored.
    await pool.query(`UPDATE activity_collection_settings SET collect_buyer_activity = FALSE WHERE singleton = TRUE`);
    clearAnalyticsSettingsCache();
    assert.equal((await send(visitors[0], [{ type: 'exposure', experiment: 'home_category_choices' }])).json.recorded, 0);

    await pool.query(`UPDATE activity_collection_settings SET collect_buyer_activity = TRUE WHERE singleton = TRUE`);
    clearAnalyticsSettingsCache();
    // A conversion before exposure doesn't count.
    assert.equal((await send(visitors[0], [{ type: 'conversion', metric: 'category_clicked' }])).json.recorded, 0);
    for (const visitor of visitors) await send(visitor, [{ type: 'exposure', experiment: 'home_category_choices' }]);
    // Exposure is once per visitor.
    assert.equal((await send(visitors[0], [{ type: 'exposure', experiment: 'home_category_choices' }])).json.recorded, 0);
    for (const visitor of visitors.slice(0, 10)) await send(visitor, [{ type: 'conversion', metric: 'category_clicked' }, { type: 'conversion', metric: 'category_clicked' }]);
    // A metric this experiment doesn't watch is ignored; a bad key is ignored.
    assert.equal((await send(visitors[0], [{ type: 'conversion', metric: 'added_to_cart' }])).json.recorded, 0);
    assert.equal((await send('bad key!', [{ type: 'exposure', experiment: 'home_category_choices' }])).json.recorded, 0);

    const results = await call(`/api/admin/experiments/${id}/results`);
    assert.equal(results.json.results.totalUnits, 40);
    const primary = results.json.results.metrics[0];
    assert.equal(primary.variants.reduce((sum: number, variant: { converted: number }) => sum + variant.converted, 0), 10);
    assert.equal(results.json.results.verdict.kind, 'collecting');

    // Stored hashes are not the visitor key.
    const stored = (await pool.query(`SELECT unit_hash FROM experiment_units WHERE experiment_id = $1`, [id])).rows.map((row) => row.unit_hash);
    assert.ok(!stored.some((hash: string) => visitors.includes(hash)));

    // Traffic can only go up once running; pause hides it; stop saves a snapshot.
    await call(`/api/admin/experiments/${id}`, 'PATCH', { action: 'traffic', trafficPercent: 100 });
    assert.equal((await call(`/api/admin/experiments/${id}`, 'PATCH', { action: 'traffic', trafficPercent: 50 })).status, 409);
    assert.equal((await call(`/api/admin/experiments/${id}`, 'PATCH', { action: 'pause' })).status, 200);
    clearExperimentCache();
    assert.ok(!(await call('/api/experiments?surface=web')).json.experiments.some((item: { id: string }) => item.id === id));
    assert.equal((await call(`/api/admin/experiments/${id}`, 'PATCH', { action: 'stop', decision: 'ship:focused', note: 'test' })).status, 200);
    const snapshot = (await pool.query(`SELECT results_snapshot, decision FROM experiments WHERE id = $1`, [id])).rows[0];
    assert.equal(snapshot.results_snapshot.totalUnits, 40);
    assert.equal(snapshot.decision, 'ship:focused');
    const audit = (await pool.query(`SELECT event_type FROM audit_events WHERE subject_id = $1 ORDER BY created_at`, [id])).rows.map((row) => row.event_type);
    assert.deepEqual(audit, ['experiment.created', 'experiment.started', 'experiment.traffic_changed', 'experiment.paused', 'experiment.stopped']);
  } finally {
    server.close();
    await pool.query(`UPDATE activity_collection_settings SET collect_buyer_activity = FALSE WHERE singleton = TRUE`);
    await pool.end();
  }
});
