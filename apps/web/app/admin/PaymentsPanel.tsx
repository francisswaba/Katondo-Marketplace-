'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { dateTime, money } from '../../lib/orders';

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
type Data = {
  enabled: boolean; payoutsOn: boolean;
  totals: { collectedMinor: number; paidOutMinor: number; owedMinor: number; commissionMinor: number; currency: string };
  cardRefunds: Array<{ id: string; amountMinor: number; currency: string; reason: string | null; reference: string | null; buyerEmail: string | null; createdAt: string }>;
  payments: Array<{ id: string; references: string; status: string; method: string; amountMinor: number; refundedMinor: number; currency: string; network: string; phone: string; failureReason: string | null; buyerEmail: string | null; createdAt: string }>;
  payouts: Array<{ id: string; reference: string; orderId: string | null; status: string; amountMinor: number; grossMinor: number; commissionMinor: number; currency: string; network: string | null; phone: string; holdReason: string | null; failureReason: string | null; seller: string; createdAt: string; paidAt: string | null }>;
};

/** Finance: money in, money owed to sellers, payouts and refunds. Every action is recorded. */
export default function PaymentsPanel({ token, canManage }: { token: string; canManage: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');

  const call = useCallback(async <T,>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${apiUrl}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) throw new Error(payload?.error || 'That didn’t work. Try again.');
    return payload as T;
  }, [token]);
  const load = useCallback(async (value = '') => { try { setData(await call<Data>(`/api/admin/payments?q=${encodeURIComponent(value)}`)); } catch (error) { setMessage((error as Error).message); } }, [call]);
  useEffect(() => { void load(); }, [load]);

  async function payout(id: string, action: 'hold' | 'release') {
    try { await call(`/api/admin/payouts/${id}/${action}`, {}); setMessage(action === 'hold' ? 'Payout held.' : 'Payout sent.'); await load(query); } catch (error) { setMessage((error as Error).message); }
  }
  async function cardRefundDone(id: string) {
    if (!window.confirm('Only confirm after you have sent this refund back to the buyer’s card in the Lenco dashboard. The buyer is emailed.')) return;
    try { await call(`/api/admin/refunds/${id}/complete`, {}); setMessage('Card refund confirmed. The buyer has been told.'); await load(query); } catch (error) { setMessage((error as Error).message); }
  }
  async function refund() {
    const reference = window.prompt('Refund which order? Paste the order’s page address or its ID.');
    const orderId = reference?.match(/[0-9a-f-]{36}/i)?.[0];
    if (!orderId) return;
    const reason = window.prompt('Why? The buyer sees this.');
    if (!reason) return;
    try { await call(`/api/admin/orders/${orderId}/refund`, { reason }); setMessage('Refund started.'); await load(query); } catch (error) { setMessage((error as Error).message); }
  }

  if (!data) return null;
  const { totals } = data;
  return (
    <section className="admin-section" aria-labelledby="payments-title">
      <div className="admin-section-title"><div><p className="eyebrow">Finance</p><h2 id="payments-title">Payments and payouts</h2></div><span>{data.enabled ? (data.payoutsOn ? 'Payments and payouts on' : 'Payments on, payouts held') : 'Payments switched off'}</span></div>
      <div className="metric-grid">
        <article><strong>{money(totals.collectedMinor, totals.currency)}</strong><span>Collected (after refunds)</span></article>
        <article><strong>{money(totals.owedMinor, totals.currency)}</strong><span>Owed to sellers</span></article>
        <article><strong>{money(totals.paidOutMinor, totals.currency)}</strong><span>Paid to sellers</span></article>
        <article><strong>{money(totals.commissionMinor, totals.currency)}</strong><span>Commission earned</span></article>
      </div>
      <form className="admin-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); void load(query); }}>
        <label className="visually-hidden" htmlFor="payment-search">Find a payment</label>
        <input id="payment-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Order reference or buyer email" />
        <button type="submit">Find</button>
        {canManage && <button type="button" onClick={() => void refund()}>Refund an order…</button>}
      </form>
      {message && <p className="admin-flash" role="status">{message}</p>}
      {data.cardRefunds?.length > 0 && <>
        <h3>Card refunds to send</h3>
        <ul className="staff-access-list">
          {data.cardRefunds.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{money(item.amountMinor, item.currency)} back to the buyer’s card</strong>
                <p>{item.reference ?? 'order'} · {item.buyerEmail ?? 'buyer'}{item.reason ? ` · ${item.reason}` : ''}</p>
                <small>Refund it from the Lenco dashboard, then confirm here. Asked {dateTime(item.createdAt)}</small>
              </div>
              {canManage && <div className="staff-actions"><button type="button" onClick={() => void cardRefundDone(item.id)}>I’ve sent it</button></div>}
            </li>
          ))}
        </ul>
      </>}
      <h3>Payouts needing attention first</h3>
      <ul className="staff-access-list">
        {data.payouts.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{money(item.amountMinor, item.currency)} to {item.seller}</strong>
              <p>{item.reference} · {item.status.replace('_', ' ')}{item.holdReason ? `: ${item.holdReason}` : ''}{item.failureReason ? `: ${item.failureReason}` : ''}</p>
              <small>Gross {money(item.grossMinor, item.currency)} · commission {money(item.commissionMinor, item.currency)} · {item.network?.toUpperCase() ?? 'no network'} {item.phone} · {item.paidAt ? `paid ${dateTime(item.paidAt)}` : dateTime(item.createdAt)}</small>
            </div>
            {canManage && ['queued', 'on_hold', 'failed'].includes(item.status) && (
              <div className="staff-actions">
                {data.payoutsOn && <button type="button" onClick={() => void payout(item.id, 'release')}>{item.status === 'failed' ? 'Retry' : 'Send now'}</button>}
                {item.holdReason !== 'Held by staff' && <button type="button" onClick={() => void payout(item.id, 'hold')}>Hold</button>}
              </div>
            )}
          </li>
        ))}
        {!data.payouts.length && <li className="admin-empty">No payouts yet.</li>}
      </ul>
      <h3>Payments in</h3>
      <ul className="staff-access-list">
        {data.payments.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{money(item.amountMinor, item.currency)} · {item.status.replace('_', ' ')}</strong>
              <p>{item.references} · {item.buyerEmail ?? 'buyer'} · {item.method === 'card' ? 'Card' : `${item.network?.toUpperCase() ?? ''} ${item.phone}`}</p>
              <small>{dateTime(item.createdAt)}{item.refundedMinor ? ` · refunded ${money(item.refundedMinor, item.currency)}` : ''}{item.failureReason ? ` · ${item.failureReason}` : ''}</small>
            </div>
          </li>
        ))}
        {!data.payments.length && <li className="admin-empty">No payments yet.</li>}
      </ul>
    </section>
  );
}
