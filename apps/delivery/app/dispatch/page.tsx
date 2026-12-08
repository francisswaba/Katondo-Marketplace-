'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { money, statusLabel, toMinor, when } from '../../lib/format';
import { useSignedInUser } from '../../lib/useSignedInUser';

type Place = { name: string | null; address: string | null; phone: string | null; landmark: string | null; pin: { lat: number; lng: number } | null };
type Job = {
  id: string; reference: string; orderReference: string; status: string; itemSummary: string | null; currency: string; late: boolean;
  driverId: string | null; driverName: string | null; driverPhone: string | null; pickup: Place; dropoff: Place; dropoffArea: string | null;
  deliveryFeeMinor: number; driverPayMinor: number; cashToCollectMinor: number; cashCollectedMinor: number; codeLocked: boolean; hasProof: boolean; failureReason: string | null;
  createdAt: string; deliveredAt: string | null;
};
type Balances = { earnedMinor: number; paidMinor: number; owedToDriverMinor: number; cashCollectedMinor: number; cashHandedInMinor: number; cashHeldMinor: number; deliveries: number };
type Driver = { id: string; name: string; email: string; phone: string; vehicle: string; plate: string | null; status: string; onDuty: boolean; signedIn: boolean; activeJobs: number; balances: Balances };
type Detail = { job: Job; proofUrl: string | null; events: Array<{ status: string; actor: string; note: string | null; at: string }> };

