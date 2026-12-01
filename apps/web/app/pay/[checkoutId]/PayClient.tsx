'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { dateTime, money } from '../../../lib/orders';
import { useSignedInUser } from '../../../lib/useSignedInUser';

type Widget = { script: string; key: string; reference: string; amount: number; currency: string; email: string; channels: string[] };
type LencoPayGlobal = { getPaid: (options: Record<string, unknown>) => void };
type Summary = {
  checkoutId: string; amountMinor: number; currency: string; dueAt: string | null; pendingPaymentId: string | null; pendingMethod: 'mobile_money' | 'card' | null; suggestedPhone: string | null; methods: Array<'mobile_money' | 'card'>;
  networks: Array<{ id: string; name: string }>;
  orders: Array<{ id: string; reference: string; status: string; title: string; sellerName: string; totalMinor: number }>;
};
type Payment = { status: 'pending' | 'succeeded' | 'failed'; failureReason: string | null; orders: Array<{ id: string; reference: string }> };

const guess = (phone: string) => {
  const local = phone.replace(/\D/g, '').replace(/^260/, '').replace(/^0/, '').slice(0, 2);
  return ['96', '76'].includes(local) ? 'mtn' : ['97', '77', '57'].includes(local) ? 'airtel' : ['95', '75'].includes(local) ? 'zamtel' : '';
};

/** Opens Lenco's own card form. The card number is typed there, never into Katondo. */
function openCardForm(widget: Widget, handlers: { onSuccess: () => void; onClose: () => void; onError: () => void }) {
  const run = () => {
    const lenco = (window as unknown as { LencoPay?: LencoPayGlobal }).LencoPay;
    if (!lenco) return handlers.onError();
    lenco.getPaid({ key: widget.key, reference: widget.reference, email: widget.email, amount: widget.amount, currency: widget.currency, channels: widget.channels, onSuccess: handlers.onSuccess, onConfirmationPending: handlers.onSuccess, onClose: handlers.onClose });
  };
  if ((window as unknown as { LencoPay?: unknown }).LencoPay) return run();
  const script = document.createElement('script');
  script.src = widget.script; script.async = true; script.onload = run; script.onerror = handlers.onError;
  document.head.appendChild(script);
}

