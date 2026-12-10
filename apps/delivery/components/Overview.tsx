'use client';

import { money as exact, statusLabel, ago } from '../lib/format';

const money = (minor: number) => exact(minor).replace(/\.00$/, '');
import { jobTone, openCount, type Job, type Summary } from '../lib/dispatch';

function reason(job: Job) {
  if (job.codeLocked) return 'Code entry is locked';
  if (job.status === 'failed') return job.failureReason ? `Couldn’t deliver: ${job.failureReason}` : 'Couldn’t deliver';
  return `${statusLabel[job.status]} for ${ago(job.status === 'picked_up' ? job.pickedUpAt : job.status === 'assigned' ? job.assignedAt : job.createdAt)}`;
}

export function Overview({ summary, goJobs, goDrivers, openJob }: { summary: Summary | null; goJobs: (filter: string) => void; goDrivers: (filter: string) => void; openJob: (job: Job) => void }) {
  if (!summary) return <p className="empty">Loading the overview…</p>;
  const { counts, today, week, drivers, attention } = summary;
  const tallest = Math.max(1, ...week.map((day) => day.delivered + day.failed));
  const tiles: Array<{ label: string; value: string | number; hint?: string; tone?: string; onClick: () => void }> = [
    { label: 'Waiting for a driver', value: counts.unassigned ?? 0, tone: (counts.unassigned ?? 0) > 0 ? 'warn' : '', onClick: () => goJobs('unassigned') },
    { label: 'On the road', value: (counts.assigned ?? 0) + (counts.accepted ?? 0) + (counts.picked_up ?? 0), hint: `${openCount(counts)} open in all`, onClick: () => goJobs('open') },
    { label: 'Delivered today', value: today.delivered, hint: today.failed ? `${today.failed} couldn’t be delivered` : undefined, onClick: () => goJobs('done') },
    { label: 'Needs attention', value: attention.total, tone: attention.total > 0 ? 'bad' : '', onClick: () => goJobs('attention') },
    { label: 'Drivers on duty', value: `${drivers.onDuty} of ${drivers.active}`, hint: drivers.suspended ? `${drivers.suspended} suspended` : undefined, onClick: () => goDrivers('on_duty') },
    { label: 'Cash with drivers', value: money(summary.cashHeldMinor), onClick: () => goDrivers('cash') },
    { label: 'Owed to drivers', value: money(summary.owedToDriversMinor), onClick: () => goDrivers('owed') },
  ];
  return (
    <>
      <div className="tiles">
        {tiles.map((tile) => (
          <button key={tile.label} type="button" className={`tile ${tile.tone ?? ''}`} onClick={tile.onClick}>
            <span className="muted small">{tile.label}</span><b>{tile.value}</b>{tile.hint && <span className="muted small">{tile.hint}</span>}
          </button>
        ))}
      </div>
      <div className="grid-2 overview-grid">
        <section className="card">
          <div className="head"><h3>Needs attention</h3>{attention.total > 8 && <button className="button small" type="button" onClick={() => goJobs('attention')}>See all {attention.total}</button>}</div>
          {attention.jobs.length === 0 && <p className="empty">Nothing is stuck. Every delivery is moving.</p>}
          <ul className="queue">
            {attention.jobs.map((job) => (
              <li key={job.id}>
                <button type="button" className="queue-item" onClick={() => openJob(job)}>
                  <span><b>{job.itemSummary}</b> <span className="muted small">{job.reference}</span></span>
                  <span className="muted small">{reason(job)}{job.driverName ? ` · ${job.driverName}` : ''}</span>
                  <span className={`pill ${jobTone(job)}`}>{job.codeLocked ? 'Locked' : job.status === 'failed' ? 'Failed' : 'Late'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <h3>Last 7 days</h3>
          <div className="bars" role="img" aria-label={`Deliveries per day: ${week.map((day) => `${day.day} ${day.delivered}`).join(', ')}`}>
            {week.map((day) => (
              <div className="bar-col" key={day.day}>
                <span className="small">{day.delivered + day.failed}</span>
                <div className="bar-track"><div className="bar-fail" style={{ height: `${(day.failed / tallest) * 100}%` }} /><div className="bar-ok" style={{ height: `${(day.delivered / tallest) * 100}%` }} /></div>
                <span className="muted small">{new Date(`${day.day}T12:00:00`).toLocaleDateString('en-ZM', { weekday: 'short' })}</span>
              </div>
            ))}
          </div>
          <p className="muted small">Delivered, with ones that couldn’t be delivered shown on top. {today.created} new job{today.created === 1 ? '' : 's'} today.</p>
        </section>
      </div>
    </>
  );
}
