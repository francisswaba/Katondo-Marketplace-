'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { money, statusLabel, when } from '../lib/format';
import { useSignedInUser } from '../lib/useSignedInUser';
import { PolicyGate } from '../components/PolicyGate';

type Place = { name: string | null; address: string | null; phone: string | null; landmark: string | null; pin: { lat: number; lng: number } | null };
type Job = {
  id: string; reference: string; orderReference: string; status: string; itemSummary: string | null; currency: string;
  deliveryFeeMinor: number; driverPayMinor: number; cashToCollectMinor: number; dropoffArea: string | null; deliveredAt: string | null; failureReason: string | null;
  pickup?: Place; dropoff?: Place; hasProof?: boolean; codeLocked?: boolean;
};
type Balances = { earnedMinor: number; paidMinor: number; owedToDriverMinor: number; cashCollectedMinor: number; cashHandedInMinor: number; cashHeldMinor: number; deliveries: number };
type Me = { driver: { id: string; name: string; onDuty: boolean }; balances: Balances; photoRequired: boolean };
type Jobs = { onDuty: boolean; mine: Job[]; available: Job[]; recent: Job[] };
type Earnings = { balances: Balances; delivered: Job[]; handovers: Array<{ amountMinor: number; note: string | null; at: string }>; payments: Array<{ amountMinor: number; note: string | null; at: string }> };

// The exact pin when the person shared one; otherwise a search on the typed address.
const mapLink = (place: Place) => `https://www.google.com/maps/search/?api=1&query=${place.pin ? `${place.pin.lat},${place.pin.lng}` : encodeURIComponent(`${place.address ?? ''}, Zambia`)}`;

function PlaceBlock({ title, place }: { title: string; place: Place }) {
  return (
    <div className="place">
      <b>{title}</b>
      <span>{place.name}</span>
      <span>{place.address}</span>
      {place.landmark && <span>Landmark: {place.landmark}</span>}
      <span className="row">
        {(place.address || place.pin) && <a className="button small" href={mapLink(place)} target="_blank" rel="noreferrer">{place.pin ? 'Open pin in maps' : 'Open map'}</a>}
        {place.phone && <a className="button small" href={`tel:${place.phone}`}>Call {place.phone}</a>}
      </span>
    </div>
  );
}

