'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { money, shortDate } from '../../../lib/orders';

type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
type Details = {
  payoutsOn: boolean; commissionPercent: number; network: string | null; phone: string | null;
  payouts: Array<{ reference: string; status: string; amountMinor: number; commissionMinor: number; currency: string; holdReason: string | null; paidAt: string | null; createdAt: string }>;
};
const statusWords: Record<string, string> = { queued: 'Being sent', on_hold: 'On hold', submitted: 'Being sent', paid: 'Paid', failed: 'Didn’t go through', cancelled: 'Cancelled' };

/** Seller: the mobile money number Katondo pays them on, and their payouts. */
export default function PayoutSettings({ api }: { api: Api }) {
  const [details, setDetails] = useState<Details | null>(null);
  const [network, setNetwork] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => { api<Details>('/api/seller/payout-details').then((value) => { setDetails(value); setNetwork(value.network ?? ''); }).catch(() => setDetails(null)); }, [api]);
  if (!details) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    try {
      const saved = await api<{ phone: string }>('/api/seller/payout-details', { method: 'PUT', body: { network, phone } });
      setDetails((current) => current && { ...current, network, phone: saved.phone }); setPhone('');
      setMessage({ tone: 'success', text: 'Saved. We’ve emailed you to confirm the change.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); }
  }

  return (
    <section className="cart-seller payout-settings" aria-labelledby="payout-title">
      <h2 id="payout-title">Getting paid</h2>
      <p className="orders-lede">When a buyer pays through Katondo, we hold the money until they confirm they have the item, then send it to your mobile money{details.commissionPercent ? `, less ${details.commissionPercent}% commission` : ''}.{!details.payoutsOn && ' Payouts start soon; until then they wait here, safely.'}</p>
      <p>{details.phone ? <>Paid to <strong>{details.phone}</strong> ({details.network?.toUpperCase()})</> : <strong>Add the number you want to be paid on.</strong>}</p>
      <form onSubmit={save} className="payout-form">
        <label className="manage-field">Network<select required value={network} onChange={(event) => setNetwork(event.target.value)}><option value="">Choose…</option><option value="mtn">MTN MoMo</option><option value="airtel">Airtel Money</option><option value="zamtel">Zamtel Kwacha</option></select></label>
        <label className="manage-field">{details.phone ? 'New number' : 'Mobile money number'}<input type="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="096 123 4567" /></label>
        <button type="submit" className="button-quiet">{details.phone ? 'Change' : 'Save'}</button>
      </form>
      <p className="summary-small">Use a number registered in your own name. We email you whenever it changes.</p>
      {message && <p className={`studio-message ${message.tone}`} role="status">{message.text}</p>}
      {details.payouts.length > 0 && (
        <ul className="payout-list">
          {details.payouts.map((payout) => (
            <li key={`${payout.reference}-${payout.createdAt}`}>
              <span>{payout.reference}</span>
              <strong>{money(payout.amountMinor, payout.currency)}</strong>
              <small>{statusWords[payout.status] ?? payout.status}{payout.paidAt ? ` ${shortDate(payout.paidAt)}` : ''}{payout.status === 'on_hold' && payout.holdReason ? `: ${payout.holdReason}` : ''}{payout.commissionMinor ? ` · commission ${money(payout.commissionMinor, payout.currency)}` : ''}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
