'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Countdown from '../../../components/Countdown';
import PatternArt from '../../../components/PatternArt';
import { outcomeText, type AuctionDetail } from '../../../lib/auctions';
import { apiUrl } from '../../../lib/catalogue';
import { dateTime, money } from '../../../lib/orders';
import { useSignedInUser } from '../../../lib/useSignedInUser';

export default function AuctionClient({ auctionId, compact = false }: { auctionId: string; compact?: boolean }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [data, setData] = useState<AuctionDetail | null>(null);
  const [offset, setOffset] = useState(0);
  const [amount, setAmount] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const touched = useRef(false);

  const load = useCallback(async () => {
    const response = await fetch(`${apiUrl}/api/auctions/${encodeURIComponent(auctionId)}`, { headers: user ? { Authorization: `Bearer ${user.access_token}` } : {} }).catch(() => null);
    if (response?.status === 404) { setMissing(true); return; }
    const payload = await response?.json().catch(() => null) as AuctionDetail | null;
    if (!response?.ok || !payload) return;
    setData(payload);
    setOffset(new Date(payload.serverTime).getTime() - Date.now());
    if (!touched.current) setAmount((payload.auction.minNextBidMinor / 100).toFixed(0));
  }, [auctionId, user]);

  useEffect(() => {
    if (!checked) return undefined;
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 3000);
    return () => window.clearInterval(timer);
  }, [checked, load]);

  async function bid(event: FormEvent) {
    event.preventDefault();
    if (!user) { await signIn(`/auctions/${auctionId}`); return; }
    const amountMinor = Math.round(Number(amount.replace(/[^\d.]/g, '')) * 100);
    setBusy(true); setFlash(null);
    try {
      const result = await api<{ extended: boolean }>(`/api/auctions/${auctionId}/bids`, { method: 'POST', body: { amountMinor, ...(data?.viewer?.needsPhone ? { contactPhone: phone } : {}) } });
      touched.current = false;
      setFlash({ tone: 'success', text: result.extended ? 'You’re the top bidder. Your late bid added two minutes to the clock.' : 'You’re the top bidder.' });
      await load();
    } catch (failure) {
      setFlash({ tone: 'error', text: (failure as Error).message });
      await load();
    } finally { setBusy(false); }
  }

  if (missing) return <div className="orders-empty"><h1>Auction not found</h1><p>It may have been removed.</p><a className="button-primary" href="/auctions">See auctions</a></div>;
  if (!data) return <div className="orders-empty"><h1>Auction</h1><p>Loading…</p></div>;

  const { auction, bids, viewer } = data;
  const images = auction.listing.media.filter((item) => item.type === 'image');
  const live = auction.status === 'live';
  const price = auction.currentBidMinor ?? auction.startingBidMinor;
  const quick = [auction.minNextBidMinor, auction.minNextBidMinor + auction.bidIncrementMinor, auction.minNextBidMinor + auction.bidIncrementMinor * 4];

  return (
    <div className={compact ? 'auction-layout is-compact' : 'auction-layout'}>
      {!compact && <div className="auction-media">
        <PatternArt type={auction.listing.productType} imageUrl={images[0]?.url} label={auction.listing.title} />
        {images.length > 1 && <div className="detail-thumbs">{images.slice(1, 5).map((image, index) => <span key={image.url}><PatternArt type={auction.listing.productType} imageUrl={image.thumbnailUrl ?? image.url} label={`${auction.listing.title}, photo ${index + 2}`} /></span>)}</div>}
      </div>}
      <div className="auction-info">
        {!compact && <a className="text-link" href="/auctions">All auctions</a>}
        {compact ? <h2 className="compact-title">Auction: {auction.listing.title}</h2> : <h1>{auction.listing.title}</h1>}
        <p className="orders-lede">From <a href={`/shop/${auction.sellerId}`}>{auction.sellerName}</a> · {auction.listing.condition}</p>

        <section className={`bid-board${live ? ' is-live' : ''}`} aria-live="polite">
          <div>
            <small>{auction.currentBidMinor === null ? 'Starting bid' : 'Current bid'}</small>
            <strong>{money(price, auction.currency)}</strong>
            <span>{auction.bidCount} bid{auction.bidCount === 1 ? '' : 's'}{auction.hasReserve ? (auction.reserveMet ? ' · reserve met' : ' · reserve not met yet') : ''}</span>
          </div>
          <div className="bid-clock">
            <small>{live ? 'Ends in' : auction.status === 'scheduled' ? 'Starts in' : ''}</small>
            {live && <Countdown endsAt={auction.endsAt} offsetMs={offset} className="bid-countdown" />}
            {auction.status === 'scheduled' && <Countdown endsAt={auction.startsAt} offsetMs={offset} className="bid-countdown" />}
            {(auction.status === 'ended' || auction.status === 'cancelled') && <strong className="bid-countdown">{outcomeText(auction)}</strong>}
            {live && <span>{dateTime(auction.endsAt)}{auction.extensions ? `, extended ${auction.extensions}×` : ''}</span>}
          </div>
        </section>

        {viewer?.leading && live && <p className="studio-message success" role="status">You’re the top bidder.</p>}
        {viewer && !viewer.leading && viewer.myTopBidMinor !== null && live && <p className="studio-message error" role="status">You’ve been outbid. Your highest bid was {money(viewer.myTopBidMinor, auction.currency)}.</p>}
        {viewer?.won && <p className="studio-message success" role="status">You won this auction. <a href={`/orders/${viewer.orderId}`}>See your order</a> and arrange collection with the seller.</p>}
        {viewer?.isSeller && auction.orderId && <p className="studio-message success">Sold. <a href={`/orders/${auction.orderId}`}>See the order</a>.</p>}
        {auction.status === 'cancelled' && <p className="studio-message">This auction was cancelled{auction.cancelReason ? `: ${auction.cancelReason}` : '.'}</p>}

        {live && !viewer?.isSeller && (
          <form className="bid-form" onSubmit={bid}>
            <label className="checkout-field">Your bid (K)
              <input inputMode="decimal" value={amount} onChange={(event) => { touched.current = true; setAmount(event.target.value); }} aria-describedby="bid-hint" />
            </label>
            <p id="bid-hint" className="summary-small">Bid {money(auction.minNextBidMinor, auction.currency)} or more.</p>
            <div className="bid-quick">
              {quick.map((value) => <button key={value} type="button" className="button-quiet" onClick={() => { touched.current = true; setAmount((value / 100).toFixed(0)); }}>{money(value, auction.currency)}</button>)}
            </div>
            {user && viewer?.needsPhone && (
              <label className="checkout-field">Your phone number, so the seller can reach you if you win
                <input type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="097 123 4567" />
              </label>
            )}
            {flash && <p className={`studio-message ${flash.tone}`} role="status">{flash.text}</p>}
            <button className="button-primary bid-button" type="submit" disabled={busy}>{!user ? 'Sign in to bid' : busy ? 'Placing bid…' : `Bid ${amount ? `K${Number(amount.replace(/[^\d.]/g, '') || 0).toLocaleString('en-ZM')}` : ''}`}</button>
            <p className="summary-small">A bid is a promise to buy. {data.paysThroughKatondo ? 'If you win, you pay through Katondo within 48 hours; we hold the money until you have the item.' : 'If you win, you pay the seller directly when you collect the item, after checking it.'}</p>
          </form>
        )}

        <h2>Bids</h2>
        {compact && bids.length > 5 && null}
        {!bids.length && <p className="orders-lede">No bids yet. {live ? 'Be the first.' : ''}</p>}
        <ol className="bid-list">
          {bids.map((item, index) => (
            <li key={item.id} className={item.mine ? 'is-mine' : undefined}>
              <span>{item.label}{index === 0 && auction.status !== 'cancelled' ? (live ? ' · leading' : auction.outcome === 'sold' ? ' · won' : '') : ''}</span>
              <strong>{money(item.amountMinor, auction.currency)}</strong>
              <small>{dateTime(item.at)}</small>
            </li>
          ))}
        </ol>

        {!compact && <h2>About this item</h2>}
        {!compact && <p className="detail-description">{auction.listing.description}</p>}
        <a className="text-link" href={compact ? `/auctions/${auction.id}` : `/listing/${auction.listing.id}`}>{compact ? 'Open the auction page' : 'See the full listing'}</a>
      </div>
    </div>
  );
}
