'use client';

import { useCallback, useEffect, useState } from 'react';
import Countdown from '../../components/Countdown';
import PatternArt from '../../components/PatternArt';
import { outcomeText, type Auction } from '../../lib/auctions';
import { apiUrl } from '../../lib/catalogue';
import { money } from '../../lib/orders';

type View = 'live' | 'upcoming' | 'ended';

export default function AuctionsClient() {
  const [view, setView] = useState<View>('live');
  const [data, setData] = useState<{ auctions: Auction[]; offset: number } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const response = await fetch(`${apiUrl}/api/auctions?view=${view}`).catch(() => null);
    const payload = await response?.json().catch(() => null) as { auctions?: Auction[]; serverTime?: string; error?: string } | null;
    if (!response?.ok || !payload?.auctions) { setError(payload?.error || 'Auctions couldn’t load. Check your connection.'); return; }
    setError('');
    setData({ auctions: payload.auctions, offset: new Date(payload.serverTime!).getTime() - Date.now() });
  }, [view]);

  useEffect(() => {
    setData(null);
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <div>
      <div className="auctions-head">
        <h1>Auctions</h1>
        <p>Bid on items from sellers across Zambia. The highest bid when the clock runs out wins. A bid in the last two minutes adds two more, so everyone gets a fair last say.</p>
      </div>
      <div className="saved-tabs" role="tablist" aria-label="Which auctions">
        {([['live', 'Live now'], ['upcoming', 'Starting soon'], ['ended', 'Just ended']] as const).map(([key, label]) => (
          <button key={key} role="tab" type="button" aria-selected={view === key} onClick={() => setView(key)}>{label}</button>
        ))}
      </div>
      {error && <p className="studio-message error" role="alert">{error}</p>}
      {!data && !error && <p className="orders-lede">Loading…</p>}
      {data && !data.auctions.length && (
        <div className="orders-empty">
          <p>{view === 'live' ? 'No auctions are running right now.' : view === 'upcoming' ? 'Nothing is scheduled yet.' : 'No auctions ended this week.'}</p>
          <a className="button-quiet" href="/sell/listings">Run an auction from your listings</a>
        </div>
      )}
      <ul className="auction-grid">
        {data?.auctions.map((auction) => {
          const image = auction.listing.media.find((item) => item.type === 'image');
          return (
            <li key={auction.id}>
              <a href={`/auctions/${auction.id}`} className="auction-card">
                <span className="auction-card-art">
                  <PatternArt type={auction.listing.productType} imageUrl={image?.thumbnailUrl ?? image?.url} label={auction.listing.title} />
                  {auction.status === 'live' && <span className="auction-live-tag">Live</span>}
                </span>
                <strong>{auction.listing.title}</strong>
                <span className="auction-card-meta">{auction.sellerName}</span>
                <span className="auction-card-row">
                  <span>
                    <small>{auction.currentBidMinor === null ? 'Starting bid' : `${auction.bidCount} bid${auction.bidCount === 1 ? '' : 's'}`}</small>
                    <b>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)}</b>
                  </span>
                  <span className="auction-card-clock">
                    <small>{auction.status === 'live' ? 'Ends in' : auction.status === 'scheduled' ? 'Starts in' : ''}</small>
                    {auction.status === 'live' && <Countdown endsAt={auction.endsAt} offsetMs={data.offset} />}
                    {auction.status === 'scheduled' && <Countdown endsAt={auction.startsAt} offsetMs={data.offset} />}
                    {auction.status === 'ended' && <b>{outcomeText(auction)}</b>}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
