'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { dateTime } from '../../lib/orders';
import { adminFetch } from './adminKit';

type Metric = { id: string; label: string; side: 'buyer' | 'seller'; wired: boolean };
type Template = {
  key: string; name: string; principle: string; hypothesis: string; wired: boolean; surfaces: string[];
  variants: Array<{ key: string; name: string; description: string }>; primaryMetric: string; guardrailMetrics: string[];
};
type Experiment = {
  id: string; key: string; name: string; hypothesis: string; principle: string; wired: boolean;
  status: 'draft' | 'running' | 'paused' | 'stopped'; variants: Array<{ key: string; name: string; weight: number }>;
  primaryMetric: string; guardrailMetrics: string[]; trafficPercent: number; baselineRate: number; minDetectableEffect: number;
  plannedUnitsPerVariant: number; durationDays: number; startedAt: string | null; endsAt: string | null; stoppedAt: string | null;
  stopReason: string | null; decision: string | null; decisionNote: string | null; unitsSoFar: number | null;
};
type Comparison = { controlRate: number; variantRate: number; difference: number; relativeLift: number | null; low: number; high: number; pValue: number };
type MetricResult = { metric: string; role: 'primary' | 'guardrail'; variants: Array<{ key: string; units: number; converted: number; rate: number; comparison: Comparison | null; significant: boolean }> };
type Results = {
  computedAt: string; totalUnits: number; plannedUnitsPerVariant: number; alpha: number; metrics: MetricResult[];
  sampleRatio: { pValue: number; mismatch: boolean }; verdict: { kind: string; text: string; variant?: string };
  daily: Array<{ day: string; variant: string; units: number }>;
};
type Data = { canManage: boolean; templates: Template[]; metrics: Metric[]; experiments: Experiment[] };