export default function DispatchPage() {
  const { user, checked, api, signIn, signOut, signInAvailable } = useSignedInUser();
  const [view, setView] = useState<'jobs' | 'drivers'>('jobs');
  const [filter, setFilter] = useState<'open' | 'done'>('open');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, people] = await Promise.all([
        api<{ jobs: Job[]; counts: Record<string, number> }>(`/api/admin/delivery/jobs?status=${filter}`),
        api<{ drivers: Driver[] }>('/api/admin/delivery/drivers'),
      ]);
      setJobs(list.jobs); setCounts(list.counts); setDrivers(people.drivers); setError('');
    } catch (failure) {
      if ((failure as Error & { status?: number }).status === 403) setDenied(true); else setError((failure as Error).message);
    }
  }, [api, filter]);
  useEffect(() => {
    if (!user) return undefined;
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [user, load]);

  async function act(path: string, body?: unknown, done?: string, method = 'POST') {
    setError(''); setNotice('');
    try { await api(path, { method, body }); if (done) setNotice(done); await load(); return true; } catch (failure) { setError((failure as Error).message); return false; }
  }
  async function open(id: string) {
    try { setDetail(await api<Detail>(`/api/admin/delivery/jobs/${id}`)); } catch (failure) { setError((failure as Error).message); }
  }

  if (!checked) return <main className="center-screen"><p className="muted">Loading…</p></main>;
  if (!user) {
    return (
      <main className="center-screen">
        <h1>Dispatch</h1>
        <p className="muted">Sign in with your Katondo staff account.</p>
        {signInAvailable ? <button className="button primary" type="button" onClick={() => signIn('/dispatch')}>Sign in</button> : <p className="message">Sign-in isn’t switched on for this app yet.</p>}
      </main>
    );
  }
  if (denied) return <main className="center-screen"><h1>No dispatch access</h1><p className="muted">Ask an administrator to give your account the fulfilment role.</p><button className="button" type="button" onClick={signOut}>Sign out</button></main>;

  const activeDrivers = drivers.filter((driver) => driver.status === 'active');
  return (
    <>
      <header className="topbar">
        <div className="topbar-in">
          <strong>Dispatch</strong>
          <nav className="tabs" aria-label="Sections">
            <button className="tab" type="button" aria-current={view === 'jobs' ? 'page' : undefined} onClick={() => setView('jobs')}>Jobs</button>
            <button className="tab" type="button" aria-current={view === 'drivers' ? 'page' : undefined} onClick={() => setView('drivers')}>Drivers</button>
          </nav>
          <span className="spacer" />
          <button className="button small" type="button" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="wrap wide">
        {error && <p className="message" role="alert">{error}</p>}
        {notice && <p className="message ok" role="status">{notice}</p>}

        {view === 'jobs' && (
          <>
            <div className="stats">
              <div className="stat"><span className="muted small">Waiting for a driver</span><b>{counts.unassigned ?? 0}</b></div>
              <div className="stat"><span className="muted small">With a driver</span><b>{(counts.assigned ?? 0) + (counts.accepted ?? 0) + (counts.picked_up ?? 0)}</b></div>
            </div>
            <div className="grid-2">
              <NewJob act={act} />
              <div className="card">
                <h3>Show</h3>
                <div className="row">
                  <button className="button small" type="button" aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>Open jobs</button>
                  <button className="button small" type="button" aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Finished</button>
                </div>
              </div>
            </div>
            {jobs.length === 0 && <p className="empty">No {filter === 'open' ? 'open' : 'finished'} jobs.</p>}
            {jobs.map((job) => (
              <div className="card" key={job.id}>
                <div className="head">
                  <h3>{job.itemSummary} <span className="muted small">{job.reference} · order {job.orderReference}</span></h3>
                  <span className={`pill ${job.status === 'failed' || job.late ? 'bad' : job.status === 'unassigned' ? 'warn' : ''}`}>{job.late ? 'Late · ' : ''}{statusLabel[job.status]}</span>
                </div>
                <span className="small">{job.pickup.address ?? 'Pin only'}{job.pickup.pin ? ' 📍' : ''} → {job.dropoff.address ?? 'Pin only'}{job.dropoff.pin ? ' 📍' : ''}{job.dropoffArea ? ` (${job.dropoffArea})` : ''}{job.dropoff.landmark ? ` · ${job.dropoff.landmark}` : ''}</span>
                <span className="muted small">
                  {job.driverName ? `${job.driverName} · ` : ''}Fee {money(job.deliveryFeeMinor, job.currency)} · Driver {money(job.driverPayMinor, job.currency)}{job.cashToCollectMinor > 0 ? ` · Cash ${money(job.cashToCollectMinor, job.currency)}` : ''} · {when(job.createdAt)}
                </span>
                {job.failureReason && <span className="small">Reason: {job.failureReason}</span>}
                <div className="row">
                  {['unassigned', 'assigned', 'accepted', 'failed'].includes(job.status) && (
                    <select aria-label="Give to a driver" defaultValue="" onChange={(event) => { if (event.target.value) void act(`/api/admin/delivery/jobs/${job.id}/assign`, { driverId: event.target.value }, 'Job given to the driver.'); event.target.value = ''; }}>
                      <option value="" disabled>{job.driverName ? 'Change driver…' : 'Give to a driver…'}</option>
                      {activeDrivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}{driver.onDuty ? ' (on duty)' : ''} · {driver.activeJobs} open</option>)}
                    </select>
                  )}
                  {['assigned', 'accepted'].includes(job.status) && <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/jobs/${job.id}/unassign`, {}, 'Job taken back.')}>Take back</button>}
                  {job.codeLocked && <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/jobs/${job.id}/unlock`, {}, 'Code entry unlocked.')}>Unlock code</button>}
                  {['unassigned', 'assigned', 'accepted', 'failed'].includes(job.status) && (
                    <button className="button small danger" type="button" onClick={() => { const reason = window.prompt('Why cancel this delivery?'); if (reason) void act(`/api/admin/delivery/jobs/${job.id}/cancel`, { reason }, 'Delivery cancelled.'); }}>Cancel</button>
                  )}
                  <button className="button small" type="button" onClick={() => void open(job.id)}>History</button>
                </div>
              </div>
            ))}
            {detail && (
              <div className="card" role="dialog" aria-label="Job history">
                <div className="head"><h3>{detail.job.reference} history</h3><button className="button small" type="button" onClick={() => setDetail(null)}>Close</button></div>
                {detail.proofUrl && <a href={detail.proofUrl} target="_blank" rel="noreferrer">Open the delivery photo</a>}
                <table><tbody>{detail.events.map((event, index) => <tr key={index}><td>{when(event.at)}</td><td>{statusLabel[event.status] ?? event.status.replace('_', ' ')}</td><td>{event.actor}</td><td>{event.note}</td></tr>)}</tbody></table>
              </div>
            )}
          </>
        )}

        {view === 'drivers' && <Drivers drivers={drivers} act={act} />}
      </main>
    </>
  );
}

type Act = (path: string, body?: unknown, done?: string, method?: string) => Promise<boolean>;

