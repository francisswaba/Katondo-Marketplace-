import { useState } from 'react';
import { Text, View } from 'react-native';
import ConfirmOrderCard from '../../components/ConfirmOrderCard';
import NoShop from '../../components/NoShop';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, H1, H2, Loading, LinkRow, Notice, P, Stat, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money } from '../../lib/orders';
import { useSellerOverview } from '../../lib/sellerOverview';

/** Seller centre home: what needs doing now, then the shop at a glance. */
export default function TodayScreen() {
  const { theme } = useTheme();
  const { ready, signedIn, signIn, name } = useAuth();
  const { overview, refresh } = useSellerOverview();
  const [message, setMessage] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  if (ready && !signedIn) {
    return (
      <Screen>
        <H1>Seller centre</H1>
        <P muted>Sign in to see your shop’s orders.</P>
        <Button label="Sign in" onPress={() => void signIn()} style={{ marginTop: 16 }} />
        <Button label="Open a shop" kind="text" onPress={() => go('/sell')} style={{ marginTop: 8 }} />
      </Screen>
    );
  }
  if (overview === undefined) return <Screen><Loading label="Loading your shop" /></Screen>;
  if (!overview?.shop) return <Screen><NoShop signedInAs={overview?.signedInAs ?? null} /></Screen>;

  const { shop, toConfirm, counts } = overview;
  const first = (name ?? '').split(' ')[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <Screen refreshing={refreshing} onRefresh={() => { setRefreshing(true); refresh(); setTimeout(() => setRefreshing(false), 600); }}>
      <Text style={{ color: theme.muted, fontSize: 14 }}>You’re selling as <Text style={{ color: theme.ink, fontWeight: '700' }}>{shop.name}</Text>{shop.status === 'verified' ? ' · Approved shop' : ''}</Text>
      <H1>{greeting}{first ? `, ${first}` : ''}.</H1>
      {shop.status !== 'verified' && <Notice>We’re checking your application. You can save drafts in the meantime.</Notice>}
      {message ? <Notice tone="success">{message}</Notice> : null}

      <Card style={{ marginTop: 16 }}>
        <H2 style={{ marginTop: 0 }}>Needs you now</H2>
        <P muted small>Orders you don’t confirm within 3 days are cancelled.</P>
        {toConfirm.length === 0 && <P muted>Nothing to confirm. New orders show here, and we email you.</P>}
        {toConfirm.map((order) => <ConfirmOrderCard key={order.id} order={order} onDone={(text) => { setMessage(text); refresh(); }} />)}
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
        <Stat value={String(counts.inProgress)} label={counts.inProgress === 1 ? 'order in progress' : 'orders in progress'} />
        <Stat value={money(overview.monthMinor, overview.currency)} label="sold this month" />
        <Stat value={String(shop.onSale)} label={shop.onSale === 1 ? 'item on sale' : 'items on sale'} />
      </View>

      <H2>Your shop</H2>
      <LinkRow label="Orders" detail="Confirm, mark ready, sales history" onPress={() => go("/sales")} />
      <LinkRow label="Delivery, pickup and payouts" detail="Where buyers collect, your delivery fee" onPress={() => go('/sell/orders')} />
      <LinkRow label="Go live" detail="Show items on camera" onPress={() => go('/sell/live')} />
      <LinkRow label="See your shop as buyers do" onPress={() => go(`/shop/${shop.id}`)} />
    </Screen>
  );
}
