'use client';

import type { FeatureFlags } from '@katondo/contracts';
import { useCallback, useEffect, useState } from 'react';
import { dateTime, fulfilmentLabel, money, sellerStatusLabels, statusLabels, type OrderSummary } from '../../../lib/orders';
import { useSignedInUser } from '../../../lib/useSignedInUser';

type Detail = OrderSummary & {
  listingId: string | null; deliveryAddress: string | null; deliveryPin: { lat: number; lng: number } | null; deliveryLandmark: string | null; contactPhone: string | null; note: string | null;
  cancelReason: string | null; cancelledBy: string | null; completedBy: string | null; handoverFeeMinor?: number;
  items: Array<{ listingId: string | null; title: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number }>;
  events: Array<{ status: string; actor: string; note: string | null; at: string }>;
};
type Courier = { reference: string; status: string; driverName: string | null; deliveryCode: string | null };
const courierText: Record<string, string> = {
  unassigned: 'We’re finding a driver.', assigned: 'A driver has been chosen.', accepted: 'Your driver is on the way to collect it.',
  picked_up: 'Your order is out for delivery.', delivered: 'Delivered.', failed: 'We couldn’t deliver. Delivery support will contact you.', cancelled: 'This delivery was cancelled.',
};
type Payload = { role: 'buyer' | 'seller'; actions: string[]; order: Detail };

const actionText: Record<string, { label: string; done: string; primary?: boolean }> = {
  confirm: { label: 'Confirm order', done: 'Confirmed. The buyer has been told.', primary: true },
  ready: { label: 'Mark ready to collect', done: 'Marked ready. The buyer has been told to arrange collection.', primary: true },
  handover: { label: 'Let Katondo deliver', done: 'Handed to Katondo. A driver will collect it from you; keep it packed and ready. The buyer has been told.' },
  dispatch: { label: 'Mark as sent', done: 'Marked as sent. The buyer has been told.', primary: true },
  complete: { label: 'Mark as complete', done: 'Order complete.', primary: true },
  cancel: { label: 'Cancel order', done: 'Order cancelled. The other person has been told, and the stock is back on the listing.' },
};

const stepsFor = (fulfilment: string) => ['pending', 'confirmed', fulfilment !== 'collection' ? 'dispatched' : 'ready_for_collection', 'completed'];