function NewJob({ act }: { act: Act }) {
  const [order, setOrder] = useState('');
  const [pickup, setPickup] = useState('');
  const [pickupPhone, setPickupPhone] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [pay, setPay] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await act('/api/admin/delivery/jobs', {
      orderId: order.trim(), pickupAddress: pickup || undefined, pickupPhone: pickupPhone || undefined, dropoffAddress: dropoff || undefined, driverPayMinor: pay ? toMinor(pay) ?? undefined : undefined,
    }, 'Delivery job created.');
    if (ok) { setOrder(''); setPickup(''); setPickupPhone(''); setDropoff(''); setPay(''); }
  }
  return (
    <form className="card" onSubmit={(event) => void submit(event)}>
      <h3>New delivery job</h3>
      <label className="field">Order reference<input required value={order} onChange={(event) => setOrder(event.target.value)} placeholder="KO-ABCD-EFGH" /></label>
      <label className="field">Pickup address (if the seller hasn’t saved one)<input value={pickup} onChange={(event) => setPickup(event.target.value)} /></label>
      <label className="field">Seller phone<input value={pickupPhone} onChange={(event) => setPickupPhone(event.target.value)} inputMode="tel" /></label>
      <label className="field">Delivery address (if the order has none)<input value={dropoff} onChange={(event) => setDropoff(event.target.value)} /></label>
      <label className="field">Driver pay in kwacha (blank = standard share)<input value={pay} onChange={(event) => setPay(event.target.value)} inputMode="decimal" /></label>
      <button className="button primary" type="submit">Create job</button>
    </form>
  );
}

function Drivers({ drivers, act }: { drivers: Driver[]; act: Act }) {
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', vehicleType: 'motorbike', plate: '' });
  async function add(event: FormEvent) {
    event.preventDefault();
    if (await act('/api/admin/delivery/drivers', form, 'Driver added. They sign in with that email.')) setForm({ fullName: '', email: '', phone: '', vehicleType: 'motorbike', plate: '' });
  }
  async function amount(driver: Driver, path: 'cash' | 'pay') {
    const text = window.prompt(path === 'cash' ? `Cash received from ${driver.name} (kwacha)` : `Payment made to ${driver.name} (kwacha)`);
    const minor = text ? toMinor(text) : null;
    if (text && !minor) return void window.alert('Enter an amount in kwacha, like 150 or 150.50.');
    if (minor) await act(`/api/admin/delivery/drivers/${driver.id}/${path}`, { amountMinor: minor }, path === 'cash' ? 'Cash recorded.' : 'Payment recorded.');
  }
  return (
    <>
      <form className="card" onSubmit={(event) => void add(event)}>
        <h3>Add a driver</h3>
        <div className="grid-2">
          <label className="field">Full name<input required value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} /></label>
          <label className="field">Email (they sign in with it)<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
          <label className="field">Mobile number<input required inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="097 123 4567" /></label>
          <label className="field">Vehicle
            <select value={form.vehicleType} onChange={(event) => setForm({ ...form, vehicleType: event.target.value })}>
              <option value="motorbike">Motorbike</option><option value="car">Car</option><option value="van">Van</option><option value="bicycle">Bicycle</option><option value="on_foot">On foot</option>
            </select>
          </label>
          <label className="field">Number plate (optional)<input value={form.plate} onChange={(event) => setForm({ ...form, plate: event.target.value })} /></label>
        </div>
        <button className="button primary" type="submit">Add driver</button>
      </form>
      {drivers.length === 0 && <p className="empty">No drivers yet.</p>}
      {drivers.map((driver) => (
        <div className="card" key={driver.id}>
          <div className="head">
            <h3>{driver.name} <span className="muted small">{driver.phone} · {driver.vehicle.replace('_', ' ')}{driver.plate ? ` · ${driver.plate}` : ''}</span></h3>
            <span className={`pill ${driver.status !== 'active' ? 'bad' : driver.onDuty ? '' : 'warn'}`}>{driver.status !== 'active' ? 'Suspended' : driver.onDuty ? 'On duty' : 'Off duty'}</span>
          </div>
          <span className="muted small">{driver.email}{driver.signedIn ? '' : ' · hasn’t signed in yet'} · {driver.activeJobs} open job{driver.activeJobs === 1 ? '' : 's'} · {driver.balances.deliveries} delivered</span>
          <div className="stats">
            <div className="stat"><span className="muted small">Cash held</span><b>{money(driver.balances.cashHeldMinor)}</b></div>
            <div className="stat"><span className="muted small">Owed to driver</span><b>{money(driver.balances.owedToDriverMinor)}</b></div>
          </div>
          <div className="row">
            <button className="button small" type="button" disabled={driver.balances.cashHeldMinor === 0} onClick={() => void amount(driver, 'cash')}>Record cash received</button>
            <button className="button small" type="button" disabled={driver.balances.owedToDriverMinor === 0} onClick={() => void amount(driver, 'pay')}>Record payment</button>
            {driver.status === 'active'
              ? <button className="button small danger" type="button" onClick={() => void act(`/api/admin/delivery/drivers/${driver.id}`, { status: 'suspended' }, 'Driver suspended.', 'PATCH')}>Suspend</button>
              : <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/drivers/${driver.id}`, { status: 'active' }, 'Driver reactivated.', 'PATCH')}>Reactivate</button>}
          </div>
        </div>
      ))}
    </>
  );
}
