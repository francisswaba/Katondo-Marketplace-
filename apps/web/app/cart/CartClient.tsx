'use client';

import { useEffect, useState } from 'react';
import { money, type Cart } from '../../lib/orders';
import { useSignedInUser } from '../../lib/useSignedInUser';

export default function CartClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [cart, setCart] = useState<Cart | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (!user) return;
    api<Cart>('/api/cart').then(setCart).catch((failure: Error) => setError(failure.message));
  }, [user, api]);

  async function setQuantity(listingId: string, quantity: number) {
    setBusy(listingId); setError('');
    try {
      setCart(await api<Cart>(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity } }));
      window.dispatchEvent(new Event('katondo-cart-changed'));
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(''); }
  }

  async function saveForLater(listingId: string) {
    setBusy(listingId); setError('');
    try {
      await api(`/api/cart/items/${listingId}/save-for-later`, { method: 'POST' });
      setCart(await api<Cart>('/api/cart'));
      window.dispatchEvent(new Event('katondo-cart-changed'));
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(''); }
  }

  if (checked && !user) {
    return <div className="orders-empty"><h1>Your cart</h1><p>Sign in to see your cart.</p><button className="button-primary" type="button" onClick={() => signIn('/cart')}>Sign in</button></div>;
  }
  if (!cart) return <div className="orders-empty"><h1>Your cart</h1><p>{error || 'Loading…'}</p></div>;

  const items = cart.sellers.flatMap((seller) => seller.items);
  const blocked = items.some((item) => item.problem);
  const total = items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);

  if (!items.length) {
    return <div className="orders-empty"><h1>Your cart is empty</h1><p>Find something you like and add it here.</p><a className="button-primary" href="/browse">Browse Katondo</a></div>;
  }

  return (
    <div className="cart-layout">
      <div>
        <h1>Your cart</h1>
        <p className="orders-lede">Items from different sellers become separate orders. You’ll choose collection or delivery for each at checkout.</p>
        {error && <p className="studio-message error" role="alert">{error}</p>}
        {cart.sellers.map((seller) => (
          <section key={seller.sellerId} className="cart-seller" aria-labelledby={`seller-${seller.sellerId}`}>
            <h2 id={`seller-${seller.sellerId}`}><a href={`/shop/${seller.sellerId}`}>{seller.sellerName}</a></h2>
            <p className="cart-seller-note">{seller.delivery ? `Collect, or delivery to ${seller.delivery.area} for ${money(seller.delivery.feeMinor, cart.currency)}` : 'Collection only'}</p>
            <ul className="cart-items">
              {seller.items.map((item) => (
                <li key={item.listingId} className={item.problem ? 'has-problem' : undefined}>
                  <a className="cart-thumb" href={`/listing/${item.listingId}`}>{item.imageUrl ? <img src={item.imageUrl} alt="" /> : <span aria-hidden="true">{item.title.slice(0, 1)}</span>}</a>
                  <div className="cart-item-main">
                    <a href={`/listing/${item.listingId}`}>{item.title}</a>
                    <span>{money(item.priceMinor, item.currency)} each</span>
                    {item.problem && <strong className="cart-problem">{item.problem}</strong>}
                  </div>
                  <div className="cart-qty" role="group" aria-label={`Quantity of ${item.title}`}>
                    <button type="button" aria-label="One fewer" disabled={busy === item.listingId || item.quantity <= 1} onClick={() => setQuantity(item.listingId, item.quantity - 1)}>−</button>
                    <span aria-live="polite">{item.quantity}</span>
                    <button type="button" aria-label="One more" disabled={busy === item.listingId || item.quantity >= Math.min(item.available, 99)} onClick={() => setQuantity(item.listingId, item.quantity + 1)}>+</button>
                  </div>
                  <strong className="cart-line">{money(item.priceMinor * item.quantity, item.currency)}</strong>
                  <span className="cart-remove">
                    <button type="button" className="text-button" disabled={busy === item.listingId} onClick={() => saveForLater(item.listingId)}>Save for later</button>
                    <button type="button" className="text-button" disabled={busy === item.listingId} onClick={() => setQuantity(item.listingId, 0)}>Remove</button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <aside className="cart-summary" aria-label="Summary">
        <dl><div><dt>Items</dt><dd>{money(total, cart.currency)}</dd></div><div><dt>Delivery</dt><dd>Chosen at checkout</dd></div></dl>
        <p>You pay each seller directly when you collect or receive your items.</p>
        {blocked && <p className="cart-problem">Remove or change the items marked above to continue.</p>}
        <a className={`button-primary${blocked ? ' is-disabled' : ''}`} href={blocked ? undefined : '/checkout'} aria-disabled={blocked}>Go to checkout</a>
        <a className="text-link" href="/saved">Saved for later</a>
      </aside>
    </div>
  );
}
