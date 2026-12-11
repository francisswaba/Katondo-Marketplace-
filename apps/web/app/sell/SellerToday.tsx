'use client';

import { useState, type FormEvent } from 'react';
import type { SellerOverview } from '@katondo/contracts';
import { getUserManager } from '../../lib/oidc';
import { money } from '../../lib/orders';
import { forgetSellerOverview, useSellerOverview } from '../../lib/sellerOverview';

type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
type Pending = SellerOverview['toConfirm'][number];

const fulfilmentWords: Record<string, string> = { collection: 'Buyer collects', seller_delivery: 'You deliver', platform_delivery: 'Katondo delivers' };

export function confirmByText(iso: string) {
  return new Date(iso).toLocaleString('en-ZM', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** One order waiting for the seller, with Confirm and "Can't sell it" right on it. */
export function ConfirmOrderCard({ order, api, onDone }: { order: Pending; api: Api; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  async function act(action: 'confirm' | 'cancel', event?: FormEvent) {
    event?.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/api/orders/${order.id}/${action}`, { method: 'POST', body: action === 'cancel' ? { reason } : {} });
      forgetSellerOverview();
      onDone(action === 'confirm' ? `Confirmed ${order.reference}. We’ve told the buyer.` : `Cancelled ${order.reference}. We’ve told the buyer why.`);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  return (
    <article className="confirm-card">
      <div className="confirm-main">
        <a className="confirm-title" href={`/orders/${order.id}`}>{order.quantity > 1 ? `${order.quantity} × ` : ''}{order.title} · {money(order.totalMinor, order.currency)}</a>
        <span className="confirm-meta">{order.reference} · {order.buyerName ?? 'Buyer'} · {fulfilmentWords[order.fulfilment] ?? order.fulfilment} · {order.paymentMethod === 'direct' ? 'Buyer pays you directly' : 'Paid through Katondo'}</span>
        <span className="confirm-deadline">Confirm by {confirmByText(order.confirmBy)}</span>
      </div>
      {!declining && (
        <div className="confirm-actions">
          <button type="button" className="button-primary" disabled={busy} onClick={() => void act('confirm')}>{busy ? 'Confirming…' : 'Confirm order'}</button>
          <button type="button" className="button-quiet" disabled={busy} onClick={() => setDeclining(true)}>Can’t sell it</button>
        </div>
      )}
      {declining && (
        <form className="confirm-decline" onSubmit={(event) => void act('cancel', event)}>
          <label>Why can’t you sell it? The buyer sees this.
            <textarea required minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Sold out, damaged…" />
          </label>
          <div className="confirm-actions">
            <button type="submit" className="button-quiet danger-text" disabled={busy}>Cancel the order</button>
            <button type="button" className="text-button" onClick={() => setDeclining(false)}>Keep it</button>
          </div>
        </form>
      )}
      {error && <p className="studio-message error" role="alert">{error}</p>}
    </article>
  );
}

/** Shown in selling mode when the signed-in account owns no shop: says so, and how to fix it. */
export function NoShop({ signedInAs }: { signedInAs: string | null }) {
  const switchAccount = async () => {
    const manager = getUserManager();
    await manager?.removeUser();
    await manager?.signinRedirect({ state: { returnTo: '/sell' }, prompt: 'login' });
  };
  return (
    <section className="no-shop">
      <h1>This account doesn’t have a shop</h1>
      <p>{signedInAs ? <>You’re signed in as <strong>{signedInAs}</strong>. </> : null}A shop belongs to one account, so its orders only show when you sign in with that account.</p>
      <div className="confirm-actions">
        <button type="button" className="button-primary" onClick={() => void switchAccount()}>Sign in with my seller account</button>
        <a className="button-quiet" href="/sell/apply">Open a shop on this account</a>
      </div>
      <p className="no-shop-note">Use the same way you signed in when you opened the shop: Google and email with password count as different accounts.</p>
    </section>
  );
}

/** Seller centre home: what needs doing now, then the shop at a glance. */
export default function SellerToday({ live = false }: { live?: boolean }) {
  const { overview, user, checked, api, signIn, error } = useSellerOverview();
  const [message, setMessage] = useState('');

  if (checked && !user) {
    return <section className="no-shop"><h1>Seller centre</h1><p>Sign in to see your shop’s orders.</p><button type="button" className="button-primary" onClick={() => void signIn('/sell')}>Sign in</button><p className="no-shop-note">New to selling? <a href="/sell/apply">Open a shop</a>.</p></section>;
  }
  if (overview === undefined) return <p className="orders-lede">{error || 'Loading your shop…'}</p>;
  if (!overview?.shop) return <NoShop signedInAs={overview?.signedInAs ?? null} />;

  const { shop, toConfirm, counts } = overview;
  const name = String(user?.profile?.given_name ?? user?.profile?.name ?? '').trim().split(' ')[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const approved = shop.status === 'verified';
  return (
    <div className="seller-today">
      <div className="seller-today-head">
        <div>
          <p>You’re selling as <strong>{shop.name}</strong>{approved ? ' · Approved shop' : ''}</p>
          <h1>{greeting}{name ? `, ${name}` : ''}.</h1>
        </div>
        <a href={`/shop/${shop.id}`}>See your shop as buyers do</a>
      </div>
      {!approved && <p className="order-placed"><strong>We’re checking your application.</strong> <a href="/sell/apply">See where it is</a>. You can save drafts in the meantime.</p>}
      {message && <p className="studio-message success" role="status">{message}</p>}

      <section className="seller-panel" aria-labelledby="todo-title">
        <div className="seller-panel-head"><h2 id="todo-title">Needs you now</h2><span>Orders you don’t confirm within 3 days are cancelled</span></div>
        {toConfirm.length === 0 && <p className="orders-lede">Nothing to confirm. New orders show here, and we email you.</p>}
        {toConfirm.map((order) => <ConfirmOrderCard key={order.id} order={order} api={api} onDone={setMessage} />)}
      </section>

      <section className="seller-stats" aria-label="Your shop at a glance">
        <div><strong>{counts.inProgress}</strong><span>{counts.inProgress === 1 ? 'order' : 'orders'} in progress</span></div>
        <div><strong>{money(overview.monthMinor, overview.currency)}</strong><span>sold this month</span></div>
        <div><strong>{shop.onSale}</strong><span>{shop.onSale === 1 ? 'item' : 'items'} on sale</span></div>
      </section>

      <section aria-labelledby="shop-title" className="seller-links">
        <h2 id="shop-title">Your shop</h2>
        <div>
          <a href="/sell/orders"><strong>Orders</strong><span>Confirm, mark ready, sales history</span></a>
          <a href="/sell/listings"><strong>Listings</strong><span>Price, stock, hide or show</span></a>
          <a href="/sell/delivery"><strong>Delivery and pickup</strong><span>Where buyers collect, your delivery fee</span></a>
          {live ? <a href="/sell/live"><strong><span className="live-dot" aria-hidden="true" />Go live</strong><span>Show items on camera</span></a> : <a href="/sell/studio"><strong>Add an item</strong><span>Photos, price and how it looks</span></a>}
        </div>
      </section>
    </div>
  );
}
