'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ago, money, statusLabel, toMinor, when } from '../lib/format';
import { jobTone, pageSize, useDebounced, type Act, type Api, type Detail, type Job } from '../lib/dispatch';
import { Pager } from './Pager';
import { Panel } from './Panel';

const shortLabel: Record<string, string> = { unassigned: 'Waiting', assigned: 'Offered', accepted: 'Going to pick up', picked_up: 'Out for delivery', delivered: 'Delivered', failed: 'Failed', cancelled: 'Cancelled' };

export const jobFilters: Array<[string, string]> = [['open', 'Open'], ['unassigned', 'Waiting'], ['picked_up', 'Out for delivery'], ['attention', 'Needs attention'], ['done', 'Finished'], ['all', 'All']];

function query(filter: string, text: string, page: number, driverId: string) {
  const params = new URLSearchParams({ status: filter === 'attention' ? 'all' : filter, page: String(page), pageSize: String(pageSize) });
  if (filter === 'attention') params.set('attention', '1');
  if (text) params.set('q', text);
  if (driverId) params.set('driverId', driverId);
  return `/api/admin/delivery/jobs?${params}`;
}

export function Jobs({ api, act, version, initialFilter, selectedId, onSelect, canChange }: {
  api: Api; act: Act; version: number; initialFilter: string; selectedId: string | null; onSelect: (id: string | null) => void; canChange: boolean;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ jobs: Job[]; total: number; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const search = useDebounced(text.trim());
  const latest = useRef(0);

  useEffect(() => { setFilter(initialFilter); setPage(1); }, [initialFilter]);
  const load = useCallback(async () => {
    const id = ++latest.current;
    try {
      const result = await api<{ jobs: Job[]; total: number; counts: Record<string, number> }>(query(filter, search, page, ''));
      if (id === latest.current) { setData(result); setError(''); }
    } catch (failure) { if (id === latest.current) setError((failure as Error).message); }
  }, [api, filter, search, page]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load, version]);

  const counts = data?.counts ?? {};
  const openTotal = (counts.unassigned ?? 0) + (counts.assigned ?? 0) + (counts.accepted ?? 0) + (counts.picked_up ?? 0);
  const chipCount: Record<string, number | undefined> = { open: openTotal, unassigned: counts.unassigned, picked_up: counts.picked_up };

  return (
    <>
      <div className="toolbar">
        <input type="search" className="search" placeholder="Search by reference, item, driver or address" aria-label="Search jobs" value={text} onChange={(event) => { setText(event.target.value); setPage(1); }} />
        {canChange && <button className="button primary small" type="button" onClick={() => setCreating((value) => !value)}>{creating ? 'Close' : 'New job'}</button>}
      </div>
      <div className="chips" role="group" aria-label="Show">
        {jobFilters.map(([value, label]) => (
          <button key={value} type="button" className="chip" aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1); }}>
            {label}{chipCount[value] !== undefined ? <span className="chip-count">{chipCount[value]}</span> : null}
          </button>
        ))}
      </div>
      {creating && canChange && <NewJob act={act} onDone={() => setCreating(false)} />}
      {error && <p className="message" role="alert">{error}</p>}
      {data && data.jobs.length === 0 && <p className="empty">{search ? `No jobs match “${search}”.` : 'No jobs here.'}</p>}
      <ul className="list">
        {data?.jobs.map((job) => (
          <li key={job.id}>
            <button type="button" className="item" aria-current={selectedId === job.id ? 'true' : undefined} onClick={() => onSelect(job.id)}>
              <span className="item-main"><b>{job.itemSummary}</b><span className="muted small">{job.reference} · order {job.orderReference}</span></span>
              <span className="item-route small">{job.dropoffArea ?? job.dropoff.address ?? 'Pin only'}</span>
              <span className="item-who small">{job.driverName ?? <span className="muted">No driver yet</span>}</span>
              <span className="item-end"><span className={`pill ${jobTone(job)}`}>{job.codeLocked ? 'Code locked' : job.late ? 'Late' : shortLabel[job.status]}</span><span className="muted small">{ago(job.createdAt)}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <Pager page={page} pageSize={pageSize} total={data?.total ?? 0} onPage={setPage} />
    </>
  );
}

function NewJob({ act, onDone }: { act: Act; onDone: () => void }) {
  const [order, setOrder] = useState(''); const [pickup, setPickup] = useState(''); const [pickupPhone, setPickupPhone] = useState(''); const [dropoff, setDropoff] = useState(''); const [pay, setPay] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await act('/api/admin/delivery/jobs', { orderId: order.trim(), pickupAddress: pickup || undefined, pickupPhone: pickupPhone || undefined, dropoffAddress: dropoff || undefined, driverPayMinor: pay ? toMinor(pay) ?? undefined : undefined }, 'Delivery job created.');
    if (ok) onDone();
  }
  return (
    <form className="card" onSubmit={(event) => void submit(event)}>
      <h3>New delivery job</h3>
      <div className="grid-2">
        <label className="field">Order reference<input required value={order} onChange={(event) => setOrder(event.target.value)} placeholder="KO-ABCD-EFGH" /></label>
        <label className="field">Driver pay in kwacha (blank = standard share)<input value={pay} onChange={(event) => setPay(event.target.value)} inputMode="decimal" /></label>
        <label className="field">Pickup address (if the seller hasn’t saved one)<input value={pickup} onChange={(event) => setPickup(event.target.value)} /></label>
        <label className="field">Seller phone<input value={pickupPhone} onChange={(event) => setPickupPhone(event.target.value)} inputMode="tel" /></label>
        <label className="field">Delivery address (if the order has none)<input value={dropoff} onChange={(event) => setDropoff(event.target.value)} /></label>
      </div>
      <div className="row"><button className="button primary" type="submit">Create job</button></div>
    </form>
  );
}