export default function DriverApp() {
  const { user, checked, api, upload, signIn, signOut, signInAvailable } = useSignedInUser();
  const [me, setMe] = useState<Me | null>(null);
  const [jobs, setJobs] = useState<Jobs | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [tab, setTab] = useState<'jobs' | 'earnings'>('jobs');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [mine, list] = await Promise.all([api<Me>('/api/driver/me'), api<Jobs>('/api/driver/jobs')]);
      setMe(mine); setJobs(list); setError('');
    } catch (failure) {
      const problem = failure as Error & { status?: number };
      if (problem.status === 403 || problem.status === 404) {
        // Dispatch staff who signed in here belong on the dispatch screen.
        const staff = await api('/api/admin/delivery/me').then(() => true).catch(() => false);
        if (staff) { window.location.replace('/dispatch'); return; }
        setBlocked(problem.message);
      } else setError(problem.message);
    }
  }, [api]);

  useEffect(() => {
    if (!user) return undefined;
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [user, refresh]);
  useEffect(() => { if (user && tab === 'earnings') api<Earnings>('/api/driver/earnings').then(setEarnings).catch((failure: Error) => setError(failure.message)); }, [user, tab, api]);

  async function toggleDuty(onDuty: boolean) {
    try { await api('/api/driver/duty', { method: 'PUT', body: { onDuty } }); await refresh(); } catch (failure) { setError((failure as Error).message); }
  }

  if (!checked) return <main className="center-screen"><p className="muted">Loading…</p></main>;
  if (!user) {
    return (
      <main className="center-screen">
        <h1>Katondo Delivery</h1>
        <p className="muted">Sign in with the email dispatch added for you.</p>
        {signInAvailable
          ? <button className="button primary" type="button" onClick={() => signIn('/')}>Sign in</button>
          : <p className="message">Sign-in isn’t switched on for this app yet.</p>}
      </main>
    );
  }
  if (blocked) return <><PolicyGate api={api} signOut={signOut} /><main className="center-screen"><h1>Not a driver account</h1><p className="muted">{blocked}</p><button className="button" type="button" onClick={signOut}>Sign out</button></main></>;

  return (
    <>
      <PolicyGate api={api} signOut={signOut} />
      <header className="topbar">
        <div className="topbar-in">
          <strong>Delivery</strong>
          <nav className="tabs" aria-label="Sections">
            <button className="tab" type="button" aria-current={tab === 'jobs' ? 'page' : undefined} onClick={() => setTab('jobs')}>Jobs</button>
            <button className="tab" type="button" aria-current={tab === 'earnings' ? 'page' : undefined} onClick={() => setTab('earnings')}>Earnings</button>
          </nav>
          <span className="spacer" />
          <button className="button small" type="button" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="wrap">
        {error && <p className="message" role="alert">{error}</p>}
        {tab === 'jobs' && me && jobs && (
          <>
            <div className="card">
              <div className="head"><h1>{me.driver.name}</h1><span className={`pill ${jobs.onDuty ? '' : 'warn'}`}>{jobs.onDuty ? 'On duty' : 'Off duty'}</span></div>
              <label className="switch"><input type="checkbox" checked={jobs.onDuty} onChange={(event) => void toggleDuty(event.target.checked)} /> I’m available for deliveries</label>
              {!jobs.onDuty && <p className="muted small">Go on duty to see open jobs.</p>}
            </div>

            <h2>My jobs</h2>
            {jobs.mine.length === 0 && <p className="empty">No jobs right now.</p>}
            {jobs.mine.map((job) => <MyJob key={job.id} job={job} photoRequired={me.photoRequired} api={api} upload={upload} onChange={refresh} />)}

            {jobs.available.length > 0 && <h2>Open jobs</h2>}
            {jobs.available.map((job) => <OpenJob key={job.id} job={job} api={api} onChange={refresh} />)}

            {jobs.recent.length > 0 && <h2>Recent</h2>}
            {jobs.recent.map((job) => (
              <div className="card" key={job.id}>
                <div className="head"><h3>{job.itemSummary}</h3><span className={`pill ${job.status === 'delivered' ? '' : 'bad'}`}>{statusLabel[job.status]}</span></div>
                <span className="muted small">{job.reference} · {when(job.deliveredAt)}{job.failureReason ? ` · ${job.failureReason}` : ''}</span>
              </div>
            ))}
          </>
        )}
        {tab === 'earnings' && <EarningsView earnings={earnings} />}
      </main>
    </>
  );
}

type Api = ReturnType<typeof useSignedInUser>['api'];

