'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from '../lib/catalogue';
import type { Auction } from '../lib/auctions';
import { money } from '../lib/orders';
import Countdown from './Countdown';

/** On a listing page: if the item is up for auction, show it instead of the cart buttons. */
export default function AuctionPanel({ listingId, children }: { listingId: string; children: React.ReactNode }) {
  const [auction, setAuction] = useState<Auction | null | undefined>(undefined);
  useEffect(() => {
    fetch(`${apiUrl}/api/listings/${listingId}/auction`).then((response) => response.ok ? response.json() : { auction: null })
      .then((payload: { auction: Auction | null }) => setAuction(payload.auction)).catch(() => setAuction(null));
  }, [listingId]);
  const open = auction && (auction.status === 'live' || auction.status === 'scheduled');
  if (!open) return <>{children}</>;
  return (
    <div className="auction-panel">
      <span className="auction-live-tag">{auction.status === 'live' ? 'Live auction' : 'Auction soon'}</span>
      <p><strong>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)}</strong> {auction.currentBidMinor === null ? 'starting bid' : `after ${auction.bidCount} bid${auction.bidCount === 1 ? '' : 's'}`}</p>
      <p className="summary-small">{auction.status === 'live' ? <>Ends in <Countdown endsAt={auction.endsAt} /></> : <>Starts in <Countdown endsAt={auction.startsAt} /></>}</p>
      <a className="button-primary" href={`/auctions/${auction.id}`}>{auction.status === 'live' ? 'Bid now' : 'See the auction'}</a>
    </div>
  );
}
