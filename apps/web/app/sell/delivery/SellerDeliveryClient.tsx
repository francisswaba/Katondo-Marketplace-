'use client';

import { useEffect, useState, type FormEvent } from 'react';
import LocationPicker, { type Pin } from '../../../components/LocationPicker';
import { useSignedInUser } from '../../../lib/useSignedInUser';

type Delivery = { offers: boolean; area: string; feeMinor: number; minDays: number; maxDays: number };
type Pickup = { address: string; phone: string; pin: Pin | null; landmark: string };

/** Seller centre → Delivery: where buyers collect from, and whether (and for how much) the seller delivers. */
export default function SellerDeliveryClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [fee, setFee] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pickup, setPickup] = useState<Pickup | null>(null);
  const [pickupMessage, setPickupMessage] = useState('');

  useEffect(() => {
    if (!user) return;
    api<{ delivery: Delivery }>('/api/seller/delivery').then((payload) => { setDelivery(payload.delivery); setFee(payload.delivery.feeMinor ? String(payload.delivery.feeMinor / 100) : ''); }).catch((failure: Error) => setError(failure.message));
    api<{ pickup: Pickup }>('/api/seller/pickup').then((payload) => setPickup(payload.pickup)).catch(() => setPickup(null));
  }, [user, api]);

  async function savePickup(event: FormEvent) {
    event.preventDefault();
    if (!pickup) return;
    setPickupMessage('');
    try { await api('/api/seller/pickup', { method: 'PUT', body: pickup }); setPickupMessage('Saved. Drivers and buyers collecting from you will see this place.'); } catch (failure) { setPickupMessage((failure as Error).message); }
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

  if (checked && !user) return <div className="orders-empty"><h1>Delivery and pickup</h1><p>Sign in to change your shop’s delivery.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/delivery')}>Sign in</button></div>;

  return (
    <div className="orders-wrap">
      <div className="page-head-row"><h1>Delivery and pickup</h1></div>
      {!delivery && !pickup && <p className="orders-lede">{error || 'Loading…'}</p>}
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
