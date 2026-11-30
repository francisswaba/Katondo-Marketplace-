'use client';

import type { Listing } from '@katondo/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Countdown from '../../../components/Countdown';
import { auctionLengths, outcomeText, type Auction } from '../../../lib/auctions';
import { money } from '../../../lib/orders';

type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

/** Seller: start an auction for one of their listings, and see their auctions. */
export default function SellerAuctions({ api, listings, verified, chosen, onChosen }: { api: Api; listings: Array<Listing & { status: string }>; verified: boolean; chosen: string | null; onChosen: (id: string | null) => void }) {
  const [auctions, setAuctions] = useState<Auction[] | null>(null);
  const [starting, setStarting] = useState('');
  const [reserve, setReserve] = useState('');
  const [hours, setHours] = useState(24);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [startsAt, setStartsAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(() => api<{ auctions: Auction[] }>('/api/seller/auctions').then((payload) => setAuctions(payload.auctions)).catch(() => setAuctions([])), [api]);
  useEffect(() => { void load(); }, [load]);

  const eligible = listings.filter((listing) => listing.status === 'published' && listing.quantity > 0);
  const listing = listings.find((item) => item.id === chosen);
  useEffect(() => { if (listing) { setStarting(String(Math.max(1, Math.round(listing.priceMinor / 200)))); setReserve(''); setFlash(null); } }, [listing]);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!listing) return;
    setBusy(true); setFlash(null);
    try {
      await api('/api/seller/auctions', { method: 'POST', body: {
        listingId: listing.id, startingBidMinor: Math.round(Number(starting.replace(/[^\d.]/g, '')) * 100),
        reserveMinor: reserve.trim() ? Math.round(Number(reserve.replace(/[^\d.]/g, '')) * 100) : null,
        durationHours: hours, startsAt: when === 'later' && startsAt ? new Date(startsAt).toISOString() : undefined,
      } });
      setFlash({ tone: 'success', text: when === 'now' ? `“${listing.title}” is live. People who follow your shop have been told.` : `Auction for “${listing.title}” is scheduled.` });
      onChosen(null);
      await load();
    } catch (failure) { setFlash({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(false); }
  }

  async function cancel(auction: Auction) {
    if (!window.confirm(`Cancel the auction for “${auction.listing.title}”?`)) return;
    try { await api(`/api/seller/auctions/${auction.id}/cancel`, { method: 'POST' }); await load(); }
    catch (failure) { setFlash({ tone: 'error', text: (failure as Error).message }); }
  }

  const open = auctions?.filter((auction) => auction.status === 'live' || auction.status === 'scheduled') ?? [];
  const past = auctions?.filter((auction) => auction.status === 'ended' || auction.status === 'cancelled').slice(0, 5) ?? [];

  return (
    <section className="seller-auctions" aria-labelledby="seller-auctions-title">
      <div className="page-head-row"><h2 id="seller-auctions-title">Auctions</h2><a className="text-link" href="/auctions">See all auctions</a></div>
      {!verified && <p className="summary-small">You can run auctions once your seller account is approved.</p>}
      {verified && !listing && (
        <label className="checkout-field auction-pick">Put an item up for auction
          <select value="" onChange={(event) => onChosen(event.target.value || null)}>
            <option value="">Choose an item…</option>
            {eligible.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
      )}
      {listing && (
        <form className="auction-form" onSubmit={start}>
          <p><strong>Auction “{listing.title}”</strong></p>
          <div className="auction-form-row">
            <label className="manage-field">Starting bid (K)<input inputMode="decimal" required value={starting} onChange={(event) => setStarting(event.target.value)} /></label>
            <label className="manage-field">Reserve (K, optional)<input inputMode="decimal" value={reserve} onChange={(event) => setReserve(event.target.value)} placeholder="Lowest price you’ll accept" /></label>
            <label className="manage-field">Runs for<select value={hours} onChange={(event) => setHours(Number(event.target.value))}>{auctionLengths.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div>
          <fieldset className="auction-when">
            <legend>Starts</legend>
            <label><input type="radio" checked={when === 'now'} onChange={() => setWhen('now')} /> Now</label>
            <label><input type="radio" checked={when === 'later'} onChange={() => setWhen('later')} /> Later</label>
            {when === 'later' && <input type="datetime-local" required value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />}
          </fieldset>
          <p className="summary-small">If the highest bid reaches your reserve (or there’s no reserve), the item is sold to that bidder and an order is made. A bid in the last 2 minutes adds 2 more. You can cancel only until the first bid.</p>
          <div className="studio-nav"><button type="button" className="button-quiet" onClick={() => onChosen(null)}>Back</button><button type="submit" className="button-primary" disabled={busy}>{busy ? 'Starting…' : when === 'now' ? 'Start auction' : 'Schedule auction'}</button></div>
        </form>
      )}
      {flash && <p className={`studio-message ${flash.tone}`} role="status">{flash.text}</p>}
      {open.length > 0 && (
        <ul className="manage-auctions">
          {open.map((auction) => (
            <li key={auction.id}>
              <a href={`/auctions/${auction.id}`}><strong>{auction.listing.title}</strong></a>
              <span>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)} · {auction.bidCount} bid{auction.bidCount === 1 ? '' : 's'}{auction.reserveMinor ? ` · reserve ${money(auction.reserveMinor, auction.currency)}` : ''}</span>
              <span className="auction-card-clock">{auction.status === 'live' ? <>Ends in <Countdown endsAt={auction.endsAt} /></> : <>Starts in <Countdown endsAt={auction.startsAt} /></>}</span>
              {auction.bidCount === 0 && <button type="button" className="text-button danger-button" onClick={() => void cancel(auction)}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <ul className="manage-auctions is-past">
          {past.map((auction) => (
            <li key={auction.id}>
              <a href={`/auctions/${auction.id}`}><strong>{auction.listing.title}</strong></a>
              <span>{outcomeText(auction)}{auction.currentBidMinor ? ` · top bid ${money(auction.currentBidMinor, auction.currency)}` : ''}</span>
              {auction.orderId && <a className="text-link" href={`/orders/${auction.orderId}`}>See the order</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
