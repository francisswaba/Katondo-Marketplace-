import type { Listing } from '@katondo/contracts';

export type Auction = {
  id: string; status: 'scheduled' | 'live' | 'ended' | 'cancelled'; currency: string;
  startingBidMinor: number; currentBidMinor: number | null; bidIncrementMinor: number; minNextBidMinor: number;
  hasReserve: boolean; reserveMet: boolean; bidCount: number; startsAt: string; endsAt: string; endedAt: string | null;
  extensions: number; outcome: 'sold' | 'reserve_not_met' | 'no_bids' | null; sellerId: string; sellerName: string;
  liveStreamId: string | null; listing: Listing; reserveMinor?: number | null; orderId?: string | null; cancelReason?: string | null;
};
export type AuctionDetail = {
  serverTime: string;
  paysThroughKatondo?: boolean;
  auction: Auction;
  bids: Array<{ id: string; label: string; mine: boolean; amountMinor: number; at: string }>;
  viewer: { isSeller: boolean; leading: boolean; myTopBidMinor: number | null; needsPhone: boolean; won: boolean; orderId: string | null } | null;
};

export const auctionLengths: Array<[number, string]> = [[1, '1 hour'], [3, '3 hours'], [6, '6 hours'], [12, '12 hours'], [24, '1 day'], [48, '2 days'], [72, '3 days'], [120, '5 days'], [168, '7 days']];

/** "2h 14m", "4m 09s", "Ended". */
export function timeLeft(ms: number) {
  if (ms <= 0) return 'Ending…';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}

export function outcomeText(auction: Auction) {
  if (auction.status === 'cancelled') return 'Cancelled';
  if (auction.outcome === 'sold') return 'Sold';
  if (auction.outcome === 'reserve_not_met') return 'Ended: reserve not met';
  if (auction.outcome === 'no_bids') return 'Ended: no bids';
  return 'Ended';
}
