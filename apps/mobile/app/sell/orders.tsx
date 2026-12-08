import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { FeatureFlags } from '@katondo/contracts';
import LocationField, { type Pin } from '../../components/LocationField';
import OrderList from '../../components/OrderList';
import PayoutSettings from '../../components/PayoutSettings';
import { fetchJson } from '../../components/kit';
import Screen from '../../components/Screen';
import { Button, Card, Empty, Field, H1, H2, Loading, Notice, P, Row, SignInNeeded, Stat, Toggle, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { minorFromText, money, openStatuses, sellerStatusLabels, type OrderSummary } from '../../lib/orders';

type Delivery = { offers: boolean; area: string; feeMinor: number; minDays: number; maxDays: number };
type Pickup = { address: string; phone: string; pin: Pin | null; landmark: string };
type Summary = { currency: string; completed: number; completedMinor: number; monthCompleted: number; monthMinor: number; open: number; cancelled: number };

export default function SalesScreen() {
  const { signedIn, ready, api, apiText } = useAuth();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [fee, setFee] = useState('');
  const [pickup, setPickup] = useState<Pickup | null>(null);
  const [pickupMessage, setPickupMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [payments, setPayments] = useState(false);

  const load = useCallback(async () => {
    await Promise.all([
      api<{ orders: OrderSummary[] }>('/api/seller/orders').then((payload) => setOrders(payload.orders)).catch((failure: Error) => setMessage({ tone: 'error', text: failure.message })),
      api<{ summary: Summary | null }>('/api/seller/sales-summary').then((payload) => setSummary(payload.summary)).catch(() => setSummary(null)),
      api<{ pickup: Pickup }>('/api/seller/pickup').then((payload) => setPickup(payload.pickup)).catch(() => setPickup(null)),
      api<{ delivery: Delivery }>('/api/seller/delivery').then((payload) => { setDelivery(payload.delivery); setFee(payload.delivery.feeMinor ? String(payload.delivery.feeMinor / 100) : ''); }).catch(() => setDelivery(null)),
    ]);
  }, [api]);
  useFocusEffect(useCallback(() => { if (signedIn) { void load(); void fetchJson<FeatureFlags>('/api/features').then((flags) => setPayments(Boolean(flags?.payments))); } }, [signedIn, load]));

  async function savePickup() {
    if (!pickup) return;
    setPickupMessage(null);
    try { await api('/api/seller/pickup', { method: 'PUT', body: pickup }); setPickupMessage({ tone: 'success', text: 'Saved. Drivers and buyers collecting from you will see this place.' }); }
    catch (failure) { setPickupMessage({ tone: 'error', text: (failure as Error).message }); }
  }

  async function shareHistory() {
    setDownloading(true); setMessage(null);
    try {
      const csv = await apiText('/api/seller/orders/export');
      const file = new File(Paths.cache, `katondo-sales-${new Date().toISOString().slice(0, 10)}.csv`);
      if (file.exists) file.delete();
      file.create();
      file.write(csv);
      await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Your Katondo sales history', UTI: 'public.comma-separated-values-text' });
    } catch { setMessage({ tone: 'error', text: 'Your sales history couldn’t be downloaded. Try again.' }); } finally { setDownloading(false); }
  }

  async function saveDelivery() {
    if (!delivery) return;
    setMessage(null);
    try {
      await api('/api/seller/delivery', { method: 'PUT', body: { ...delivery, feeMinor: minorFromText(fee) } });
      setMessage({ tone: 'success', text: delivery.offers ? 'Saved. Buyers can now choose delivery from you.' : 'Saved. Buyers will collect from you.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Sales" text="Sign in to see your shop’s orders." /></Screen>;
  if (!orders) return <Screen><H1>Sales</H1>{message ? <Notice tone={message.tone}>{message.text}</Notice> : <Loading />}</Screen>;

  const open = orders.filter((order) => openStatuses.includes(order.status));
  const past = orders.filter((order) => !openStatuses.includes(order.status));
  const waiting = orders.filter((order) => order.status === 'pending').length;

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <Row style={{ justifyContent: 'space-between' }}><H1>Sales</H1><Button label="Your listings" kind="text" onPress={() => go('/sell/listings')} /></Row>
      {summary && summary.completed + summary.open > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          <Stat value={money(summary.monthMinor, summary.currency)} label={`sold this month (${summary.monthCompleted})`} />
          <Stat value={money(summary.completedMinor, summary.currency)} label={`sold in total (${summary.completed})`} />
          <Stat value={String(summary.open)} label="in progress" />
        </View>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {waiting > 0 && <Notice>{`${waiting} new order${waiting === 1 ? '' : 's'} waiting for you to confirm. Unconfirmed orders are cancelled after 3 days.`}</Notice>}
      {!orders.length && <Empty title="No orders yet" text="When someone orders from your shop, it shows up here." />}
      {open.length > 0 && <><H2>To handle</H2><OrderList orders={open} labels={sellerStatusLabels} showBuyer /></>}
      {past.length > 0 && (
        <>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}><H2>Sales history</H2><Button label="Download (CSV)" kind="text" disabled={downloading} onPress={() => void shareHistory()} /></Row>
          <OrderList orders={past} labels={sellerStatusLabels} showBuyer />
        </>
      )}
      {payments && <PayoutSettings api={api} />}
      {delivery && (
        <Card style={{ marginTop: 32 }}>
          <H2 style={{ marginTop: 0 }}>Delivery</H2>
          <P muted small>Buyers can always collect from you. If you also deliver, say where and what you charge; the fee is added to their order.</P>
          <Toggle label="I deliver" value={delivery.offers} onChange={(offers) => setDelivery({ ...delivery, offers })} />
          {delivery.offers && (
            <>
              <Field label="Where you deliver" placeholder="For example: Lusaka, within 15 km of town" maxLength={200} value={delivery.area} onChangeText={(area) => setDelivery({ ...delivery, area })} />
              <Field label="Delivery fee (ZMW)" keyboardType="decimal-pad" value={fee} onChangeText={setFee} placeholder="0.00" />
              <Row>
                <Field label="Days, from" keyboardType="number-pad" value={String(delivery.minDays)} onChangeText={(value) => setDelivery({ ...delivery, minDays: Number(value.replace(/\D/g, '') || 0) })} style={{ flex: 1 }} />
                <Field label="to" keyboardType="number-pad" value={String(delivery.maxDays)} onChangeText={(value) => setDelivery({ ...delivery, maxDays: Number(value.replace(/\D/g, '') || 0) })} style={{ flex: 1 }} />
              </Row>
            </>
          )}
          <Button label="Save delivery settings" kind="quiet" onPress={() => void saveDelivery()} style={{ marginTop: 16 }} />
        </Card>
      )}
      {pickup && (
        <Card style={{ marginTop: 16 }}>
          <H2 style={{ marginTop: 0 }}>Where goods are collected from</H2>
          <P muted small>Drivers and buyers use this to find you. Add a pin if you can; typing a landmark works too.</P>
          <Field label="Address or area" maxLength={500} value={pickup.address} onChangeText={(address) => setPickup({ ...pickup, address })} placeholder="Shop 4, Manda Hill Mall" />
          <Field label="Phone for the driver" keyboardType="phone-pad" maxLength={30} value={pickup.phone} onChangeText={(phone) => setPickup({ ...pickup, phone })} placeholder="097 123 4567" />
          <LocationField pin={pickup.pin} landmark={pickup.landmark} onChange={(pin, landmark) => setPickup((current) => (current ? { ...current, pin, landmark } : current))} sharedWith="buyers who collect from you and drivers who collect for you" />
          {pickupMessage && <Notice tone={pickupMessage.tone}>{pickupMessage.text}</Notice>}
          <Button label="Save pickup place" kind="quiet" onPress={() => void savePickup()} style={{ marginTop: 16 }} />
        </Card>
      )}
    </Screen>
  );
}
