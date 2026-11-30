'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { openStatuses, sellerStatusLabels, type OrderSummary } from '../../../lib/orders';
import { useSignedInUser } from '../../../lib/useSignedInUser';
import { OrderList } from '../../orders/OrdersClient';

type Delivery = { offers: boolean; area: string; feeMinor: number; minDays: number; maxDays: number };

export default function SellerOrdersClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [fee, setFee] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    api<{ orders: OrderSummary[] }>('/api/seller/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message));
    api<{ delivery: Delivery }>('/api/seller/delivery').then((payload) => { setDelivery(payload.delivery); setFee(payload.delivery.feeMinor ? String(payload.delivery.feeMinor / 100) : ''); }).catch(() => setDelivery(null));
  }, [user, api]);

  async function saveDelivery(event: FormEvent) {
    event.preventDefault();
    if (!delivery) return;
    setMessage(''); setError('');
    try {
      await api('/api/seller/delivery', { method: 'PUT', body: { ...delivery, feeMinor: Math.round(Number(fee.replace(/[^\d.]/g, '') || 0) * 100) } });
      setMessage(delivery.offers ? 'Saved. Buyers can now choose delivery from you.' : 'Saved. Buyers will collect from you.');
    } catch (failure) { setError((failure as Error).message); }
  }

  if (checked && !user) return <div className="orders-empty"><h1>Shop orders</h1><p>Sign in to see your shop’s orders.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/orders')}>Sign in</button></div>;
  if (!orders) return <div className="orders-empty"><h1>Shop orders</h1><p>{error || 'Loading…'}</p></div>;

  const open = orders.filter((order) => openStatuses.includes(order.status));
  const past = orders.filter((order) => !openStatuses.includes(order.status));
  const waiting = orders.filter((order) => order.status === 'pending').length;

  return (
    <div className="orders-wrap">
      <h1>Shop orders</h1>
      {waiting > 0 && <p className="order-placed"><strong>{waiting} new {waiting === 1 ? 'order needs' : 'orders need'} confirming.</strong> Orders you don’t confirm within 3 days are cancelled automatically.</p>}
      {!orders.length && <p className="orders-lede">No orders yet. When someone buys from your shop, it appears here and you get an email.</p>}
      {open.length > 0 && <><h2>To do</h2><OrderList orders={open} labels={sellerStatusLabels} showBuyer /></>}
      {past.length > 0 && <><h2>Done</h2><OrderList orders={past} labels={sellerStatusLabels} showBuyer /></>}

      {delivery && (
        <form className="cart-seller delivery-settings" onSubmit={saveDelivery}>
          <h2>Delivery</h2>
          <p className="orders-lede">Buyers can always collect from you. If you also deliver, say where and what you charge; the fee is added to their order.</p>
          <label className="policy-check"><input type="checkbox" checked={delivery.offers} onChange={(event) => setDelivery({ ...delivery, offers: event.target.checked })} /><span>I deliver</span></label>
          {delivery.offers && (
            <div className="delivery-fields">
              <label className="checkout-field">Where you deliver<input required minLength={3} maxLength={200} value={delivery.area} onChange={(event) => setDelivery({ ...delivery, area: event.target.value })} placeholder="Lusaka, within 15 km of Woodlands" /></label>
              <label className="checkout-field">Delivery fee (ZMW)<input required inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="50" /></label>
              <label className="checkout-field">Days, from<input required type="number" min={0} max={60} value={delivery.minDays} onChange={(event) => setDelivery({ ...delivery, minDays: Number(event.target.value) })} /></label>
              <label className="checkout-field">to<input required type="number" min={0} max={60} value={delivery.maxDays} onChange={(event) => setDelivery({ ...delivery, maxDays: Number(event.target.value) })} /></label>
            </div>
          )}
          {message && <p className="studio-message success" role="status">{message}</p>}
          {error && <p className="studio-message error" role="alert">{error}</p>}
          <button type="submit" className="button-primary">Save delivery settings</button>
        </form>
      )}
    </div>
  );
}
