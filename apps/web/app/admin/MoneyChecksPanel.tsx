'use client';

import { useCallback, useEffect, useState } from 'react';
import { dateTime, money } from '../../lib/orders';
import { adminFetch } from './adminKit';

type Check = { id: string; severity: 'high' | 'medium' | 'low'; title: string; why: string; count: number; items: Array<{ reference: string | null; amountMinor: number | null; at: string | null; expectedMinor?: number }> };
type Data = { checkedAt: string; flagged: number; checks: Check[] };
const tone = { high: 'High', medium: 'Medium', low: 'Low' } as const;
// Cash-on-delivery checks show the driver's name or a job reference; the rest show an order reference or email.
const currency = 'ZMW';

/** Rules that flag money which doesn't add up. They only read data; a person decides what to do. */
export default function MoneyChecksPanel({ token }: { token: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async (fresh = false) => {
    setBusy(true);
    try { setData(await adminFetch<Data>(token, `/api/admin/finance/reconciliation${fresh ? '?fresh=1' : ''}`)); setMessage(''); } catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const flagged = data?.checks.filter((check) => check.count > 0) ?? [];
  const clear = data?.checks.filter((check) => check.count === 0) ?? [];
  return (
    <section className="admin-section" aria-labelledby="money-checks-title">
      <div className="admin-section-title"><div><p className="eyebrow">Finance</p><h2 id="money-checks-title">Money checks</h2></div><span>{data ? `${data.flagged} flagged · checked ${dateTime(data.checkedAt)}` : 'Checking…'} <button className="text-button" type="button" disabled={busy} onClick={() => void load(true)}>{busy ? 'Checking…' : 'Check again'}</button></span></div>
      <p className="section-copy">These compare payments, payouts, refunds and driver cash. A flag is a reason to look, not proof of a problem. Nothing here changes any data.</p>
      {message && <p className="admin-flash" role="status">{message}</p>}
      {data && flagged.length === 0 && <div className="admin-empty">All {data.checks.length} checks are clear.</div>}
      <ul className="staff-access-list money-checks">
        {flagged.map((check) => (
          <li key={check.id}>
            <div>
              <strong><span className={`severity ${check.severity}`}>{tone[check.severity]}</span> {check.title} ({check.count}{check.count >= 50 ? '+' : ''})</strong>
              <p>{check.why}</p>
              {open === check.id && (
                <ul className="money-items">
                  {check.items.map((item, index) => (
                    <li key={`${item.reference}-${index}`}>
                      <span>{item.reference ?? 'Unknown'}</span>
                      <span>{item.amountMinor === null ? '' : money(item.amountMinor, currency)}{item.expectedMinor !== undefined ? ` (due ${money(item.expectedMinor, currency)})` : ''}</span>
                      <small>{item.at ? dateTime(item.at) : ''}</small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="staff-actions"><button type="button" onClick={() => setOpen(open === check.id ? null : check.id)}>{open === check.id ? 'Hide' : 'Show'}</button></div>
          </li>
        ))}
      </ul>
      {clear.length > 0 && flagged.length > 0 && <p className="admin-pager-note">Clear: {clear.map((check) => check.title).join(' · ')}</p>}
    </section>
  );
}
