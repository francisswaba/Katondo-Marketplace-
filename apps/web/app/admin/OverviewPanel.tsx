'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminFetch, useVisiblePolling } from './adminKit';

export type TabId = 'overview' | 'sellers' | 'orders' | 'money' | 'live' | 'support' | 'experiments' | 'people' | 'platform';
type Summary = {
  generatedAt: string;
  sellers: { waiting: number; overDay: number } | null;
  support: { open: number; overdue: number; unassigned: number } | null;
  reports: { open: number } | null;
  money: { payoutsNeedAttention: number; cardRefundsToSend: number; checksFlagged: number; checksHigh: number } | null;
  live: { auctionsLive: number; streamsLive: number } | null;
};
type Operations = {
  sellerVerification: Array<{ count: number }>; payments: Array<{ count: number }>; payouts: Array<{ count: number }>; activeDeliveryOptions: Array<{ count: number }>;
};
const sum = (rows: Array<{ count: number }>) => rows.reduce((total, row) => total + Number(row.count), 0);

/** What needs a person right now. Counts refresh every 30 seconds, and only while this tab is showing. */
export default function OverviewPanel({ token, canSeeOperations, onGo }: { token: string; canSeeOperations: boolean; onGo: (tab: TabId) => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [operations, setOperations] = useState<Operations | null>(null);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try { setSummary(await adminFetch<Summary>(token, '/api/admin/summary')); setMessage(''); } catch (error) { setMessage((error as Error).message); }
  }, [token]);
  useVisiblePolling(load, 30_000);
  useEffect(() => {
    if (!canSeeOperations) return;
    adminFetch<Operations>(token, '/api/admin/operations/overview').then(setOperations).catch(() => undefined);
  }, [token, canSeeOperations]);

  type Card = { key: string; value: number; label: string; note?: string; bad?: boolean; tab: TabId };
  const cards: Card[] = [];
  if (summary?.sellers) cards.push({ key: 'sellers', value: summary.sellers.waiting, label: 'Seller applications waiting', note: summary.sellers.overDay ? `${summary.sellers.overDay} waiting over a day` : undefined, bad: summary.sellers.overDay > 0, tab: 'sellers' });
  if (summary?.support) cards.push({ key: 'support', value: summary.support.open, label: 'Open help cases', note: summary.support.overdue ? `${summary.support.overdue} overdue` : summary.support.unassigned ? `${summary.support.unassigned} not assigned` : undefined, bad: summary.support.overdue > 0, tab: 'support' });
  if (summary?.reports) cards.push({ key: 'reports', value: summary.reports.open, label: 'Reported conversations', tab: 'support' });
  if (summary?.money) {
    cards.push({ key: 'payouts', value: summary.money.payoutsNeedAttention, label: 'Payouts needing attention', bad: summary.money.payoutsNeedAttention > 0, tab: 'money' });
    cards.push({ key: 'refunds', value: summary.money.cardRefundsToSend, label: 'Card refunds to send', bad: summary.money.cardRefundsToSend > 0, tab: 'money' });
    cards.push({ key: 'checks', value: summary.money.checksFlagged, label: 'Money checks flagged', note: summary.money.checksHigh ? `${summary.money.checksHigh} high` : undefined, bad: summary.money.checksHigh > 0, tab: 'money' });
  }
  if (summary?.live) cards.push({ key: 'live', value: summary.live.auctionsLive + summary.live.streamsLive, label: 'Live now', note: `${summary.live.auctionsLive} auctions · ${summary.live.streamsLive} streams`, tab: 'live' });

  return (
    <section className="admin-section" aria-labelledby="overview-title">
      <div className="admin-section-title"><div><p className="eyebrow">Right now</p><h2 id="overview-title">Needs attention</h2></div><span>{summary ? `Updated ${new Date(summary.generatedAt).toLocaleTimeString('en-ZM', { hour: '2-digit', minute: '2-digit' })}` : 'Loading…'}</span></div>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <div className="attention-grid">
        {cards.map((card) => (
          <button key={card.key} type="button" className={`attention-card${card.bad ? ' bad' : ''}${card.value === 0 ? ' calm' : ''}`} onClick={() => onGo(card.tab)}>
            <strong>{card.value}</strong><span>{card.label}</span>{card.note && <small>{card.note}</small>}
          </button>
        ))}
        {summary && cards.length === 0 && <div className="admin-empty">Nothing in your roles needs attention from here. Use the tabs above.</div>}
      </div>
      {operations && (
        <>
          <h3 className="admin-subhead">Marketplace records</h3>
          <div className="metric-grid">
            <article><strong>{sum(operations.sellerVerification)}</strong><span>Seller records</span></article>
            <article><strong>{sum(operations.payments)}</strong><span>Payment records</span></article>
            <article><strong>{sum(operations.payouts)}</strong><span>Payout records</span></article>
            <article><strong>{sum(operations.activeDeliveryOptions)}</strong><span>Delivery options</span></article>
          </div>
        </>
      )}
    </section>
  );
}
