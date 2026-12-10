'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { money, toMinor } from '../lib/format';
import { pageSize, useDebounced, type Act, type Api, type Driver } from '../lib/dispatch';
import { Pager } from './Pager';
import { Panel } from './Panel';

export const driverFilters: Array<[string, string]> = [['all', 'All'], ['on_duty', 'On duty'], ['off_duty', 'Off duty'], ['owed', 'Owed pay'], ['cash', 'Holding cash'], ['suspended', 'Suspended']];
const blank = { fullName: '', email: '', phone: '', vehicleType: 'motorbike', plate: '' };

export function Drivers({ api, act, version, initialFilter, canChange, canPay }: { api: Api; act: Act; version: number; initialFilter: string; canChange: boolean; canPay: boolean }) {
  const [filter, setFilter] = useState(initialFilter);
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ drivers: Driver[]; total: number } | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const search = useDebounced(text.trim());
  const latest = useRef(0);
  useEffect(() => { setFilter(initialFilter); setPage(1); }, [initialFilter]);

  const load = useCallback(async () => {
    const id = ++latest.current;
    const params = new URLSearchParams({ filter, page: String(page), pageSize: String(pageSize) });
    if (search) params.set('q', search);
    try {
      const result = await api<{ drivers: Driver[]; total: number }>(`/api/admin/delivery/drivers?${params}`);
      if (id === latest.current) { setData(result); setError(''); }
    } catch (failure) { if (id === latest.current) setError((failure as Error).message); }
  }, [api, filter, search, page]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load, version]);

  const driver = data?.drivers.find((row) => row.id === chosen) ?? null;
  async function amount(target: Driver, path: 'cash' | 'pay') {
    const input = window.prompt(path === 'cash' ? `Cash received from ${target.name} (kwacha)` : `Payment made to ${target.name} (kwacha)`);
    const minor = input ? toMinor(input) : null;
    if (input && !minor) return void window.alert('Enter an amount in kwacha, like 150 or 150.50.');
    if (minor) await act(`/api/admin/delivery/drivers/${target.id}/${path}`, { amountMinor: minor }, path === 'cash' ? 'Cash recorded.' : 'Payment recorded.');
  }

  return (
    <>
      <div className="toolbar">
        <input type="search" className="search" placeholder="Search by name, phone, email or plate" aria-label="Search drivers" value={text} onChange={(event) => { setText(event.target.value); setPage(1); }} />
        {canChange && <button className="button primary small" type="button" onClick={() => setAdding((value) => !value)}>{adding ? 'Close' : 'Add a driver'}</button>}
      </div>
      <div className="chips" role="group" aria-label="Show">
        {driverFilters.map(([value, label]) => <button key={value} type="button" className="chip" aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1); }}>{label}</button>)}
      </div>
      {adding && canChange && <AddDriver act={act} onDone={() => setAdding(false)} />}
      {error && <p className="message" role="alert">{error}</p>}
      {data && data.drivers.length === 0 && <p className="empty">{search ? `No drivers match “${search}”.` : 'No drivers here yet.'}</p>}
      <ul className="list">
        {data?.drivers.map((row) => (
          <li key={row.id}>
            <button type="button" className="item driver-item" aria-current={chosen === row.id ? 'true' : undefined} onClick={() => setChosen(row.id)}>
              <span className="item-main"><b>{row.name}</b><span className="muted small">{row.phone} · {row.vehicle.replace('_', ' ')}{row.plate ? ` · ${row.plate}` : ''}</span></span>
              <span className="item-who small">{row.activeJobs} open job{row.activeJobs === 1 ? '' : 's'}</span>
              <span className="item-route small">{row.balances.cashHeldMinor > 0 ? `Cash ${money(row.balances.cashHeldMinor)}` : <span className="muted">No cash held</span>}{row.balances.owedToDriverMinor > 0 ? ` · Owed ${money(row.balances.owedToDriverMinor)}` : ''}</span>
              <span className="item-end"><span className={`pill ${row.status !== 'active' ? 'bad' : row.onDuty ? '' : 'warn'}`}>{row.status !== 'active' ? 'Suspended' : row.onDuty ? 'On duty' : 'Off duty'}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <Pager page={page} pageSize={pageSize} total={data?.total ?? 0} onPage={setPage} />
      {driver && (
        <Panel title={driver.name} subtitle={`${driver.phone} · ${driver.vehicle.replace('_', ' ')}${driver.plate ? ` · ${driver.plate}` : ''}`} onClose={() => setChosen(null)}>
          <p><span className={`pill ${driver.status !== 'active' ? 'bad' : driver.onDuty ? '' : 'warn'}`}>{driver.status !== 'active' ? 'Suspended' : driver.onDuty ? 'On duty' : 'Off duty'}</span></p>
          <p className="muted small">{driver.email}{driver.signedIn ? '' : ' · hasn’t signed in yet'}</p>
          <div className="stats">
            <div className="stat"><span className="muted small">Open jobs</span><b>{driver.activeJobs}</b></div>
            <div className="stat"><span className="muted small">Delivered</span><b>{driver.balances.deliveries}</b></div>
            <div className="stat"><span className="muted small">Cash held</span><b>{money(driver.balances.cashHeldMinor)}</b></div>
            <div className="stat"><span className="muted small">Owed to driver</span><b>{money(driver.balances.owedToDriverMinor)}</b></div>
          </div>
          <div className="row">
            {canPay && <button className="button small" type="button" disabled={driver.balances.cashHeldMinor === 0} onClick={() => void amount(driver, 'cash')}>Record cash received</button>}
            {canPay && <button className="button small" type="button" disabled={driver.balances.owedToDriverMinor === 0} onClick={() => void amount(driver, 'pay')}>Record payment</button>}
            {canChange && (driver.status === 'active'
              ? <button className="button small danger" type="button" onClick={() => void act(`/api/admin/delivery/drivers/${driver.id}`, { status: 'suspended' }, 'Driver suspended.', 'PATCH')}>Suspend</button>
              : <button className="button small" type="button" onClick={() => void act(`/api/admin/delivery/drivers/${driver.id}`, { status: 'active' }, 'Driver reactivated.', 'PATCH')}>Reactivate</button>)}
          </div>
        </Panel>
      )}
    </>
  );
}

function AddDriver({ act, onDone }: { act: Act; onDone: () => void }) {
  const [form, setForm] = useState(blank);
  async function add(event: FormEvent) {
    event.preventDefault();
    if (await act('/api/admin/delivery/drivers', form, 'Driver added. They sign in with that email.')) { setForm(blank); onDone(); }
  }
  return (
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
      <div className="row"><button className="button primary" type="submit">Add driver</button></div>
    </form>
  );
}
