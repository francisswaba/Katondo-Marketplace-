'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from '../../../lib/catalogue';
import { money, sellerStatusLabels, type OrderSummary } from '../../../lib/orders';
import { useSellerOverview } from '../../../lib/sellerOverview';
import { OrderList } from '../../orders/OrdersClient';
import { ConfirmOrderCard, NoShop } from '../SellerToday';

type Summary = { currency: string; completed: number; completedMinor: number; monthCompleted: number; monthMinor: number; open: number; cancelled: number };
type Tab = 'todo' | 'moving' | 'history';

const moving = ['ready_for_collection', 'dispatched', 'paid'];
const done = ['completed', 'cancelled', 'refunded'];

/** Seller centre → Orders: what to confirm or get ready, what is on its way, and the history. */
export default function SellerOrdersClient() {
  const { overview, user, checked, api, signIn } = useSellerOverview();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<Tab>('todo');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!user) return;
    api<{ orders: OrderSummary[] }>('/api/seller/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message));
    api<{ summary: Summary | null }>('/api/seller/sales-summary').then((payload) => setSummary(payload.summary)).catch(() => setSummary(null));
  }, [user, api, reload]);

  async function downloadHistory() {
    if (!user) return;
    const response = await fetch(`${apiUrl}/api/seller/orders/export`, { headers: { Authorization: `Bearer ${user.access_token}` } }).catch(() => null);
    if (!response?.ok) { setError('Your sales history couldn’t be downloaded. Try again.'); return; }
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: `katondo-sales-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click();
    URL.revokeObjectURL(url);
  }

  if (checked && !user) return <div className="orders-empty"><h1>Orders</h1><p>Sign in to see your shop’s orders.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/orders')}>Sign in</button></div>;
  if (overview === null) return <NoShop signedInAs={null} />;
  if (overview && !overview.shop) return <NoShop signedInAs={overview.signedInAs} />;
  if (!orders || !overview) return <div className="orders-empty"><h1>Orders</h1><p>{error || 'Loading…'}</p></div>;

  const pendingCards = overview.toConfirm;
  const getReady = orders.filter((order) => order.status === 'confirmed');
  const onTheWay = orders.filter((order) => moving.includes(order.status));
  const past = orders.filter((order) => done.includes(order.status));
  const todoCount = pendingCards.length + getReady.length;
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'todo', label: `To do${todoCount ? ` (${todoCount})` : ''}` },
    { id: 'moving', label: `On the way${onTheWay.length ? ` (${onTheWay.length})` : ''}` },
    { id: 'history', label: 'History' },
  ];

  return (
    <div className="orders-wrap">
      <div className="page-head-row"><h1>Orders</h1></div>
      {summary && summary.completed + summary.open > 0 && (
        <div className="history-stats" aria-label="Sales summary">
          <div><strong>{money(summary.monthMinor, summary.currency)}</strong><span>sold this month ({summary.monthCompleted} order{summary.monthCompleted === 1 ? '' : 's'})</span></div>
          <div><strong>{money(summary.completedMinor, summary.currency)}</strong><span>sold in total ({summary.completed} order{summary.completed === 1 ? '' : 's'})</span></div>
          <div><strong>{summary.open}</strong><span>in progress</span></div>
        </div>
      )}
      <div className="seller-tabs" role="tablist" aria-label="Orders">
        {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
      </div>
      {message && <p className="studio-message success" role="status">{message}</p>}
      {error && <p className="studio-message error" role="alert">{error}</p>}

      {tab === 'todo' && (
        <div role="tabpanel" className="seller-tabpanel">
          {todoCount === 0 && <p className="orders-lede">Nothing to do right now. New orders show here, and we email you.</p>}
          {pendingCards.length > 0 && <h2>Confirm these</h2>}
          {pendingCards.map((order) => <ConfirmOrderCard key={order.id} order={order} api={api} onDone={(text) => { setMessage(text); setReload((value) => value + 1); }} />)}
          {getReady.length > 0 && <><h2>Get these ready</h2><p className="orders-lede">Open an order to mark it ready to collect, or sent.</p><OrderList orders={getReady} labels={sellerStatusLabels} showBuyer /></>}
          {pendingCards.length > 0 && <p className="orders-lede">Confirming tells the buyer you have it. Orders you don’t confirm within 3 days are cancelled and the buyer is told.</p>}
        </div>
      )}
      {tab === 'moving' && (
        <div role="tabpanel" className="seller-tabpanel">
          {onTheWay.length ? <OrderList orders={onTheWay} labels={sellerStatusLabels} showBuyer /> : <p className="orders-lede">Nothing on its way.</p>}
        </div>
      )}
      {tab === 'history' && (
        <div role="tabpanel" className="seller-tabpanel">
          {past.length ? <OrderList orders={past} labels={sellerStatusLabels} showBuyer /> : <p className="orders-lede">No finished orders yet.</p>}
          {past.length > 0 && <button type="button" className="button-quiet" onClick={() => void downloadHistory()}>Download sales history (CSV)</button>}
        </div>
      )}
    </div>
  );
}
