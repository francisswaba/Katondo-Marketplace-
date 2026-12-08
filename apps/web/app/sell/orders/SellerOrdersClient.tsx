'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { apiUrl } from '../../../lib/catalogue';
import { money, openStatuses, sellerStatusLabels, type OrderSummary } from '../../../lib/orders';
import LocationPicker, { type Pin } from '../../../components/LocationPicker';
import { useSignedInUser } from '../../../lib/useSignedInUser';
import { OrderList } from '../../orders/OrdersClient';
import PayoutSettings from './PayoutSettings';

type Delivery = { offers: boolean; area: string; feeMinor: number; minDays: number; maxDays: number };
type Pickup = { address: string; phone: string; pin: Pin | null; landmark: string };
type Summary = { currency: string; completed: number; completedMinor: number; monthCompleted: number; monthMinor: number; open: number; cancelled: number };

export default function SellerOrdersClient({ payments = false }: { payments?: boolean }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [fee, setFee] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [pickup, setPickup] = useState<Pickup | null>(null);
  const [pickupMessage, setPickupMessage] = useState('');

  useEffect(() => {
    if (!user) return;
    api<{ orders: OrderSummary[] }>('/api/seller/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message));
    api<{ summary: Summary | null }>('/api/seller/sales-summary').then((payload) => setSummary(payload.summary)).catch(() => setSummary(null));
    api<{ delivery: Delivery }>('/api/seller/delivery').then((payload) => { setDelivery(payload.delivery); setFee(payload.delivery.feeMinor ? String(payload.delivery.feeMinor / 100) : ''); }).catch(() => setDelivery(null));
    api<{ pickup: Pickup }>('/api/seller/pickup').then((payload) => setPickup(payload.pickup)).catch(() => setPickup(null));
  }, [user, api]);

  async function savePickup(event: FormEvent) {
    event.preventDefault();
    if (!pickup) return;
    setPickupMessage('');
    try { await api('/api/seller/pickup', { method: 'PUT', body: pickup }); setPickupMessage('Saved. Drivers and buyers collecting from you will see this place.'); } catch (failure) { setPickupMessage((failure as Error).message); }
  }

  async function downloadHistory() {
    if (!user) return;
    const response = await fetch(`${apiUrl}/api/seller/orders/export`, { headers: { Authorization: `Bearer ${user.access_token}` } }).catch(() => null);
    if (!response?.ok) { setError('Your sales history couldn’t be downloaded. Try again.'); return; }
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: `katondo-sales-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click();
    URL.revokeObjectURL(url);
  }

  async function saveDelivery(event: FormEvent) {
    event.preventDefault();
    if (!delivery) return;
    setMessage(''); setError('');
    try {
      await api('/api/seller/delivery', { method: 'PUT', body: { ...delivery, feeMinor: Math.round(Number(fee.replace(/[^\d.]/g, '') || 0) * 100) } });
      setMessage(delivery.offers ? 'Saved. Buyers can now choose delivery from you.' : 'Saved. Buyers will collect from you.');
    } catch (failure) { setError((failure as Error).message); }
  }

  if (checked && !user) return <div className="orders-empty"><h1>Sales</h1><p>Sign in to see your shop’s orders.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/orders')}>Sign in</button></div>;
  if (!orders) return <div className="orders-empty"><h1>Sales</h1><p>{error || 'Loading…'}</p></div>;

  const open = orders.filter((order) => openStatuses.includes(order.status));
  const past = orders.filter((order) => !openStatuses.includes(order.status));
  const waiting = orders.filter((order) => order.status === 'pending').length;

  return (
    <div className="orders-wrap">
      <div className="page-head-row"><h1>Sales</h1><a className="text-link" href="/sell/listings">Your listings</a></div>
      {summary && summary.completed + summary.open > 0 && (
        <div className="history-stats" aria-label="Sales summary">
          <div><strong>{money(summary.monthMinor, summary.currency)}</strong><span>sold this month ({summary.monthCompleted} order{summary.monthCompleted === 1 ? '' : 's'})</span></div>
          <div><strong>{money(summary.completedMinor, summary.currency)}</strong><span>sold in total ({summary.completed} order{summary.completed === 1 ? '' : 's'})</span></div>
          <div><strong>{summary.open}</strong><span>in progress</span></div>
        </div>
      )}
      {waiting > 0 && <p className="order-placed"><strong>{waiting} new {waiting === 1 ? 'order needs' : 'orders need'} confirming.</strong> Orders you don’t confirm within 3 days are cancelled automatically.</p>}
      {!orders.length && <p className="orders-lede">No orders yet. When someone buys from your shop, it appears here and you get an email.</p>}
      {open.length > 0 && <><h2>To do</h2><OrderList orders={open} labels={sellerStatusLabels} showBuyer /></>}
      {past.length > 0 && (
        <>
          <div className="page-head-row"><h2>Sales history</h2><button type="button" className="button-quiet" onClick={downloadHistory}>Download (CSV)</button></div>
          <OrderList orders={past} labels={sellerStatusLabels} showBuyer />
        </>
      )}

      {payments && <PayoutSettings api={api} />}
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
      {pickup && (
        <form className="cart-seller delivery-settings" onSubmit={savePickup}>
          <h2>Where goods are collected from</h2>
          <p className="summary-small">Drivers and buyers use this to find you. Add a pin if you can; typing a landmark works too.</p>
          <label className="checkout-field">Address or area<input maxLength={500} value={pickup.address} onChange={(event) => setPickup({ ...pickup, address: event.target.value })} placeholder="Shop 4, Manda Hill Mall" /></label>
          <label className="checkout-field">Phone for the driver<input inputMode="tel" maxLength={30} value={pickup.phone} onChange={(event) => setPickup({ ...pickup, phone: event.target.value })} placeholder="097 123 4567" /></label>
          <LocationPicker pin={pickup.pin} landmark={pickup.landmark} onChange={(pin, landmark) => setPickup((current) => (current ? { ...current, pin, landmark } : current))} sharedWith="buyers who collect from you and drivers who collect for you" />
          {pickupMessage && <p className="studio-message success" role="status">{pickupMessage}</p>}
          <button type="submit" className="button-quiet">Save pickup place</button>
        </form>
      )}
    </div>
  );
}
