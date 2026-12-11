'use client';

import { useState } from 'react';
import { useSignedInUser } from '../lib/useSignedInUser';
import { markExposed, recordConversion, useVariant } from '../lib/experiments';

/** Quantity, "Add to cart" and "Buy now" on a listing page. Signing in comes first. */
export default function AddToCart({ listingId, available, isOwnHint }: { listingId: string; available: number; isOwnHint?: boolean }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  // Experiment add_to_cart_feedback: 'tactile' adds a short vibration and an animated tick.
  const feedback = useVariant('add_to_cart_feedback');

  if (available < 1) return <div className="detail-actions"><button className="button-primary" type="button" disabled>Sold out</button></div>;

  async function add(goToCheckout: boolean) {
    if (!user) { await signIn(`/listing/${listingId}`); return; }
    setBusy(true); setMessage(null);
    try {
      await api(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity } });
      window.dispatchEvent(new Event('katondo-cart-changed'));
      recordConversion('added_to_cart', goToCheckout);
      if (goToCheckout) { window.location.href = '/checkout'; return; }
      markExposed('add_to_cart_feedback');
      if (feedback === 'tactile') { try { navigator.vibrate?.(15); } catch { /* not supported */ } }
      setMessage({ tone: 'success', text: 'Added to your cart.' });
    } catch (error) {
      setMessage({ tone: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="add-to-cart">
      <div className="detail-actions">
        {available > 1 && (
          <label className="quantity-pick">
            <span className="visually-hidden">Quantity</span>
            <select value={quantity} onChange={(event) => setQuantity(Number(event.target.value))}>
              {Array.from({ length: Math.min(available, 20) }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        )}
        <button className="button-primary" type="button" disabled={busy || !checked || isOwnHint} onClick={() => add(true)}>Buy now</button>
        <button className="button-quiet" type="button" disabled={busy || !checked || isOwnHint} onClick={() => add(false)}>Add to cart</button>
      </div>
      {message && (
        <p className={`studio-message ${message.tone}`} role="status">
          {message.tone === 'success' && feedback === 'tactile' && <span className="cart-tick" aria-hidden="true">✓</span>}
          {message.text}{message.tone === 'success' && <> <a href="/cart">View cart</a></>}
        </p>
      )}
    </div>
  );
}
