'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { outcomeText, type Auction } from '../../lib/auctions';
import { dateTime, money } from '../../lib/orders';

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
type StaffAuction = Auction & { bids: Array<{ id: string; amountMinor: number; status: string; at: string; bidder: string; email: string | null }> };

/** Staff: watch auctions, cancel one that breaks the rules, or remove a bad bid. Bidders are told; every action is recorded. */
export default function AuctionsPanel({ token, canManage }: { token: string; canManage: boolean }) {
  const [query, setQuery] = useState('');
  const [auctions, setAuctions] = useState<StaffAuction[]>([]);
  const [message, setMessage] = useState('');

  const call = useCallback(async (path: string, body?: unknown) => {
    const response = await fetch(`${apiUrl}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { error?: string; auctions?: StaffAuction[] } | null;
    if (!response?.ok) throw new Error(payload?.error || 'That didn’t work. Try again.');
    return payload;
  }, [token]);
  const search = useCallback(async (value: string) => {
    try { setAuctions((await call(`/api/admin/auctions?q=${encodeURIComponent(value)}`))?.auctions ?? []); } catch (error) { setMessage((error as Error).message); }
  }, [call]);
  useEffect(() => { void search(''); }, [search]);

  async function cancel(auction: StaffAuction) {
    const reason = window.prompt(`Why are you cancelling the auction for “${auction.listing.title}”? Bidders and the seller see this.`);
    if (!reason) return;
    try { await call(`/api/admin/auctions/${auction.id}/cancel`, { reason }); setMessage('Auction cancelled. Bidders have been told.'); await search(query); } catch (error) { setMessage((error as Error).message); }
  }
  async function removeBid(bidId: string) {
    const reason = window.prompt('Why are you removing this bid? This is recorded.');
    if (!reason) return;
    try { await call(`/api/admin/auctions/bids/${bidId}/remove`, { reason }); setMessage('Bid removed. The next highest bid now leads.'); await search(query); } catch (error) { setMessage((error as Error).message); }
  }

  return (
    <section className="admin-section" aria-labelledby="auctions-title">
      <div className="admin-section-title"><div><p className="eyebrow">Marketplace</p><h2 id="auctions-title">Auctions</h2></div><span>Live first, then latest 50</span></div>
      <form className="admin-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(query); }}>
        <label className="visually-hidden" htmlFor="auction-search">Find an auction</label>
        <input id="auction-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Item or shop name" />
        <button type="submit">Find</button>
      </form>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <ul className="staff-access-list">
        {auctions.map((auction) => (
          <li key={auction.id}>
            <div>
              <strong>{auction.listing.title}</strong>
              <p>{auction.sellerName} · {auction.status === 'live' ? `Live, ends ${dateTime(auction.endsAt)}` : auction.status === 'scheduled' ? `Starts ${dateTime(auction.startsAt)}` : outcomeText(auction)}</p>
              <small>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)} · {auction.bidCount} bids{auction.reserveMinor ? ` · reserve ${money(auction.reserveMinor, auction.currency)}` : ''}{auction.extensions ? ` · extended ${auction.extensions}×` : ''}</small>
              {auction.bids.length > 0 && (
                <ul className="staff-bids">
                  {auction.bids.map((bid) => (
                    <li key={bid.id} className={bid.status === 'removed' ? 'is-removed' : undefined}>
                      {money(bid.amountMinor, auction.currency)} · {bid.bidder}{bid.email ? ` (${bid.email})` : ''} · {dateTime(bid.at)}{bid.status === 'removed' ? ' · removed' : ''}
                      {canManage && auction.status === 'live' && bid.status === 'active' && <button type="button" className="text-button" onClick={() => void removeBid(bid.id)}>Remove bid</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canManage && (auction.status === 'live' || auction.status === 'scheduled') && <div className="staff-actions"><button type="button" className="danger-button" onClick={() => void cancel(auction)}>Cancel auction</button></div>}
          </li>
        ))}
        {!auctions.length && !message && <li className="admin-empty">No auctions yet.</li>}
      </ul>
    </section>
  );
}
