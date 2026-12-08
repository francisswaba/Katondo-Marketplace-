'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from '../../lib/catalogue';
import { shortDate } from '../../lib/orders';

export type LiveStream = {
  id: string; title: string; status: 'waiting' | 'live' | 'ended'; sellerId: string; sellerName: string; startedAt: string | null; endedAt: string | null;
  playbackUrl: string | null; posterUrl: string | null; isRecording: boolean; provider?: string; player?: 'hls' | 'livekit'; auctionId: string | null; listings: Array<{ id: string; title: string; priceMinor: number; currency: string; media: Array<{ type: string; url: string; thumbnailUrl?: string | null }> }>;
};

export default function LiveListClient() {
  const [streams, setStreams] = useState<LiveStream[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => fetch(`${apiUrl}/api/live`).then((response) => response.ok ? response.json() : Promise.reject())
      .then((payload: { streams: LiveStream[] }) => setStreams(payload.streams)).catch(() => setError('Live video couldn’t load. Check your connection.'));
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const live = streams?.filter((stream) => stream.status === 'live') ?? [];
  const recorded = streams?.filter((stream) => stream.status !== 'live') ?? [];
  return (
    <div>
      <div className="auctions-head">
        <h1>Live</h1>
        <p>Sellers showing their items on camera. Ask questions in messages, and bid on pinned auctions while you watch.</p>
        <p><a className="text-link" href="/auctions">See all auctions</a></p>
      </div>
      {error && <p className="studio-message error" role="alert">{error}</p>}
      {streams && !live.length && <div className="orders-empty"><p>Nobody is live right now. Follow shops you like and we’ll tell you when they go live.</p></div>}
      <ul className="auction-grid">
        {live.map((stream) => (
          <li key={stream.id}>
            <a className="auction-card" href={`/live/${stream.id}`}>
              <span className="auction-card-art live-poster">{stream.posterUrl && <img src={stream.posterUrl} alt="" />}<span className="auction-live-tag">Live</span></span>
              <strong>{stream.title}</strong>
              <span className="auction-card-meta">{stream.sellerName}{stream.auctionId ? ' · auction running' : ''}</span>
            </a>
          </li>
        ))}
      </ul>
      {recorded.length > 0 && (
        <>
          <h2>Watch again</h2>
          <ul className="auction-grid">
            {recorded.map((stream) => (
              <li key={stream.id}>
                <a className="auction-card" href={`/live/${stream.id}`}>
                  <span className="auction-card-art live-poster">{stream.posterUrl && <img src={stream.posterUrl} alt="" />}</span>
                  <strong>{stream.title}</strong>
                  <span className="auction-card-meta">{stream.sellerName}{stream.startedAt ? ` · ${shortDate(stream.startedAt)}` : ''}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
