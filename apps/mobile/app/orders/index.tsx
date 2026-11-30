import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import OrderList from '../../components/OrderList';
import Screen from '../../components/Screen';
import { Empty, H1, H2, Loading, Notice, P, SignInNeeded, Stat, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money, openStatuses, statusLabels, type OrderSummary } from '../../lib/orders';

export default function OrdersScreen() {
  const { placed } = useLocalSearchParams<{ placed?: string }>();
  const { signedIn, ready, api } = useAuth();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<{ orders: OrderSummary[] }>('/api/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setError(failure.message)), [api]);
  useFocusEffect(useCallback(() => { if (signedIn) void load(); }, [signedIn, load]));

  if (ready && !signedIn) return <Screen><SignInNeeded title="Your orders" text="Sign in to see your orders." /></Screen>;

  const open = orders?.filter((order) => openStatuses.includes(order.status)) ?? [];
  const past = orders?.filter((order) => !openStatuses.includes(order.status)) ?? [];
  const completed = orders?.filter((order) => order.status === 'completed') ?? [];
  const spent = completed.reduce((sum, order) => sum + order.totalMinor, 0);
  const sellers = new Set(completed.map((order) => order.sellerId)).size;

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Your orders</H1>
      {placed && (
        <Notice tone="success">
          <P style={{ fontWeight: '700' }}>{placed.includes(',') ? 'Your orders are placed.' : 'Your order is placed.'}</P>
          <P small style={{ marginTop: 4 }}>We’ve sent it to the seller{placed.includes(',') ? 's' : ''} and emailed you a copy ({placed.split(',').join(', ')}). Sellers have 3 days to confirm. Pay them directly when you collect or receive your items.</P>
        </Notice>
      )}
      {!orders && !error && <Loading />}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {completed.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
          <Stat value={money(spent, completed[0].currency)} label="spent on Katondo" />
          <Stat value={String(completed.length)} label={`completed order${completed.length === 1 ? '' : 's'}`} />
          <Stat value={String(sellers)} label={`seller${sellers === 1 ? '' : 's'} bought from`} />
        </View>
      )}
      {orders && !orders.length && <Empty title="No orders yet" text="When you buy something, it shows up here." action={{ label: 'Browse Katondo', onPress: () => go('/browse') }} />}
      {open.length > 0 && <><H2>In progress</H2><OrderList orders={open} labels={statusLabels} /></>}
      {past.length > 0 && <><H2>Purchase history</H2><OrderList orders={past} labels={statusLabels} /></>}
    </Screen>
  );
}
