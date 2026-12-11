import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import ConfirmOrderCard from '../../components/ConfirmOrderCard';
import NoShop from '../../components/NoShop';
import OrderList from '../../components/OrderList';
import Screen from '../../components/Screen';
import { Button, H1, H2, Loading, Notice, P, Tabs, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { sellerStatusLabels, type OrderSummary } from '../../lib/orders';
import { useSellerOverview } from '../../lib/sellerOverview';

type Tab = 'todo' | 'moving' | 'history';
const moving = ['ready_for_collection', 'dispatched', 'paid'];
const done = ['completed', 'cancelled', 'refunded'];

/** Seller centre → Orders: what to confirm or get ready, what is on its way, and the history. */
export default function SellerOrdersScreen() {
  const { signedIn, api } = useAuth();
  const { overview, refresh } = useSellerOverview();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [tab, setTab] = useState<Tab>('todo');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!signedIn) return;
    api<{ orders: OrderSummary[] }>('/api/seller/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message));
  }, [signedIn, api]);
  useFocusEffect(useCallback(() => { load(); refresh(); }, [load]));

  if (overview === undefined || (overview?.shop && !orders && !error)) return <Screen><Loading label="Loading your orders" /></Screen>;
  if (!overview?.shop) return <Screen><NoShop signedInAs={overview?.signedInAs ?? null} /></Screen>;

  const list = orders ?? [];
  const getReady = list.filter((order) => order.status === 'confirmed');
  const onTheWay = list.filter((order) => moving.includes(order.status));
  const past = list.filter((order) => done.includes(order.status));
  const todoCount = overview.toConfirm.length + getReady.length;
  return (
    <Screen onRefresh={() => { load(); refresh(); }}>
      <H1>Orders</H1>
      <Tabs value={tab} onChange={setTab} options={[['todo', `To do${todoCount ? ` (${todoCount})` : ''}`], ['moving', `On the way${onTheWay.length ? ` (${onTheWay.length})` : ''}`], ['history', 'History']]} />
      {message ? <Notice tone="success">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {tab === 'todo' && <>
        {todoCount === 0 && <P muted>Nothing to do right now. New orders show here, and we email you.</P>}
        {overview.toConfirm.length > 0 && <H2 style={{ marginTop: 0 }}>Confirm these</H2>}
        {overview.toConfirm.map((order) => <ConfirmOrderCard key={order.id} order={order} onDone={(text) => { setMessage(text); load(); refresh(); }} />)}
        {getReady.length > 0 && <><H2>Get these ready</H2><P muted small>Open an order to mark it ready to collect, or sent.</P><OrderList orders={getReady} labels={sellerStatusLabels} showBuyer /></>}
        {overview.toConfirm.length > 0 && <P muted small style={{ marginTop: 12 }}>Confirming tells the buyer you have it. Orders you don’t confirm within 3 days are cancelled and the buyer is told.</P>}
      </>}
      {tab === 'moving' && (onTheWay.length ? <OrderList orders={onTheWay} labels={sellerStatusLabels} showBuyer /> : <P muted>Nothing on its way.</P>)}
      {tab === 'history' && <>
        {past.length ? <OrderList orders={past} labels={sellerStatusLabels} showBuyer /> : <P muted>No finished orders yet.</P>}
        <Button label="Sales history and delivery settings" kind="quiet" onPress={() => go('/sell/orders')} style={{ marginTop: 16 }} />
      </>}
    </Screen>
  );
}
