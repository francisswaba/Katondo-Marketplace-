'use client';

import { useEffect, useState } from 'react';
import { money, openStatuses, shortDate, statusLabels, type OrderSummary } from '../../lib/orders';
import { useSignedInUser } from '../../lib/useSignedInUser';

export function OrderList({ orders, labels, showBuyer }: { orders: OrderSummary[]; labels: Record<string, string>; showBuyer?: boolean }) {
  return (
    <ul className="order-list">
      {orders.map((order) => (
        <li key={order.id}>
          <a href={`/orders/${order.id}`}>
            <span className={`order-status status-${order.status}`}>{labels[order.status] ?? order.status}</span>
            <strong>{order.title}</strong>
            <span>{order.reference} · {showBuyer ? order.buyerName : order.sellerName} · {shortDate(order.createdAt)}</span>
            <span className="order-total">{money(order.totalMinor, order.currency)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function OrdersClient({ placed }: { placed: string | null }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    api<{ orders: OrderSummary[] }>('/api/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message));
  }, [user, api]);

  if (checked && !user) return <div className="orders-empty"><h1>Your orders</h1><p>Sign in to see your orders.</p><button className="button-primary" type="button" onClick={() => signIn('/orders')}>Sign in</button></div>;
  if (!orders) return <div className="orders-empty"><h1>Your orders</h1><p>{error || 'Loading…'}</p></div>;

  const open = orders.filter((order) => openStatuses.includes(order.status));
  const past = orders.filter((order) => !openStatuses.includes(order.status));
  return (
    <div className="orders-wrap">
      <h1>Your orders</h1>
      {placed && (
        <div className="order-placed" role="status">
          <strong>{placed.includes(',') ? 'Your orders are placed.' : 'Your order is placed.'}</strong>
          <p>We’ve sent it to the seller{placed.includes(',') ? 's' : ''} and emailed you a copy ({placed.split(',').join(', ')}). Sellers have 3 days to confirm. Pay them directly when you collect or receive your items.</p>
        </div>
      )}
      {!orders.length && <div className="orders-empty"><p>You haven’t ordered anything yet.</p><a className="button-primary" href="/browse">Browse Katondo</a></div>}
      {open.length > 0 && <><h2>In progress</h2><OrderList orders={open} labels={statusLabels} /></>}
      {past.length > 0 && <><h2>Past orders</h2><OrderList orders={past} labels={statusLabels} /></>}
    </div>
  );
}
