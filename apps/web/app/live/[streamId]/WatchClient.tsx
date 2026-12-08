'use client';

import { useEffect, useState } from 'react';
import LiveKitPlayer from '../../../components/LiveKitPlayer';
import LivePlayer from '../../../components/LivePlayer';
import SaveButton from '../../../components/SaveButton';
import { apiUrl } from '../../../lib/catalogue';
import { money } from '../../../lib/orders';
import AuctionClient from '../../auctions/[auctionId]/AuctionClient';
import type { LiveStream } from '../LiveListClient';

export default function WatchClient({ streamId }: { streamId: string }) {
  const [stream, setStream] = useState<LiveStream | null | undefined>(undefined);
  useEffect(() => {
    const load = () => fetch(`${apiUrl}/api/live/${encodeURIComponent(streamId)}`).then((response) => response.ok ? response.json() : null)
      .then((payload: { stream: LiveStream } | null) => setStream(payload?.stream ?? null)).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [streamId]);

  if (stream === undefined) return <div className="orders-empty"><h1>Live</h1><p>Loading…</p></div>;
  if (stream === null) return <div className="orders-empty"><h1>This video isn’t available</h1><a className="button-primary" href="/live">See who’s live</a></div>;

  return (
    <div className="watch-layout">
      <div className="watch-main">
        {stream.player === 'livekit' && stream.status === 'live'
          ? <LiveKitPlayer streamId={stream.id} apiUrl={apiUrl} />
          : stream.playbackUrl
          ? <LivePlayer src={stream.playbackUrl} poster={stream.posterUrl} live={stream.status === 'live'} />
          : <div className="live-player live-waiting"><p>{stream.status === 'waiting' ? `${stream.sellerName} hasn’t started yet. This page updates by itself.` : 'This video has ended.'}</p></div>}
        <div className="watch-head">
          <div>
            <h1>{stream.title}</h1>
            <p className="orders-lede"><a href={`/shop/${stream.sellerId}`}>{stream.sellerName}</a>{stream.status === 'ended' ? ' · recorded' : ''}</p>
          </div>
          <SaveButton kind="shop" id={stream.sellerId} returnTo={`/live/${stream.id}`} />
        </div>
        {stream.listings.length > 0 && (
          <section aria-labelledby="featured-title">
            <h2 id="featured-title">In this video</h2>
            <ul className="watch-items">
              {stream.listings.map((listing) => {
                const image = listing.media.find((item) => item.type === 'image');
                return (
                  <li key={listing.id}>
                    <a href={`/listing/${listing.id}`}>
                      {image ? <img src={image.thumbnailUrl ?? image.url} alt="" /> : <span aria-hidden="true">{listing.title.slice(0, 1)}</span>}
                      <strong>{listing.title}</strong>
                      <span>{money(listing.priceMinor, listing.currency)}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      {stream.auctionId && <aside className="watch-auction" aria-label="Pinned auction"><AuctionClient auctionId={stream.auctionId} compact /></aside>}
    </div>
  );
}