function OpenJob({ job, api, onChange }: { job: Job; api: Api; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function take() {
    setBusy(true); setError('');
    try { await api(`/api/driver/jobs/${job.id}/claim`, { method: 'POST' }); } catch (failure) { setError((failure as Error).message); }
    setBusy(false); await onChange();
  }
  return (
    <div className="card">
      <div className="head"><h3>{job.itemSummary}</h3><span className="pill">{money(job.driverPayMinor, job.currency)}</span></div>
      <span className="muted small">{job.dropoffArea ? `Deliver in ${job.dropoffArea}` : 'Lusaka area'}{job.cashToCollectMinor > 0 ? ` · Collect ${money(job.cashToCollectMinor, job.currency)} cash` : ''}</span>
      {error && <p className="message" role="alert">{error}</p>}
      <button className="button" type="button" disabled={busy} onClick={() => void take()}>{busy ? 'Taking…' : 'Take this job'}</button>
    </div>
  );
}

function MyJob({ job, photoRequired, api, upload, onChange }: { job: Job; photoRequired: boolean; api: Api; upload: ReturnType<typeof useSignedInUser>['upload']; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [cash, setCash] = useState(false);

  async function run(action: string, body?: unknown) {
    setBusy(true); setError('');
    try { await api(`/api/driver/jobs/${job.id}/${action}`, { method: 'POST', body }); setCode(''); } catch (failure) { setError((failure as Error).message); }
    setBusy(false); await onChange();
  }
  async function fail() {
    const reason = window.prompt('Why couldn’t you deliver? For example: Buyer not answering');
    if (reason) await run('fail', { reason });
  }
  async function photo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true); setError('');
    try { await upload(`/api/driver/jobs/${job.id}/proof`, file); } catch (failure) { setError((failure as Error).message); }
    setBusy(false); event.target.value = ''; await onChange();
  }

  return (
    <div className="card">
      <div className="head"><h3>{job.itemSummary}</h3><span className="pill">{statusLabel[job.status]}</span></div>
      <span className="muted small">{job.reference} · You earn {money(job.driverPayMinor, job.currency)}</span>
      {job.cashToCollectMinor > 0 && <span className="pill warn">Collect {money(job.cashToCollectMinor, job.currency)} cash</span>}
      {job.pickup && ['assigned', 'accepted'].includes(job.status) && <PlaceBlock title="Pick up from" place={job.pickup} />}
      {job.dropoff && ['accepted', 'picked_up'].includes(job.status) && <PlaceBlock title="Deliver to" place={job.dropoff} />}
      {error && <p className="message" role="alert">{error}</p>}

      {job.status === 'assigned' && (
        <div className="row"><button className="button primary grow" type="button" disabled={busy} onClick={() => void run('accept')}>Accept</button><button className="button" type="button" disabled={busy} onClick={() => void run('decline')}>Decline</button></div>
      )}
      {job.status === 'accepted' && (
        <div className="row"><button className="button primary grow" type="button" disabled={busy} onClick={() => void run('pickup')}>I’ve picked it up</button><button className="button danger" type="button" disabled={busy} onClick={() => void fail()}>Can’t deliver</button></div>
      )}
      {job.status === 'picked_up' && (
        <div className="stack">
          <label className="field">Photo of the delivered item{photoRequired ? '' : ' (optional)'}
            <input type="file" accept="image/*" capture="environment" onChange={(event) => void photo(event)} disabled={busy} />
          </label>
          {job.hasProof && <span className="pill">Photo added</span>}
          <label className="field">Buyer’s 6-digit delivery code
            <input className="code-input" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} placeholder="000000" disabled={job.codeLocked} />
          </label>
          {job.codeLocked && <p className="message">Too many wrong codes. Call dispatch to unlock this delivery.</p>}
          {job.cashToCollectMinor > 0 && <label className="switch"><input type="checkbox" checked={cash} onChange={(event) => setCash(event.target.checked)} /> I collected {money(job.cashToCollectMinor, job.currency)} cash</label>}
          <div className="row">
            <button className="button primary grow" type="button" disabled={busy || code.length !== 6 || job.codeLocked || (job.cashToCollectMinor > 0 && !cash) || (photoRequired && !job.hasProof)} onClick={() => void run('deliver', { code, cashCollected: cash })}>Complete delivery</button>
            <button className="button danger" type="button" disabled={busy} onClick={() => void fail()}>Can’t deliver</button>
          </div>
        </div>
      )}
    </div>
  );
}

function EarningsView({ earnings }: { earnings: Earnings | null }) {
  if (!earnings) return <p className="empty">Loading…</p>;
  const b = earnings.balances;
  return (
    <>
      <h1>Earnings</h1>
      <div className="stats">
        <div className="stat"><span className="muted small">Katondo owes you</span><b>{money(b.owedToDriverMinor)}</b></div>
        <div className="stat"><span className="muted small">Cash you’re holding</span><b>{money(b.cashHeldMinor)}</b></div>
        <div className="stat"><span className="muted small">Deliveries</span><b>{b.deliveries}</b></div>
        <div className="stat"><span className="muted small">Paid to you so far</span><b>{money(b.paidMinor)}</b></div>
      </div>
      {b.cashHeldMinor > 0 && <p className="message">Hand the cash you’re holding to Katondo. Dispatch will record it.</p>}
      <h2>Delivered</h2>
      {earnings.delivered.length === 0 && <p className="empty">No deliveries yet.</p>}
      {earnings.delivered.map((job) => (
        <div className="card" key={job.id}><div className="head"><h3>{job.itemSummary}</h3><b>{money(job.driverPayMinor, job.currency)}</b></div><span className="muted small">{job.reference} · {when(job.deliveredAt)}</span></div>
      ))}
      {earnings.payments.length > 0 && <h2>Payments to you</h2>}
      {earnings.payments.map((payment, index) => <div className="card" key={`p${index}`}><div className="head"><span>{when(payment.at)}</span><b>{money(payment.amountMinor)}</b></div>{payment.note && <span className="muted small">{payment.note}</span>}</div>)}
      {earnings.handovers.length > 0 && <h2>Cash you handed in</h2>}
      {earnings.handovers.map((handover, index) => <div className="card" key={`h${index}`}><div className="head"><span>{when(handover.at)}</span><b>{money(handover.amountMinor)}</b></div>{handover.note && <span className="muted small">{handover.note}</span>}</div>)}
    </>
  );
}
