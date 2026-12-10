'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSignedInUser } from '../../lib/useSignedInUser';
import type { Job, Summary } from '../../lib/dispatch';
import { Overview } from '../../components/Overview';
import { Jobs, JobPanel } from '../../components/Jobs';
import { Drivers } from '../../components/Drivers';

type View = 'overview' | 'jobs' | 'drivers';
const views: Array<[View, string]> = [['overview', 'Overview'], ['jobs', 'Jobs'], ['drivers', 'Drivers']];

export default function DispatchPage() {
  const { user, checked, api, signIn, signOut, signInAvailable } = useSignedInUser();
  const [view, setView] = useState<View>('overview');
  const [jobFilter, setJobFilter] = useState('open');
  const [driverFilter, setDriverFilter] = useState('all');
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);
  const [can, setCan] = useState({ canChange: false, canPay: false });

  const loadSummary = useCallback(async () => {
    try { setSummary(await api<Summary>('/api/admin/delivery/summary')); setError(''); } catch (failure) {
      if ((failure as Error & { status?: number }).status === 403) {
        // A driver who signed in here belongs on the driver screen.
        const driver = await api('/api/driver/me').then(() => true).catch(() => false);
        if (driver) { window.location.replace('/'); return; }
        setDenied(true);
      } else setError((failure as Error).message);
    }
  }, [api]);
  useEffect(() => {
    if (!user) return undefined;
    void loadSummary();
    api<{ canChange: boolean; canPay: boolean }>('/api/admin/delivery/me').then(setCan).catch(() => undefined);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadSummary(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [user, loadSummary, version, api]);

  // Every action goes through here so lists, the open panel and the overview refresh together.
  const act = useCallback(async (path: string, body?: unknown, done?: string, method = 'POST') => {
    setError(''); setNotice('');
    try { await api(path, { method, body }); if (done) setNotice(done); setVersion((value) => value + 1); return true; } catch (failure) { setError((failure as Error).message); return false; }
  }, [api]);

  const goJobs = (filter: string) => { setJobFilter(filter); setView('jobs'); };
  const goDrivers = (filter: string) => { setDriverFilter(filter); setView('drivers'); };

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

  return (
    <>
      <header className="topbar">
        <div className="topbar-in">
          <strong>Dispatch</strong>
          <nav className="tabs" aria-label="Sections">
            {views.map(([value, label]) => (
              <button key={value} className="tab" type="button" aria-current={view === value ? 'page' : undefined} onClick={() => { setView(value); if (value === 'jobs') setJobFilter('open'); if (value === 'drivers') setDriverFilter('all'); }}>
                {label}{value === 'overview' && summary && summary.attention.total > 0 ? <span className="tab-dot" aria-label={`${summary.attention.total} need attention`} /> : null}
              </button>
            ))}
          </nav>
          <span className="spacer" />
          <button className="button small" type="button" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="wrap wide">
        {error && <p className="message" role="alert">{error}</p>}
        {notice && <p className="message ok" role="status">{notice}</p>}
        {view === 'overview' && <Overview summary={summary} goJobs={goJobs} goDrivers={goDrivers} openJob={(job: Job) => setSelectedJob(job.id)} />}
        {view === 'jobs' && <Jobs api={api} act={act} version={version} initialFilter={jobFilter} selectedId={selectedJob} onSelect={setSelectedJob} canChange={can.canChange} />}
        {view === 'drivers' && <Drivers api={api} act={act} version={version} initialFilter={driverFilter} canChange={can.canChange} canPay={can.canPay} />}
        {selectedJob && <JobPanel api={api} act={act} version={version} id={selectedJob} onClose={() => setSelectedJob(null)} canChange={can.canChange} />}
      </main>
    </>
  );
}
