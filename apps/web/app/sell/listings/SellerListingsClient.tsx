'use client';

import type { Listing } from '@katondo/contracts';
import { useCallback, useEffect, useState } from 'react';
import { money } from '../../../lib/orders';
import { useSignedInUser } from '../../../lib/useSignedInUser';
import SellerAuctions from './SellerAuctions';

type Row = Listing & { status: 'draft' | 'published' | 'paused' | 'removed' };
type Payload = { seller: { id: string; displayName: string; verificationStatus: string } | null; listings: Row[] };

const statusWords: Record<string, string> = { published: 'Showing', paused: 'Hidden', draft: 'Draft' };

export default function SellerListingsClient({ auctions = false }: { auctions?: boolean }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [data, setData] = useState<Payload | null>(null);
  const [edits, setEdits] = useState<Record<string, { price: string; quantity: string }>>({});
  const [busy, setBusy] = useState('');
  const [flash, setFlash] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [filter, setFilter] = useState<'all' | 'showing' | 'hidden' | 'sold_out' | 'draft'>('all');
  const [auctionFor, setAuctionFor] = useState<string | null>(null);

  const load = useCallback(() => api<Payload>('/api/seller/listings').then((payload) => {
    setData(payload);
    setEdits(Object.fromEntries(payload.listings.map((listing) => [listing.id, { price: (listing.priceMinor / 100).toFixed(2), quantity: String(listing.quantity) }])));
  }).catch((failure: Error) => setFlash({ tone: 'error', text: failure.message })), [api]);
  useEffect(() => { if (user) void load(); }, [user, load]);

  async function update(listing: Row, body: Record<string, unknown>, done: string) {
    setBusy(listing.id); setFlash(null);
    try {
      await api(`/api/seller/listings/${listing.id}`, { method: 'PATCH', body });
      setFlash({ tone: 'success', text: done });
      await load();
    } catch (failure) { setFlash({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(''); }
  }

  function saveStock(listing: Row) {
    const edit = edits[listing.id];
    const priceMinor = Math.round(Number(edit.price.replace(/[^\d.]/g, '')) * 100);
    const quantity = Number(edit.quantity);
    if (!(priceMinor > 0) || !Number.isInteger(quantity) || quantity < 0) { setFlash({ tone: 'error', text: 'Enter a price above zero and a whole number for stock.' }); return; }
    void update(listing, { priceMinor, quantity }, quantity === 0 ? `Saved. “${listing.title}” is sold out, so it’s hidden from browsing.` : `Saved “${listing.title}”.`);
  }

  if (checked && !user) return <div className="orders-empty"><h1>Your listings</h1><p>Sign in to manage your listings.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/listings')}>Sign in</button></div>;
  if (!data) return <div className="orders-empty"><h1>Your listings</h1><p>{flash?.text || 'Loading…'}</p></div>;
  if (!data.seller) return <div className="orders-empty"><h1>Your listings</h1><p>Apply to sell to start listing items.</p><a className="button-primary" href="/sell/apply">Apply to sell</a></div>;

  const verified = data.seller.verificationStatus === 'verified';
  const shown = data.listings.filter((listing) => filter === 'all'
    || (filter === 'showing' && listing.status === 'published' && listing.quantity > 0)
    || (filter === 'hidden' && listing.status === 'paused')
    || (filter === 'sold_out' && listing.status === 'published' && listing.quantity === 0)
    || (filter === 'draft' && listing.status === 'draft'));

  return (
    <div className="orders-wrap">
      <div className="page-head-row">
        <h1>Your listings</h1>
        <a className="button-primary" href="/sell/studio">New listing</a>
      </div>
      <p className="orders-lede">Hide an item when you can’t sell it for a while, and show it again later. Set stock to 0 when it’s gone; it’s hidden from browsing until you add more, and people who saved it are told when it’s back.</p>
      {auctions && <SellerAuctions api={api} listings={data.listings} verified={verified} chosen={auctionFor} onChosen={(id) => { setAuctionFor(id); if (id) window.scrollTo({ top: 0, behavior: 'smooth' }); }} />}
      <div className="saved-tabs" role="tablist" aria-label="Filter listings">
        {([['all', 'All'], ['showing', 'Showing'], ['hidden', 'Hidden'], ['sold_out', 'Sold out'], ['draft', 'Drafts']] as const).map(([key, label]) => (
          <button key={key} role="tab" type="button" aria-selected={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      {flash && <p className={`studio-message ${flash.tone}`} role="status">{flash.text}</p>}
      {!data.listings.length && <div className="orders-empty"><p>You haven’t listed anything yet.</p></div>}
      <ul className="manage-list">
        {shown.map((listing) => {
          const image = listing.media.find((item) => item.type === 'image');
          const soldOut = listing.status === 'published' && listing.quantity === 0;
          const edit = edits[listing.id] ?? { price: '', quantity: '' };
          return (
            <li key={listing.id}>
              <a className="cart-thumb" href={`/listing/${listing.id}`}>{image ? <img src={image.thumbnailUrl ?? image.url} alt="" /> : <span aria-hidden="true">{listing.title.slice(0, 1)}</span>}</a>
              <div className="manage-main">
                <a href={`/listing/${listing.id}`}><strong>{listing.title}</strong></a>
                <span className={`order-status ${soldOut ? 'status-cancelled' : listing.status === 'published' ? 'status-confirmed' : 'status-pending'}`}>{soldOut ? 'Sold out' : statusWords[listing.status] ?? listing.status}</span>
              </div>
              <label className="manage-field">Price (K)<input inputMode="decimal" value={edit.price} onChange={(event) => setEdits({ ...edits, [listing.id]: { ...edit, price: event.target.value } })} /></label>
              <label className="manage-field">Stock<input inputMode="numeric" value={edit.quantity} onChange={(event) => setEdits({ ...edits, [listing.id]: { ...edit, quantity: event.target.value.replace(/\D/g, '') } })} /></label>
              <div className="manage-actions">
                <button type="button" className="button-quiet" disabled={busy === listing.id || (edit.price === (listing.priceMinor / 100).toFixed(2) && edit.quantity === String(listing.quantity))} onClick={() => saveStock(listing)}>Save</button>
                {listing.status === 'published' && <button type="button" className="button-quiet" disabled={busy === listing.id} onClick={() => update(listing, { status: 'paused' }, `“${listing.title}” is hidden. Buyers can’t see or order it.`)}>Hide</button>}
                {auctions && verified && listing.status === 'published' && listing.quantity > 0 && <button type="button" className="button-quiet" onClick={() => { setAuctionFor(listing.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Auction</button>}
                {(listing.status === 'paused' || listing.status === 'draft') && (
                  <button type="button" className="button-quiet" disabled={busy === listing.id || !verified} title={verified ? undefined : 'You can show listings once your seller account is approved.'} onClick={() => update(listing, { status: 'published' }, `“${listing.title}” is showing again.`)}>{listing.status === 'draft' ? 'Publish' : 'Show'}</button>
                )}
                <button type="button" className="text-button danger-button" disabled={busy === listing.id} onClick={() => { if (window.confirm(`Remove “${listing.title}” for good? You can’t undo this.`)) void update(listing, { status: 'removed' }, `Removed “${listing.title}”.`); }}>Remove</button>
              </div>
              <span className="manage-meta">{money(listing.priceMinor, listing.currency)} · {listing.categoryName}</span>
            </li>
          );
        })}
      </ul>
      {!verified && <p className="summary-small">Your seller account is still being checked. You can prepare drafts; showing them to buyers opens once you’re approved.</p>}
    </div>
  );
}
