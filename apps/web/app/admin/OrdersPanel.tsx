'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { money, shortDate, statusLabels, type OrderSummary } from '../../lib/orders';

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

/** Staff: find an order by reference, buyer email or shop name, to help with a complaint. */
export default function OrdersPanel({ token }: { token: string }) {
  const [query, setQuery] = useState('');
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [message, setMessage] = useState('');

  async function search(value: string) {
    setMessage('');
    const response = await fetch(`${apiUrl}/api/admin/orders?q=${encodeURIComponent(value)}`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { orders?: OrderSummary[]; error?: string } | null;
    if (!response?.ok) return setMessage(payload?.error || 'Orders are temporarily unavailable.');
    setOrders(payload?.orders ?? []);
  }
  useEffect(() => { void search(''); }, [token]);

  return (
    <section className="admin-section" aria-labelledby="orders-title">
      <div className="admin-section-title"><div><p className="eyebrow">Marketplace</p><h2 id="orders-title">Orders</h2></div><span>Latest 50</span></div>
      <form className="admin-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(query); }}>
        <label className="visually-hidden" htmlFor="order-search">Find an order</label>
        <input id="order-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="KO-2026-00001, buyer email or shop name" />
        <button type="submit">Find</button>
      </form>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <ul className="staff-access-list">
        {orders.map((order) => (
          <li key={order.id}>
            <div>
              <strong>{order.reference}: {order.title}</strong>
              <p>{order.sellerName} → {order.buyerName ?? 'buyer'}{order.buyerEmail ? ` (${order.buyerEmail})` : ''}</p>
              <small>{statusLabels[order.status] ?? order.status} · {money(order.totalMinor, order.currency)} · {shortDate(order.createdAt)}</small>
            </div>
          </li>
        ))}
        {!orders.length && !message && <li className="admin-empty">No orders found.</li>}
      </ul>
    </section>
  );
}
