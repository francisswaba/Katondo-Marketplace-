'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { markExposed, recordConversion, useVariant } from '../../lib/experiments';
import { apiUrl } from '../../lib/catalogue';
import { money, type Cart } from '../../lib/orders';
import LocationPicker, { type Pin } from '../../components/LocationPicker';
import { useSignedInUser } from '../../lib/useSignedInUser';

const waitSteps = ['Checking stock…', 'Reserving your items…', 'Telling the seller…', 'Almost done…'];

type Choice = { fulfilment: 'collection' | 'seller_delivery' | 'platform_delivery'; address: string; placeId: string; note: string; pin: Pin | null; landmark: string };
type Place = { id: string; province: string; district: string };

export default function CheckoutClient({ payments = false }: { payments?: boolean }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [cart, setCart] = useState<Cart | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [phone, setPhone] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [method, setMethod] = useState<'katondo' | 'direct'>(payments ? 'katondo' : 'direct');
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
  // Experiment checkout_wait_messages: 'steps' says what is happening while the order is placed.
  const waitStyle = useVariant('checkout_wait_messages');
  const [step, setStep] = useState(0);
  useEffect(() => { recordConversion('checkout_started'); }, []);
  useEffect(() => {
    if (!placing || waitStyle !== 'steps') { setStep(0); return; }
    const timer = window.setInterval(() => setStep((current) => Math.min(current + 1, waitSteps.length - 1)), 900);
    return () => window.clearInterval(timer);
  }, [placing, waitStyle]);
  const [places, setPlaces] = useState<Place[]>([]);

  useEffect(() => {
    if (!user) return;
    api<Cart>('/api/cart').then((loaded) => {
      setCart(loaded);
      setChoices(Object.fromEntries(loaded.sellers.map((seller) => [seller.sellerId, { fulfilment: 'collection', address: '', placeId: '', note: '', pin: null, landmark: '' }])));
    }).catch((failure: Error) => setError(failure.message));
  }, [user, api]);

  // Districts for the delivery picker. If the list can't be fetched the picker is
  // simply not shown and collection still works, so a slow network can't block a sale.
  useEffect(() => {
    fetch(`${apiUrl}/api/places`)
      .then((response) => (response.ok ? response.json() : { places: [] }))
      .then((data: { places?: Place[] }) => setPlaces(data.places ?? []))
      .catch(() => setPlaces([]));
  }, []);

  const provinces = useMemo(() => {
    const grouped = new Map<string, Place[]>();
    for (const place of places) grouped.set(place.province, [...(grouped.get(place.province) ?? []), place]);
    return [...grouped.entries()];
  }, [places]);

  const totals = useMemo(() => {
    if (!cart) return { items: 0, delivery: 0 };
    let items = 0; let delivery = 0;
    for (const seller of cart.sellers) {
      items += seller.items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
      if (choices[seller.sellerId]?.fulfilment === 'seller_delivery' && seller.delivery) delivery += seller.delivery.feeMinor;
      if (choices[seller.sellerId]?.fulfilment === 'platform_delivery' && cart.platformDelivery) delivery += cart.platformDelivery.feeMinor;
    }
    return { items, delivery };
  }, [cart, choices]);

  if (checked && !user) return <div className="orders-empty"><h1>Checkout</h1><p>Sign in to check out.</p><button className="button-primary" type="button" onClick={() => signIn('/checkout')}>Sign in</button></div>;
  if (!cart) return <div className="orders-empty"><h1>Checkout</h1><p>{error || 'Loading…'}</p></div>;
  if (!cart.sellers.length) return <div className="orders-empty"><h1>Nothing to check out</h1><p>Your cart is empty.</p><a className="button-primary" href="/browse">Browse Katondo</a></div>;
  if (cart.sellers.some((seller) => seller.items.some((item) => item.problem))) {
    return <div className="orders-empty"><h1>Check your cart first</h1><p>Some items have changed since you added them.</p><a className="button-primary" href="/cart">Back to your cart</a></div>;
  }

  function choose(sellerId: string, patch: Partial<Choice>) {
    setChoices((current) => ({ ...current, [sellerId]: { ...current[sellerId], ...patch } }));
  }

  async function place(event: FormEvent) {
    event.preventDefault();
    setPlacing(true); setError('');
    markExposed('checkout_wait_messages');
    try {
      const result = await api<{ orders: Array<{ id: string; reference: string }>; checkoutId: string | null; paymentRequired?: boolean }>('/api/checkout', {
        method: 'POST',
        body: {
          paymentMethod: method, acceptDirectPayment: method === 'direct' ? accepted : undefined, contactPhone: phone,
          sellers: cart!.sellers.map((seller) => ({
            sellerId: seller.sellerId,
            fulfilment: choices[seller.sellerId].fulfilment,
            deliveryAddress: choices[seller.sellerId].address,
            deliveryPlaceId: choices[seller.sellerId].placeId || undefined,
            deliveryPin: choices[seller.sellerId].pin || undefined,
            deliveryLandmark: choices[seller.sellerId].landmark || undefined,
            note: choices[seller.sellerId].note,
          })),
        },
      });
      window.dispatchEvent(new Event('katondo-cart-changed'));
      recordConversion('order_placed', true);
      window.location.href = result.paymentRequired && result.checkoutId
        ? `/pay/${result.checkoutId}`
        : `/orders?placed=${result.orders.map((order) => order.reference).join(',')}`;
    } catch (failure) {
      setError((failure as Error).message);
      setPlacing(false);
    }
  }

  return (
    <form className="cart-layout" onSubmit={place}>
      <div>
        <h1>Checkout</h1>
        {cart.sellers.map((seller, index) => {
          const choice = choices[seller.sellerId];
          const subtotal = seller.items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
          return (
            <section key={seller.sellerId} className="cart-seller" aria-labelledby={`checkout-${seller.sellerId}`}>
              <h2 id={`checkout-${seller.sellerId}`}>Order {index + 1} of {cart.sellers.length}: {seller.sellerName}</h2>
              <ul className="checkout-items">{seller.items.map((item) => <li key={item.listingId}><span>{item.quantity} × {item.title}</span><span>{money(item.priceMinor * item.quantity, item.currency)}</span></li>)}</ul>
              <fieldset className="checkout-choice">
                <legend>How will you get it?</legend>
                <label className="choice-card">
                  <input type="radio" name={`fulfil-${seller.sellerId}`} checked={choice?.fulfilment === 'collection'} onChange={() => choose(seller.sellerId, { fulfilment: 'collection' })} />
                  <span><strong>Collect from the seller</strong><small>Free. Agree a time and place in Katondo messages; meet somewhere public.</small></span>
                </label>
                {seller.delivery && (
                  <label className="choice-card">
                    <input type="radio" name={`fulfil-${seller.sellerId}`} checked={choice?.fulfilment === 'seller_delivery'} onChange={() => choose(seller.sellerId, { fulfilment: 'seller_delivery' })} />
                    <span><strong>The seller delivers, {money(seller.delivery.feeMinor, cart.currency)}</strong><small>To {seller.delivery.area}, usually in {seller.delivery.minDays === seller.delivery.maxDays ? seller.delivery.minDays : `${seller.delivery.minDays}–${seller.delivery.maxDays}`} days.</small></span>
                  </label>
                )}
                {cart.platformDelivery && (
                  <label className="choice-card">
                    <input type="radio" name={`fulfil-${seller.sellerId}`} checked={choice?.fulfilment === 'platform_delivery'} onChange={() => choose(seller.sellerId, { fulfilment: 'platform_delivery' })} />
                    <span><strong>Deliver item(s) to me, {money(cart.platformDelivery.feeMinor, cart.currency)}</strong><small>A Katondo driver collects from the seller and brings it to you. You get a 6-digit code to give the driver when it arrives.</small></span>
                  </label>
                )}
              </fieldset>
              {(choice?.fulfilment === 'seller_delivery' || choice?.fulfilment === 'platform_delivery') && (
                <>
                  <label className="checkout-field">District
                    <select required value={choice.placeId} onChange={(event) => choose(seller.sellerId, { placeId: event.target.value })}>
                      <option value="">Choose your district</option>
                      {provinces.map(([province, districts]) => (
                        <optgroup key={province} label={province}>
                          {districts.map((place) => <option key={place.id} value={place.id}>{place.district}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <label className="checkout-field">Delivery address<textarea required minLength={8} maxLength={500} rows={3} value={choice.address} onChange={(event) => choose(seller.sellerId, { address: event.target.value })} placeholder="House number, street, area and a landmark" /></label>
                  <LocationPicker pin={choice.pin} landmark={choice.landmark} onChange={(pin, landmark) => choose(seller.sellerId, { pin, landmark })} sharedWith={`${seller.sellerName} and anyone delivering this order`} />
                </>
              )}
              <label className="checkout-field">Note for {seller.sellerName} <small>(optional)</small><input maxLength={500} value={choice?.note ?? ''} onChange={(event) => choose(seller.sellerId, { note: event.target.value })} placeholder="For example, the best time to reach you" /></label>
              <p className="checkout-subtotal">Order total: <strong>{money(subtotal + (choice?.fulfilment === 'seller_delivery' && seller.delivery ? seller.delivery.feeMinor : choice?.fulfilment === 'platform_delivery' && cart.platformDelivery ? cart.platformDelivery.feeMinor : 0), cart.currency)}</strong></p>
            </section>
          );
        })}
        <section className="cart-seller">
          <h2>Your phone number</h2>
          <label className="checkout-field">So sellers can reach you about these orders<input type="tel" required inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="097 123 4567" /></label>
        </section>
      </div>
      <aside className="cart-summary" aria-label="Summary">
        <dl>
          <div><dt>Items</dt><dd>{money(totals.items, cart.currency)}</dd></div>
          <div><dt>Delivery</dt><dd>{totals.delivery ? money(totals.delivery, cart.currency) : 'Free (collection)'}</dd></div>
          <div className="summary-total"><dt>Total</dt><dd>{money(totals.items + totals.delivery, cart.currency)}</dd></div>
        </dl>
        {payments && (
          <fieldset className="checkout-choice pay-choice">
            <legend>How will you pay?</legend>
            <label className="choice-card">
              <input type="radio" name="pay" checked={method === 'katondo'} onChange={() => setMethod('katondo')} />
              <span><strong>Pay now by mobile money</strong><small>MTN, Airtel or Zamtel. Katondo holds your money and only pays the seller once you’ve confirmed you have the item. If the order is cancelled, you get it back.</small></span>
            </label>
            <label className="choice-card">
              <input type="radio" name="pay" checked={method === 'direct'} onChange={() => setMethod('direct')} />
              <span><strong>Pay the seller directly</strong><small>Cash or mobile money when you collect or receive it.</small></span>
            </label>
          </fieldset>
        )}
        {method === 'direct' && (
          <>
            <div className="pay-direct">
              <strong>You pay each seller directly</strong>
              <p>Pay in cash or by mobile money when you collect or receive your items, after you’ve checked them.</p>
              <p>Katondo isn’t part of payments made directly, can’t refund them, and isn’t responsible if something goes wrong with them, to the extent the law allows. Never pay before you’re sure the seller and the item are real.</p>
            </div>
            <label className="policy-check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} required /><span>I understand I’ll pay the seller directly</span></label>
          </>
        )}
        {error && <p className="studio-message error" role="alert">{error}</p>}
        <button className="button-primary" type="submit" disabled={placing || (method === 'direct' && !accepted)}>{placing ? (waitStyle === 'steps' ? waitSteps[step] : 'Placing your order…') : method === 'katondo' ? `Continue to pay ${money(totals.items + totals.delivery, cart.currency)}` : cart.sellers.length > 1 ? `Place ${cart.sellers.length} orders` : 'Place order'}</button>
        <p className="summary-small">{method === 'katondo' ? 'Next, you approve the payment on your phone with your mobile money PIN.' : 'Nothing is charged now. Sellers have 3 days to confirm.'}</p>
      </aside>
    </form>
  );
}