/** Pay for a checkout by mobile money (approve on the phone) or by Visa/Mastercard (Lenco's secure card form). */
export default function PayClient({ checkoutId }: { checkoutId: string }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [method, setMethod] = useState<'mobile_money' | 'card'>('mobile_money');
  const [network, setNetwork] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Summary>(`/api/payments/checkouts/${checkoutId}`).then((value) => {
    setSummary(value);
    if (value.pendingPaymentId && value.pendingMethod !== 'card') setPaymentId(value.pendingPaymentId);
    if (value.suggestedPhone && !phone) { const local = value.suggestedPhone.replace(/^\+260/, '0'); setPhone(local); setNetwork(guess(local)); }
  }).catch((failure: Error) => setError(failure.message)), [api, checkoutId, phone]);
  useEffect(() => { if (user) void load(); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!paymentId) return undefined;
    let stop = false;
    const tick = async () => {
      const value = await api<Payment>(`/api/payments/${paymentId}`).catch(() => null);
      if (stop || !value) return;
      setPayment(value);
      if (value.status === 'succeeded') window.location.href = `/orders?placed=${value.orders.map((order) => order.reference).join(',')}&paid=1`;
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 3000);
    return () => { stop = true; window.clearInterval(timer); };
  }, [paymentId, api]);

  async function pay(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setPayment(null);
    try {
      if (method === 'card') {
        const result = await api<{ paymentId: string; widget: Widget }>(`/api/payments/checkouts/${checkoutId}`, { method: 'POST', body: { method: 'card' } });
        openCardForm(result.widget, {
          onSuccess: () => setPaymentId(result.paymentId),
          onClose: () => setError('The card form was closed. Nothing is taken until you finish paying.'),
          onError: () => setError('The card form couldn’t open. Check your connection and try again.'),
        });
        return;
      }
      const result = await api<{ paymentId: string }>(`/api/payments/checkouts/${checkoutId}`, { method: 'POST', body: { network, phone } });
      setPaymentId(result.paymentId);
    } catch (failure) {
      const payload = (failure as Error & { payload?: { paymentId?: string } }).payload;
      if (method !== 'card' && payload?.paymentId && (failure as Error & { status?: number }).status === 409) setPaymentId(payload.paymentId);
      setError((failure as Error).message);
    } finally { setBusy(false); }
  }

  if (checked && !user) return <div className="orders-empty"><h1>Pay</h1><p>Sign in to pay for your order.</p><button className="button-primary" type="button" onClick={() => signIn(`/pay/${checkoutId}`)}>Sign in</button></div>;
  if (!summary) return <div className="orders-empty"><h1>Pay</h1><p>{error || 'Loading…'}</p></div>;
  if (!summary.amountMinor) return <div className="orders-empty"><h1>Nothing to pay</h1><p>These orders are already paid or cancelled.</p><a className="button-primary" href="/orders">Your orders</a></div>;

  const waiting = paymentId && (!payment || payment.status === 'pending');
  const cardWait = waiting && method === 'card';
  const canCard = summary.methods?.includes('card');
  const failed = payment?.status === 'failed';

  return (
    <div className="pay-layout">
      <h1>Pay {money(summary.amountMinor, summary.currency)}</h1>
      <ul className="checkout-items">{summary.orders.filter((order) => order.status === 'awaiting_payment').map((order) => <li key={order.id}><span>{order.title} · {order.sellerName}</span><span>{money(order.totalMinor, summary.currency)}</span></li>)}</ul>
      <p className="summary-small">Katondo holds your money until you confirm you have your items. {summary.dueAt ? `Pay by ${dateTime(summary.dueAt)}, or the order is cancelled.` : ''}</p>

      {cardWait ? (
        <div className="pay-waiting" role="status" aria-live="polite">
          <span className="pay-spinner" aria-hidden="true" />
          <h2>Confirming your payment</h2>
          <p>This takes a few seconds. Don’t close this page.</p>
        </div>
      ) : waiting ? (
        <div className="pay-waiting" role="status" aria-live="polite">
          <span className="pay-spinner" aria-hidden="true" />
          <h2>Check your phone</h2>
          <p>Approve the payment of {money(summary.amountMinor, summary.currency)} with your mobile money PIN. Don’t close this page.</p>
          <p className="summary-small">No prompt after a minute? Dial your network’s mobile money menu to see pending approvals.</p>
        </div>
      ) : (
        <form className="pay-form" onSubmit={pay}>
          {failed && <p className="studio-message error" role="alert">{payment?.failureReason || 'The payment didn’t go through.'}{payment?.failureReason?.includes('Contact support') ? '' : ' No money was taken. You can try again.'}</p>}
          {canCard && (
            <fieldset className="pay-networks">
              <legend>How do you want to pay?</legend>
              <label className="network-option"><input type="radio" name="method" value="mobile_money" checked={method === 'mobile_money'} onChange={() => { setMethod('mobile_money'); setError(''); }} /><span>Mobile money</span></label>
              <label className="network-option"><input type="radio" name="method" value="card" checked={method === 'card'} onChange={() => { setMethod('card'); setError(''); }} /><span>Visa or Mastercard</span></label>
            </fieldset>
          )}
          {method === 'mobile_money' && <>
          <fieldset className="pay-networks">
            <legend>Your mobile money network</legend>
            {summary.networks.map((item) => (
              <label key={item.id} className={`network-option network-${item.id}`}>
                <input type="radio" name="network" value={item.id} checked={network === item.id} onChange={() => setNetwork(item.id)} required />
                <span>{item.name}</span>
              </label>
            ))}
          </fieldset>
          <label className="checkout-field">Mobile money number
            <input type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(event) => { setPhone(event.target.value); const g = guess(event.target.value); if (g) setNetwork(g); }} placeholder="097 123 4567" />
          </label>
          </>}
          {error && <p className="studio-message error" role="alert">{error}</p>}
          <button type="submit" className="button-primary" disabled={busy || (method === 'mobile_money' && !network)}>{busy ? 'Opening…' : method === 'card' ? `Pay ${money(summary.amountMinor, summary.currency)} by card` : `Send payment request`}</button>
          <p className="summary-small">{method === 'card' ? 'You type your card details into our payment partner’s secure form. Katondo never sees or stores your card number.' : 'Katondo never asks for your PIN. You only enter it on your own phone, in your network’s prompt.'}</p>
        </form>
      )}
      <a className="text-link" href="/orders">Pay later from your orders</a>
    </div>
  );
}