/** Type a name, phone or plate and pick from a short list. Never loads every driver. */
function DriverPicker({ api, label, onPick }: { api: Api; label: string; onPick: (id: string) => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<Array<{ id: string; name: string; phone: string; vehicle: string; onDuty: boolean; activeJobs: number }>>([]);
  const search = useDebounced(text.trim(), 200);
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    api<{ drivers: typeof found }>(`/api/admin/delivery/drivers/pick?q=${encodeURIComponent(search)}`).then((result) => { if (current) setFound(result.drivers); }).catch(() => { if (current) setFound([]); });
    return () => { current = false; };
  }, [api, search, open]);
  return (
    <div className="picker">
      <input className="search" placeholder={label} aria-label={label} value={text} onFocus={() => setOpen(true)} onChange={(event) => { setText(event.target.value); setOpen(true); }} />
      {open && (
        <ul className="picker-list" role="listbox">
          {found.length === 0 && <li className="muted small picker-empty">No active driver matches.</li>}
          {found.map((driver) => (
            <li key={driver.id}><button type="button" className="picker-item" onClick={() => { setOpen(false); setText(''); onPick(driver.id); }}>
              <span><b>{driver.name}</b> <span className="muted small">{driver.phone} · {driver.vehicle.replace('_', ' ')}</span></span>
              <span className="muted small">{driver.onDuty ? 'On duty' : 'Off duty'} · {driver.activeJobs} open</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function JobPanel({ api, act, version, id, onClose, canChange }: { api: Api; act: Act; version: number; id: string; onClose: () => void; canChange: boolean }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<Detail>(`/api/admin/delivery/jobs/${id}`).then((result) => { if (current) { setDetail(result); setError(''); } }).catch((failure: Error) => { if (current) setError(failure.message); });
    return () => { current = false; };
  }, [api, id, version]);
  const job = detail?.job;
  const editable = canChange && job && ['unassigned', 'assigned', 'accepted', 'failed'].includes(job.status);
  return (
    <Panel title={job ? job.itemSummary ?? job.reference : 'Job'} subtitle={job ? `${job.reference} · order ${job.orderReference}` : undefined} onClose={onClose}>
      {error && <p className="message" role="alert">{error}</p>}
      {!job && !error && <p className="muted">Loading…</p>}
      {job && detail && (
        <>
          <p><span className={`pill ${jobTone(job)}`}>{job.codeLocked ? 'Code locked' : job.late ? `Late · ${statusLabel[job.status]}` : statusLabel[job.status]}</span></p>
          {job.failureReason && <p className="small">Reason: {job.failureReason}</p>}
          <div className="place"><b>Pickup</b><span>{job.pickup.name}</span><span>{job.pickup.address ?? 'Pin only'}</span>{job.pickup.phone && <a href={`tel:${job.pickup.phone}`}>{job.pickup.phone}</a>}</div>
          <div className="place"><b>Delivery</b><span>{job.dropoff.address ?? 'Pin only'}{job.dropoffArea ? ` (${job.dropoffArea})` : ''}</span>{job.dropoff.landmark && <span>Landmark: {job.dropoff.landmark}</span>}{job.dropoff.phone && <a href={`tel:${job.dropoff.phone}`}>{job.dropoff.phone}</a>}</div>
          <div className="place"><b>Driver</b><span>{job.driverName ?? 'Not given to a driver yet'}</span>{job.driverPhone && <a href={`tel:${job.driverPhone}`}>{job.driverPhone}</a>}</div>
          {job.handedOverBySeller && <div className="place"><b>Handed over by the seller</b><span>Seller owes Katondo {money(job.sellerFeeMinor ?? 0, job.currency)}. Deduct it when paying the seller for this order.</span></div>}
          <div className="place"><b>Money</b><span>Fee {money(job.deliveryFeeMinor, job.currency)} · Driver {money(job.driverPayMinor, job.currency)}{job.cashToCollectMinor > 0 ? ` · Cash to collect ${money(job.cashToCollectMinor, job.currency)} (collected ${money(job.cashCollectedMinor, job.currency)})` : ''}</span></div>
          {canChange && (
            <div className="stack">
              {editable && <DriverPicker api={api} label={job.driverName ? 'Change driver: search by name, phone or plate' : 'Give to a driver: search by name, phone or plate'} onPick={(driverId) => void act(`/api/admin/delivery/jobs/${job.id}/assign`, { driverId }, 'Job given to the driver.')} />}
              <div className="row">
                {['assigned', 'accepted'].includes(job.status) && <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/jobs/${job.id}/unassign`, {}, 'Job taken back.')}>Take back</button>}
                {job.codeLocked && <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/jobs/${job.id}/unlock`, {}, 'Code entry unlocked.')}>Unlock code</button>}
                {editable && <button className="button small danger" type="button" onClick={() => { const reason = window.prompt('Why cancel this delivery?'); if (reason) void act(`/api/admin/delivery/jobs/${job.id}/cancel`, { reason }, 'Delivery cancelled.'); }}>Cancel delivery</button>}
              </div>
            </div>
          )}
          {detail.proofUrl && <a className="button small" href={detail.proofUrl} target="_blank" rel="noreferrer">Open the delivery photo</a>}
          <h3>History</h3>
          <table><tbody>{detail.events.map((event, index) => <tr key={index}><td>{when(event.at)}</td><td>{statusLabel[event.status] ?? event.status.replace('_', ' ')}</td><td>{event.actor}</td><td>{event.note}</td></tr>)}</tbody></table>
        </>
      )}
    </Panel>
  );
}