const statusLabel = { draft: 'Draft', running: 'Running', paused: 'Paused', stopped: 'Stopped' } as const;
const percent = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
const signed = (value: number, digits = 1) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(digits)}`;

/** Visitors per variant for 95% confidence and 80% power (two-sided); matches the API's figure for 2–4 variants. */
function visitorsNeeded(baseline: number, effect: number, variants: number) {
  const za = [1.959964, 2.241403, 2.393980][Math.min(Math.max(variants - 1, 1), 3) - 1]; const zb = 0.841621;
  const p1 = baseline; const p2 = Math.min(0.9999, baseline * (1 + effect));
  if (!(p1 > 0 && p1 < 1) || p1 === p2) return Infinity;
  return Math.ceil(((za + zb) ** 2 * (p1 * (1 - p1) + p2 * (1 - p2))) / (p1 - p2) ** 2);
}

/** Staff: run A/B tests of design changes and read the results without needing a statistician. */
export default function ExperimentsPanel({ token }: { token: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Results>>({});
  const [stopping, setStopping] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try { setData(await adminFetch<Data>(token, '/api/admin/experiments')); } catch (error) { setMessage((error as Error).message); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const metricLabel = useCallback((id: string) => data?.metrics.find((metric) => metric.id === id)?.label ?? id, [data]);

  async function showResults(experiment: Experiment) {
    if (open === experiment.id) { setOpen(null); return; }
    setOpen(experiment.id);
    try {
      const payload = await adminFetch<{ results: Results }>(token, `/api/admin/experiments/${experiment.id}/results`);
      setResults((current) => ({ ...current, [experiment.id]: payload.results }));
    } catch (error) { setMessage((error as Error).message); }
  }

  async function act(experiment: Experiment, action: string, extra: Record<string, unknown> = {}, done = '') {
    setBusy(`${experiment.id}:${action}`); setMessage('');
    try {
      await adminFetch(token, `/api/admin/experiments/${experiment.id}`, { method: 'PATCH', body: { action, ...extra } });
      setMessage(done); setStopping(null); await load();
      if (open === experiment.id) { setOpen(null); }
    } catch (error) { setMessage((error as Error).message); } finally { setBusy(''); }
  }

  function raiseTraffic(experiment: Experiment) {
    const answer = window.prompt(`New traffic share for “${experiment.name}” (now ${experiment.trafficPercent}%). It can only go up once started.`, String(Math.min(100, experiment.trafficPercent * 2)));
    if (!answer) return;
    void act(experiment, 'traffic', { trafficPercent: Number(answer) }, 'Traffic share changed.');
  }

  const running = data?.experiments.filter((experiment) => experiment.status === 'running').length ?? 0;
  return (
    <section className="admin-section" aria-labelledby="experiments-title">
      <div className="admin-section-title"><div><p className="eyebrow">Product</p><h2 id="experiments-title">Experiments</h2></div><span>{data ? `${running} running` : 'Loading…'}</span></div>
      <p className="section-copy">Show two versions of a screen to different visitors and see which one works better. Each visitor always sees the same version. Visitors are counted only while buyer activity collection is on (Platform tab) and they haven’t switched it off themselves; everyone else still sees their version but isn’t counted. Results show once enough visitors have taken part, and every change here is recorded in the audit history.</p>
      {message && <p className="admin-flash" role="status">{message}</p>}

      {data?.canManage && !creating && <p><button className="primary-button button-reset" type="button" onClick={() => setCreating(true)}>New experiment</button></p>}
      {data?.canManage && creating && <NewExperiment token={token} data={data} metricLabel={metricLabel} onDone={(text) => { setCreating(false); setMessage(text); void load(); }} onCancel={() => setCreating(false)} />}

      {data && data.experiments.length === 0 && <div className="admin-empty">No experiments yet.</div>}
      <ul className="staff-access-list experiments-list">
        {data?.experiments.map((experiment) => {
          const planned = experiment.plannedUnitsPerVariant * experiment.variants.length;
          const progress = experiment.unitsSoFar === null ? null : Math.min(1, experiment.unitsSoFar / planned);
          const result = results[experiment.id];
          const isBusy = busy.startsWith(experiment.id);
          return (
            <li key={experiment.id}>
              <div className="experiment-body">
                <strong>{experiment.name}<span className={`status-pill exp-${experiment.status}`}>{statusLabel[experiment.status]}</span></strong>
                <p>{experiment.hypothesis}</p>
                <small>{experiment.principle} Main measure: {metricLabel(experiment.primaryMetric)}{experiment.guardrailMetrics.length ? ` · also watching: ${experiment.guardrailMetrics.map(metricLabel).join(', ')}` : ''}.</small>
                <small className="exp-meta">
                  {experiment.variants.map((variant) => `${variant.name} ${variant.weight}`).join(' / ')} · {experiment.trafficPercent}% of visitors · {experiment.durationDays} days
                  {experiment.status === 'running' && experiment.endsAt && ` · ends ${dateTime(experiment.endsAt)}`}
                  {experiment.status === 'stopped' && experiment.stoppedAt && ` · stopped ${dateTime(experiment.stoppedAt)}${experiment.stopReason === 'time_up' ? ' (time up)' : ''}`}
                  {experiment.decision && ` · decision: ${experiment.decision === 'inconclusive' ? 'no change' : `use ${experiment.variants.find((variant) => `ship:${variant.key}` === experiment.decision)?.name ?? experiment.decision}`}`}
                </small>
                {progress !== null && experiment.status !== 'draft' && (
                  <>
                    <div className="exp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={planned} aria-valuenow={experiment.unitsSoFar ?? 0} aria-label="Visitors so far"><span style={{ width: `${Math.max(1, progress * 100)}%` }} /></div>
                    <small>{experiment.unitsSoFar?.toLocaleString('en')} of {planned.toLocaleString('en')} planned visitors</small>
                  </>
                )}
                {experiment.status === 'draft' && !experiment.wired && <p className="exp-warning">Needs building: the website and app don’t show these versions yet, so it can’t start.</p>}
                {experiment.decisionNote && <p>Note: {experiment.decisionNote}</p>}

                {stopping === experiment.id && (
                  <form className="exp-stop" onSubmit={(event: FormEvent<HTMLFormElement>) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    void act(experiment, 'stop', { decision: form.get('decision'), note: form.get('note') }, 'Experiment stopped. Its results are saved.');
                  }}>
                    <label>What will you do?
                      <select name="decision" defaultValue="inconclusive">
                        {experiment.variants.map((variant) => <option key={variant.key} value={`ship:${variant.key}`}>Use “{variant.name}” for everyone</option>)}
                        <option value="inconclusive">No change (unclear result)</option>
                      </select>
                    </label>
                    <label>Note (optional)<textarea name="note" maxLength={2000} placeholder="Why, and anything to try next" /></label>
                    <div className="staff-actions"><button type="submit" disabled={isBusy}>Stop experiment</button><button type="button" onClick={() => setStopping(null)}>Cancel</button></div>
                    <small>Using a version for everyone still needs a developer to make it the default in code.</small>
                  </form>
                )}

                {open === experiment.id && (result ? <ResultsView results={result} experiment={experiment} metricLabel={metricLabel} /> : <p className="admin-pager-note">Loading results…</p>)}
              </div>
              <div className="staff-actions">
                {experiment.status !== 'draft' && <button type="button" onClick={() => void showResults(experiment)}>{open === experiment.id ? 'Hide results' : 'Results'}</button>}
                {data.canManage && experiment.status === 'draft' && <button type="button" disabled={isBusy || !experiment.wired} onClick={() => { if (window.confirm(`Start “${experiment.name}” for ${experiment.trafficPercent}% of visitors? Each variant needs about ${experiment.plannedUnitsPerVariant.toLocaleString('en')} visitors.`)) void act(experiment, 'start', {}, 'Experiment started. Visitors see their version within a minute.'); }}>Start</button>}
                {data.canManage && experiment.status === 'draft' && <button type="button" disabled={isBusy} onClick={() => void act(experiment, 'discard', {}, 'Draft deleted.')}>Delete</button>}
                {data.canManage && experiment.status === 'running' && <button type="button" disabled={isBusy} onClick={() => void act(experiment, 'pause', {}, 'Paused. Everyone sees the current design until you resume.')}>Pause</button>}
                {data.canManage && experiment.status === 'paused' && <button type="button" disabled={isBusy} onClick={() => void act(experiment, 'resume', {}, 'Resumed. The paused time is added to the end date.')}>Resume</button>}
                {data.canManage && (experiment.status === 'running' || experiment.status === 'paused') && experiment.trafficPercent < 100 && <button type="button" disabled={isBusy} onClick={() => raiseTraffic(experiment)}>More traffic</button>}
                {data.canManage && (experiment.status === 'running' || experiment.status === 'paused') && <button type="button" disabled={isBusy} onClick={() => setStopping(stopping === experiment.id ? null : experiment.id)}>Stop</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ResultsView({ results, experiment, metricLabel }: { results: Results; experiment: Experiment; metricLabel: (id: string) => string }) {
  const name = (key: string) => experiment.variants.find((variant) => variant.key === key)?.name ?? key;
  const days = useMemo(() => {
    const byDay = new Map<string, number>();
    results.daily.forEach((item) => byDay.set(item.day, (byDay.get(item.day) ?? 0) + item.units));
    return [...byDay.entries()];
  }, [results.daily]);
  const peak = Math.max(1, ...days.map(([, units]) => units));
  return (
    <div className="exp-results">
      <p className={`exp-verdict ${results.verdict.kind}`}>{results.verdict.text}</p>
      {results.metrics.map((metric) => (
        <div key={metric.metric} className="exp-table-wrap">
          <table className="exp-table">
            <caption>{metric.role === 'primary' ? 'Main measure' : 'Also watching'}: {metricLabel(metric.metric)}</caption>
            <thead><tr><th scope="col">Version</th><th scope="col">Visitors</th><th scope="col">Did it</th><th scope="col">Rate</th><th scope="col">Change vs current</th><th scope="col">Sure?</th></tr></thead>
            <tbody>
              {metric.variants.map((variant, index) => (
                <tr key={variant.key}>
                  <th scope="row">{name(variant.key)}{index === 0 ? ' (current)' : ''}</th>
                  <td>{variant.units.toLocaleString('en')}</td>
                  <td>{variant.converted.toLocaleString('en')}</td>
                  <td>{percent(variant.rate, 2)}</td>
                  <td>{variant.comparison ? <>{signed(variant.comparison.difference, 2)} pts{variant.comparison.relativeLift !== null && ` (${signed(variant.comparison.relativeLift)}%)`}<small> range {signed(variant.comparison.low, 2)} to {signed(variant.comparison.high, 2)}</small></> : '—'}</td>
                  <td>{variant.comparison ? (variant.significant ? <span className={`severity ${variant.comparison.difference >= 0 ? 'good' : 'high'}`}>Yes</span> : <span className="severity">Not yet</span>) : '—'}{variant.comparison && <small> p {variant.comparison.pValue < 0.001 ? '< 0.001' : `= ${variant.comparison.pValue.toFixed(3)}`}</small>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {days.length > 0 && <small className="exp-daily-label">New visitors per day ({days[0][0]} to {days[days.length - 1][0]})</small>}
      {days.length > 0 && (
        <div className="exp-daily" aria-hidden="true">
          {days.map(([day, units]) => <span key={day} title={`${day}: ${units} new visitors`} style={{ height: `${Math.max(4, 100 * units / peak)}%` }} />)}
        </div>
      )}
      <small className="admin-pager-note">
        “Sure?” means the difference is unlikely to be chance (p under {results.alpha.toFixed(3)}). Range is the 95% confidence range in percentage points.
        {results.sampleRatio.mismatch ? ' Warning: visitors are not split as planned.' : ' Visitors are split as planned.'} Updated {dateTime(results.computedAt)}.
      </small>
    </div>
  );
}

function NewExperiment({ token, data, metricLabel, onDone, onCancel }: { token: string; data: Data; metricLabel: (id: string) => string; onDone: (text: string) => void; onCancel: () => void }) {
  const firstWired = data.templates.find((template) => template.wired && !data.experiments.some((experiment) => experiment.key === template.key && (experiment.status === 'running' || experiment.status === 'paused')));
  const [key, setKey] = useState(firstWired?.key ?? data.templates[0]?.key ?? '');
  const template = data.templates.find((item) => item.key === key);
  const [baseline, setBaseline] = useState(5);
  const [effect, setEffect] = useState(20);
  const [traffic, setTraffic] = useState(100);
  const [duration, setDuration] = useState(14);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const needed = template ? visitorsNeeded(baseline / 100, effect / 100, template.variants.length) : Infinity;
  const totalNeeded = template ? needed * template.variants.length : Infinity;
  const totalVisitorsNeeded = traffic > 0 ? Math.ceil(totalNeeded / (traffic / 100)) : Infinity;

  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setSaving(true);
    try {
      await adminFetch(token, '/api/admin/experiments', { body: {
        templateKey: key, trafficPercent: traffic, durationDays: duration, baselineRate: baseline / 100, minDetectableEffect: effect / 100,
        weights: Object.fromEntries((template?.variants ?? []).map((variant) => [variant.key, weights[variant.key] ?? 50])),
      } });
      onDone('Draft saved. Check it, then press Start.');
    } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  }

  return (
    <form className="agent-form exp-form" onSubmit={submit}>
      <label className="wide-field">What to test
        <select value={key} onChange={(event) => { setKey(event.target.value); setWeights({}); }}>
          {data.templates.map((item) => <option key={item.key} value={item.key}>{item.name}{item.wired ? '' : ' (needs building)'}</option>)}
        </select>
      </label>
      {template && (
        <div className="wide-field exp-template">
          <p><strong>Why:</strong> {template.principle}</p>
          <p><strong>Idea:</strong> {template.hypothesis}</p>
          <ul>{template.variants.map((variant) => <li key={variant.key}><strong>{variant.name}:</strong> {variant.description}</li>)}</ul>
          <p><strong>Main measure:</strong> {metricLabel(template.primaryMetric)}{template.guardrailMetrics.length ? <>. <strong>Also watching</strong> (must not get worse): {template.guardrailMetrics.map(metricLabel).join(', ')}</> : null}.</p>
          {!template.wired && <p className="exp-warning">The website and app don’t show these versions yet. You can save a draft, but a developer has to build it before it can start.</p>}
        </div>
      )}
      <label>Today’s rate for the main measure (%)
        <input type="number" min={0.1} max={90} step={0.1} value={baseline} onChange={(event) => setBaseline(Number(event.target.value))} required />
        <small>Your best guess: e.g. 5 if about 1 in 20 visitors do it.</small>
      </label>
      <label>Smallest change worth finding (%)
        <input type="number" min={5} max={200} step={1} value={effect} onChange={(event) => setEffect(Number(event.target.value))} required />
        <small>Relative: 20 means from 5% to 6%. Smaller needs more visitors.</small>
      </label>
      <label>Share of visitors in the test (%)
        <input type="number" min={1} max={100} value={traffic} onChange={(event) => setTraffic(Number(event.target.value))} required />
      </label>
      <label>How long (days)
        <input type="number" min={7} max={28} value={duration} onChange={(event) => setDuration(Number(event.target.value))} required />
        <small>7 to 28. Whole weeks are best.</small>
      </label>
      {template && template.variants.map((variant) => (
        <label key={variant.key}>Weight: {variant.name}
          <input type="number" min={1} max={100} value={weights[variant.key] ?? 50} onChange={(event) => setWeights((current) => ({ ...current, [variant.key]: Number(event.target.value) }))} />
        </label>
      ))}
      <p className="wide-field exp-estimate">
        {Number.isFinite(needed)
          ? <>Needs about <strong>{needed.toLocaleString('en')}</strong> visitors in each version: about <strong>{totalVisitorsNeeded.toLocaleString('en')}</strong> visitors to the screen over {duration} days (about {Math.ceil(totalVisitorsNeeded / duration).toLocaleString('en')} a day). If you get fewer, look for a bigger change or run it longer.</>
          : 'Enter a rate and a change to see how many visitors this needs.'}
      </p>
      {error && <p className="wide-field admin-notice error">{error}</p>}
      <div className="wide-field staff-actions"><button className="primary-button button-reset" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</button><button className="button-quiet button-reset" type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