export default function OrderClient({ orderId, features }: { orderId: string; features: FeatureFlags }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [courier, setCourier] = useState<Courier | null>(null);

  const load = useCallback(() => api<Payload>(`/api/orders/${orderId}`).then(setData).catch((failure: Error) => setError(failure.message)), [api, orderId]);
  useEffect(() => { if (user) void load(); }, [user, load]);
  // Katondo delivery is separate and may not apply to this order (or may be switched off); no delivery just means no card.
  useEffect(() => { if (user) api<Courier>(`/api/orders/${orderId}/delivery`).then(setCourier).catch(() => setCourier(null)); }, [user, api, orderId]);

  if (checked && !user) return <div className="orders-empty"><h1>Order</h1><p>Sign in to see this order.</p><button className="button-primary" type="button" onClick={() => signIn(`/orders/${orderId}`)}>Sign in</button></div>;
  if (!data) return <div className="orders-empty"><h1>Order</h1><p>{error || 'Loading…'}</p></div>;

  const { order, role, actions } = data;
  const labels = role === 'seller' ? sellerStatusLabels : statusLabels;
  const steps = stepsFor(order.fulfilment);
  const reached = order.status === 'cancelled' ? -1 : steps.indexOf(order.status);

  async function act(action: string) {
    if (action === 'cancel' && !cancelling) { setCancelling(true); return; }
    setBusy(true); setError(''); setFlash('');
    try {
      await api(`/api/orders/${orderId}/${action}`, { method: 'POST', body: action === 'cancel' ? { reason } : {} });
      setFlash(actionText[action].done);
      setCancelling(false); setReason('');
      await load();
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  const completeLabel = role === 'buyer' ? 'I’ve received it' : order.fulfilment !== 'collection' ? 'Mark as delivered' : 'Mark as collected';

  return (
    <div className="order-detail">
      <a className="text-link" href={role === 'seller' ? '/sell/orders' : '/orders'}>{role === 'seller' ? 'All shop orders' : 'All your orders'}</a>
      <h1>{order.title}</h1>
      <p className="orders-lede">{order.reference} · {role === 'seller' ? `from ${order.buyerName ?? 'a buyer'}` : `from ${order.sellerName}`} · placed {dateTime(order.createdAt)}</p>

      {order.status === 'cancelled'
        ? <div className="order-cancelled" role="status"><strong>Cancelled{order.cancelledBy === 'buyer' ? ' by the buyer' : order.cancelledBy === 'seller' ? ' by the seller' : ''}</strong>{order.cancelReason && <p>{order.cancelReason}</p>}</div>
        : (
          <ol className="order-steps" aria-label="Order progress">
            {steps.map((step, index) => <li key={step} className={index <= reached ? 'done' : undefined} aria-current={index === reached ? 'step' : undefined}>{labels[step]}</li>)}
          </ol>
        )}

      {flash && <p className="studio-message success" role="status">{flash}</p>}
      {error && <p className="studio-message error" role="alert">{error}</p>}

      {order.paymentMethod === 'katondo' && (
        <p className={`pay-status pay-${order.paymentStatus}`}>
          {order.paymentStatus === 'unpaid' && `Not paid yet${order.paymentDueAt ? `: pay by ${dateTime(order.paymentDueAt)}` : ''}.`}
          {order.paymentStatus === 'paid' && (role === 'buyer' ? 'Paid through Katondo. We hold it until you confirm you have the item.' : 'Paid through Katondo. You’re paid once the buyer confirms they have it, or 5 days after you hand it over.')}
          {order.paymentStatus === 'refunded' && `Refunded ${money(order.refundedMinor ?? order.totalMinor, order.currency)} to the buyer.`}
          {order.paymentStatus === 'partly_refunded' && `Partly refunded: ${money(order.refundedMinor ?? 0, order.currency)}.`}
        </p>
      )}
      {actions.length > 0 && (
        <div className="order-actions">
          {actions.includes('pay') && order.checkoutId && <a className="button-primary" href={`/pay/${order.checkoutId}`}>Pay {money(order.totalMinor, order.currency)}</a>}
          {actions.filter((action) => action !== 'cancel' && action !== 'pay').map((action) => (
            <button key={action} type="button" className={actionText[action].primary ? 'button-primary' : 'button-quiet'} disabled={busy} onClick={() => act(action)}>{action === 'complete' ? completeLabel : action === 'handover' && order.handoverFeeMinor ? `Let Katondo deliver (${money(order.handoverFeeMinor, order.currency)} fee)` : actionText[action].label}</button>
          ))}
          {actions.includes('cancel') && !cancelling && <button type="button" className="button-quiet" disabled={busy} onClick={() => act('cancel')}>Cancel order</button>}
        </div>
      )}
      {cancelling && (
        <div className="order-cancel-form">
          <label className="checkout-field">Why are you cancelling? {role === 'buyer' ? 'The seller' : 'The buyer'} will see this.<textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <div className="order-actions"><button type="button" className="button-primary danger-fill" disabled={busy || reason.trim().length < 3} onClick={() => act('cancel')}>Cancel this order</button><button type="button" className="button-quiet" onClick={() => setCancelling(false)}>Keep the order</button></div>
        </div>
      )}

      <div className="order-grid">
        <section>
          <h2>Items</h2>
          <ul className="checkout-items">{order.items.map((item, index) => <li key={index}><span>{item.quantity} × {item.listingId ? <a href={`/listing/${item.listingId}`}>{item.title}</a> : item.title}</span><span>{money(item.lineTotalMinor, order.currency)}</span></li>)}</ul>
          <dl className="order-sums">
            <div><dt>Items</dt><dd>{money(order.itemsTotalMinor, order.currency)}</dd></div>
            <div><dt>{fulfilmentLabel(order.fulfilment)}</dt><dd>{order.deliveryFeeMinor ? money(order.deliveryFeeMinor, order.currency) : 'Free'}</dd></div>
            <div className="summary-total"><dt>Total</dt><dd>{money(order.totalMinor, order.currency)}</dd></div>
          </dl>
          {order.paymentMethod !== 'katondo' && <p className="summary-small">{role === 'buyer' ? (order.fulfilment === 'platform_delivery' ? 'Pay the driver in cash when it arrives, after checking it.' : `Pay ${order.sellerName} directly when you ${order.fulfilment !== 'collection' ? 'receive' : 'collect'} it, after checking it.`) : (order.fulfilment === 'platform_delivery' ? 'A Katondo driver delivers this and collects payment from the buyer. Katondo will settle the item money with you.' : `The buyer pays you directly on ${order.fulfilment !== 'collection' ? 'delivery' : 'collection'}.`)}</p>}
        </section>
        <section>
          <h2>{order.fulfilment !== 'collection' ? 'Delivery' : 'Collection'}</h2>
          {order.deliveryAddress && <p className="order-address">{order.deliveryAddress}</p>}
          {order.deliveryLandmark && <p className="order-address"><strong>Landmark:</strong> {order.deliveryLandmark}</p>}
          {order.deliveryPin && <p><a href={`https://www.google.com/maps/search/?api=1&query=${order.deliveryPin.lat},${order.deliveryPin.lng}`} target="_blank" rel="noreferrer">Open the delivery pin in maps</a></p>}
          {role === 'buyer' && courier && (
            <div className="order-address" role="status">
              <strong>{courierText[courier.status] ?? 'Delivery in progress.'}</strong>
              {courier.driverName && courier.status !== 'cancelled' && <p>Your driver: {courier.driverName}</p>}
              {courier.deliveryCode && <p>Give the driver this code when your order arrives: <strong style={{ letterSpacing: '4px', fontSize: '1.25em' }}>{courier.deliveryCode}</strong></p>}
            </div>
          )}
          {role === 'seller' && order.contactPhone && <p>Buyer’s phone: <a href={`tel:${order.contactPhone}`}>{order.contactPhone}</a></p>}
          {order.note && <p className="order-note"><strong>Note from the buyer:</strong> {order.note}</p>}
          {features.messaging && order.listingId && role === 'buyer' && <a className="button-quiet" href={`/messages?listing=${order.listingId}`}>Message {order.sellerName}</a>}
          {features.messaging && role === 'seller' && <a className="button-quiet" href="/messages">Open your messages</a>}
          <h2>History</h2>
          <ul className="order-history">{order.events.map((event, index) => <li key={index}><span>{labels[event.status] ?? event.status}</span><small>{dateTime(event.at)}</small>{event.note && <p>{event.note}</p>}</li>)}</ul>
          <div className="order-links">
            {order.status === 'completed' && features.reviews && <a className="button-quiet" href={`/orders/${order.id}/review`}>Leave a review</a>}
            {features.support && <a className="report-link" href={`/help/new?category=order_problem&subject=${order.id}&label=${encodeURIComponent(`${order.reference}: ${order.title}`)}`}>Get help with this order</a>}
          </div>
        </section>
      </div>
    </div>
  );
}
