'use client';

import { useCallback, useEffect, useState } from 'react';
import { money } from '../../lib/orders';

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
type Summary = {
  days: number; lastRolledUp: string | null; collecting: boolean;
  daily: Array<{ day: string; listingViews: number; searches: number; zeroResults: number; cartAdds: number; checkoutsStarted: number }>;
  topListings: Array<{ listingId: string; title: string; views: number; saves: number; cartAdds: number }>;
  searchTerms: Array<{ term: string; searches: number; zeroResults: number }>;
  ordersByPlace: Array<{ province: string; district: string; orders: number; valueMinor: number; currency: string }>;
};

const columns = (count: number) => ({ gridTemplateColumns: `1.6fr repeat(${count - 1}, 1fr)` });

/** What people are doing on Katondo, from the nightly counts. Nobody can be picked out of these numbers. */
export default function AnalyticsPanel({ token }: { token: string }) {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<Summary | null>(null);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${apiUrl}/api/admin/analytics/summary?days=${days}`, { headers: { Authorization: `Bearer ${token}` } });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'The summaries didn’t load. Try again.');
      setData(payload as Summary); setMessage('');
    } catch (error) { setMessage((error as Error).message); }
  }, [token, days]);
  useEffect(() => { void load(); }, [load]);

  if (!data) return <section className="admin-section"><div className="admin-section-title"><div><h2>Daily summaries</h2></div></div>{message ? <div className="admin-flash">{message}</div> : <div className="admin-empty">Loading…</div>}</section>;
  const hasBehaviour = data.daily.some((row) => row.listingViews + row.searches + row.cartAdds + row.checkoutsStarted > 0);
  const maxViews = Math.max(1, ...data.topListings.map((item) => item.views));

  return (
    <section className="admin-section">
      <div className="admin-section-title">
        <div><p className="eyebrow">Insight</p><h2>Daily summaries</h2></div>
        <select aria-label="Period" value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {[7, 14, 28, 90].map((value) => <option key={value} value={value}>Last {value} days</option>)}
        </select>
      </div>
      <p className="section-copy">
        Counts built each night from activity and orders. They hold no names, accounts or devices, so they are kept after the raw activity is deleted at 30 days.
        {data.lastRolledUp ? ` Latest day summarised: ${data.lastRolledUp} (Zambia time).` : ' Nothing has been summarised yet.'}
      </p>
      {!data.collecting && !hasBehaviour && <div className="admin-flash">Buyer activity collection is off, so views, searches and carts are empty. Order counts below still fill in. Turn collection on under Activity collection.</div>}
      {message && <div className="admin-flash">{message}</div>}

      <h3>Day by day</h3>
      <div className="event-table">
        <article style={columns(6)}><strong>Day</strong><strong>Views</strong><strong>Searches</strong><strong>No results</strong><strong>Added to cart</strong><strong>Checkouts</strong></article>
        {[...data.daily].reverse().map((row) => <article key={row.day} style={columns(6)}><time>{row.day}</time><span>{row.listingViews}</span><span>{row.searches}</span><span>{row.zeroResults}</span><span>{row.cartAdds}</span><span>{row.checkoutsStarted}</span></article>)}
        {data.daily.length === 0 && <div className="admin-empty">No days summarised in this period.</div>}
      </div>

      <h3>Most viewed listings</h3>
      <div className="event-table">
        {data.topListings.map((item) => (
          <article key={item.listingId} style={columns(4)}>
            <div><strong>{item.title}</strong><div role="img" aria-label={`${item.views} views`} style={{ height: 6, marginTop: 6, borderRadius: 999, background: 'var(--malachite)', width: `${Math.max(4, (item.views / maxViews) * 100)}%` }} /></div>
            <span>{item.views} views</span><span>{item.saves} saved</span><span>{item.cartAdds} to cart</span>
          </article>
        ))}
        {data.topListings.length === 0 && <div className="admin-empty">No listing views in this period.</div>}
      </div>

      <h3>What people search for</h3>
      <p className="section-copy">Only words searched by at least three different people in a day. The ones with no results are what Katondo could stock.</p>
      <div className="event-table">
        {data.searchTerms.map((item) => <article key={item.term} style={columns(3)}><strong>{item.term}</strong><span>{item.searches} searches</span><span>{item.zeroResults > 0 ? `${item.zeroResults} found nothing` : 'found results'}</span></article>)}
        {data.searchTerms.length === 0 && <div className="admin-empty">No search words yet.</div>}
      </div>

      <h3>Orders by place</h3>
      <div className="event-table">
        {data.ordersByPlace.map((item) => <article key={`${item.province}-${item.district}`} style={columns(3)}><strong>{item.district === 'Unknown' ? 'Collection or no district' : `${item.district}, ${item.province}`}</strong><span>{item.orders} orders</span><span>{money(item.valueMinor, item.currency || 'ZMW')}</span></article>)}
        {data.ordersByPlace.length === 0 && <div className="admin-empty">No orders in this period.</div>}
      </div>
    </section>
  );
}
