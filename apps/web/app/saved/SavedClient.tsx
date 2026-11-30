'use client';

import type { Listing } from '@katondo/contracts';
import { useEffect, useState } from 'react';
import ListingCard from '../../components/ListingCard';
import { money } from '../../lib/orders';
import { useSignedInUser } from '../../lib/useSignedInUser';

type Saved = {
  listings: Array<{ listing: Listing; available: boolean; savedAt: string; priceWhenSavedMinor: number }>;
  shops: Array<{ sellerId: string; name: string; tagline: string | null; listingCount: number; followedAt: string }>;
};

export default function SavedClient({ locale }: { locale: string }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [tab, setTab] = useState<'items' | 'shops'>('items');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    api<Saved>('/api/saved').then(setSaved).catch((failure: Error) => setError(failure.message));
  }, [user, api]);

  async function unsave(listingId: string) {
    await api(`/api/saved/listings/${listingId}`, { method: 'DELETE' }).catch(() => undefined);
    setSaved((current) => current && { ...current, listings: current.listings.filter((item) => item.listing.id !== listingId) });
  }
  async function moveToCart(listingId: string) {
    setError('');
    try {
      await api(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity: 1 } });
      await unsave(listingId);
      window.dispatchEvent(new Event('katondo-cart-changed'));
    } catch (failure) { setError((failure as Error).message); }
  }
  async function unfollow(sellerId: string) {
    await api(`/api/saved/shops/${sellerId}`, { method: 'DELETE' }).catch(() => undefined);
    setSaved((current) => current && { ...current, shops: current.shops.filter((shop) => shop.sellerId !== sellerId) });
  }

  if (checked && !user) return <div className="orders-empty"><h1>Saved</h1><p>Sign in to see the items you’ve saved and the shops you follow.</p><button className="button-primary" type="button" onClick={() => signIn('/saved')}>Sign in</button></div>;
  if (!saved) return <div className="orders-empty"><h1>Saved</h1><p>{error || 'Loading…'}</p></div>;

  return (
    <div className="orders-wrap">
      <h1>Saved</h1>
      <div className="saved-tabs" role="tablist" aria-label="Saved">
        <button role="tab" type="button" aria-selected={tab === 'items'} onClick={() => setTab('items')}>Items ({saved.listings.length})</button>
        <button role="tab" type="button" aria-selected={tab === 'shops'} onClick={() => setTab('shops')}>Shops you follow ({saved.shops.length})</button>
      </div>
      {error && <p className="studio-message error" role="alert">{error}</p>}
      {tab === 'items' && (
        saved.listings.length
          ? (
            <>
              <p className="orders-lede">We’ll email you if a saved item gets cheaper or comes back in stock. You can turn that off in account settings.</p>
              <div className="saved-grid">
                {saved.listings.map(({ listing, available, priceWhenSavedMinor }) => (
                  <div key={listing.id} className={`saved-item${available ? '' : ' unavailable'}`}>
                    <ListingCard listing={listing} locale={locale} />
                    {listing.priceMinor < priceWhenSavedMinor && <p className="saved-drop">Now {money(listing.priceMinor, listing.currency)}, was {money(priceWhenSavedMinor, listing.currency)}</p>}
                    {!available && <p className="saved-drop muted">Not available right now</p>}
                    <div className="saved-actions">
                      {available && <button type="button" className="button-quiet" onClick={() => moveToCart(listing.id)}>Move to cart</button>}
                      <button type="button" className="text-button" onClick={() => unsave(listing.id)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
          : <div className="orders-empty"><p>Tap Save on any item to keep it here for later.</p><a className="button-primary" href="/browse">Browse Katondo</a></div>
      )}
      {tab === 'shops' && (
        saved.shops.length
          ? (
            <ul className="order-list">
              {saved.shops.map((shop) => (
                <li key={shop.sellerId} className="followed-shop">
                  <a href={`/shop/${shop.sellerId}`}>
                    <strong>{shop.name}</strong>
                    <span>{shop.tagline || `${shop.listingCount} item${shop.listingCount === 1 ? '' : 's'} for sale`}</span>
                  </a>
                  <button type="button" className="text-button" onClick={() => unfollow(shop.sellerId)}>Unfollow</button>
                </li>
              ))}
            </ul>
          )
          : <div className="orders-empty"><p>Follow a shop from its page to find it again quickly.</p></div>
      )}
    </div>
  );
}
