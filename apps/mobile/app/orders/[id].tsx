import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { FeatureFlags } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, Card, Field, H1, H2, Loading, Notice, P, Row, SignInNeeded, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { dateTime, fulfilmentLabel, money, sellerStatusLabels, statusLabels, type OrderSummary } from '../../lib/orders';

type Detail = OrderSummary & {
  listingId: string | null; deliveryAddress: string | null; deliveryPin: { lat: number; lng: number } | null; deliveryLandmark: string | null; contactPhone: string | null; note: string | null;
  cancelReason: string | null; cancelledBy: string | null; handoverFeeMinor?: number;
  items: Array<{ listingId: string | null; title: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number }>;
  events: Array<{ status: string; actor: string; note: string | null; at: string }>;
};
type Courier = { reference: string; status: string; driverName: string | null; deliveryCode: string | null };
const courierText: Record<string, string> = {
  unassigned: 'We’re finding a driver.', assigned: 'A driver has been chosen.', accepted: 'Your driver is on the way to collect it.',
  picked_up: 'Your order is out for delivery.', delivered: 'Delivered.', failed: 'We couldn’t deliver. Delivery support will contact you.', cancelled: 'This delivery was cancelled.',
};
type Payload = { role: 'buyer' | 'seller'; actions: string[]; order: Detail };

const actionText: Record<string, { label: string; done: string }> = {
  confirm: { label: 'Confirm order', done: 'Confirmed. The buyer has been told.' },
  ready: { label: 'Mark ready to collect', done: 'Marked ready. The buyer has been told to arrange collection.' },
  dispatch: { label: 'Mark as sent', done: 'Marked as sent. The buyer has been told.' },
  handover: { label: 'Let Katondo deliver', done: 'Handed to Katondo. A driver will collect it from you; keep it packed and ready. The buyer has been told.' },
  complete: { label: 'Mark as complete', done: 'Order complete.' },
  cancel: { label: 'Cancel order', done: 'Order cancelled. The other person has been told, and the stock is back on the listing.' },
};

export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [data, setData] = useState<Payload | null>(null);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [courier, setCourier] = useState<Courier | null>(null);

  const load = useCallback(() => api<Payload>(`/api/orders/${id}`).then(setData).catch((failure: Error) => setError(failure.message)), [api, id]);
  useEffect(() => { if (signedIn) void load(); void fetchJson<FeatureFlags>('/api/features').then(setFeatures); }, [signedIn, load]);
  // Katondo delivery may not apply to this order, or may be off; no delivery just means no card.
  useEffect(() => { if (signedIn) api<Courier>(`/api/orders/${id}/delivery`).then(setCourier).catch(() => setCourier(null)); }, [signedIn, api, id]);

  if (ready && !signedIn) return <Screen><SignInNeeded title="Order" text="Sign in to see this order." /></Screen>;
  if (!data) return <Screen>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  const { order, role, actions } = data;
  const labels = role === 'seller' ? sellerStatusLabels : statusLabels;
  const steps = ['pending', 'confirmed', order.fulfilment !== 'collection' ? 'dispatched' : 'ready_for_collection', 'completed'];
  const reached = order.status === 'cancelled' ? -1 : steps.indexOf(order.status);
  const completeLabel = role === 'buyer' ? 'I’ve received it' : order.fulfilment !== 'collection' ? 'Mark as delivered' : 'Mark as collected';

  async function act(action: string) {
    if (action === 'cancel' && !cancelling) { setCancelling(true); return; }
    setBusy(true); setError(''); setFlash('');
    try {
      await api(`/api/orders/${id}/${action}`, { method: 'POST', body: action === 'cancel' ? { reason } : {} });
      setFlash(actionText[action].done); setCancelling(false); setReason('');
      await load();
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  return (
    <Screen>
      <H1>{order.title}</H1>
      <P muted>{order.reference} · {role === 'seller' ? `from ${order.buyerName ?? 'a buyer'}` : `from ${order.sellerName}`} · placed {dateTime(order.createdAt)}</P>

      {order.status === 'cancelled'
        ? <Notice tone="error"><P style={{ fontWeight: '700' }}>Cancelled{order.cancelledBy === 'buyer' ? ' by the buyer' : order.cancelledBy === 'seller' ? ' by the seller' : ''}</P>{order.cancelReason ? <P small style={{ marginTop: 4 }}>{order.cancelReason}</P> : null}</Notice>
        : (
          <View style={{ marginTop: 16, gap: 0 }} accessibilityLabel={`Progress: ${labels[order.status] ?? order.status}`}>
            {steps.map((step, index) => (
              <Row key={step} style={{ alignItems: 'stretch' }}>
                <View style={{ alignItems: 'center', width: 22 }}>
                  <View style={{ width: 16, height: 16, borderRadius: 8, marginTop: 2, backgroundColor: index <= reached ? theme.brand : theme.surface, borderWidth: 2, borderColor: index <= reached ? theme.brand : theme.line }} />
                  {index < steps.length - 1 && <View style={{ flex: 1, width: 2, minHeight: 18, backgroundColor: index < reached ? theme.brand : theme.line }} />}
                </View>
                <Text style={{ color: index <= reached ? theme.ink : theme.muted, fontSize: 15, fontWeight: index === reached ? '800' : '500', paddingBottom: 16 }}>{labels[step]}</Text>
              </Row>
            ))}
          </View>
        )}

      {order.paymentMethod === 'katondo' && (
        <Notice tone={order.paymentStatus === 'paid' ? 'success' : 'info'}>
          {order.paymentStatus === 'unpaid' ? `Not paid yet${order.paymentDueAt ? `: pay by ${dateTime(order.paymentDueAt)}` : ''}.`
            : order.paymentStatus === 'paid' ? (role === 'buyer' ? 'Paid through Katondo. We hold it until you confirm you have the item.' : 'Paid through Katondo. You’re paid once the buyer confirms they have it, or 5 days after you hand it over.')
              : order.paymentStatus === 'refunded' ? `Refunded ${money(order.refundedMinor ?? order.totalMinor, order.currency)} to the buyer.` : `Partly refunded: ${money(order.refundedMinor ?? 0, order.currency)}.`}
        </Notice>
      )}
      {actions.includes('pay') && order.checkoutId && <Button label={`Pay ${money(order.totalMinor, order.currency)}`} onPress={() => go(`/pay/${order.checkoutId}`)} style={{ marginTop: 16 }} />}
      {flash ? <Notice tone="success">{flash}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {actions.filter((action) => action !== 'cancel' && action !== 'pay').map((action) => (
        <Button key={action} label={action === 'complete' ? completeLabel : action === 'handover' && order.handoverFeeMinor ? `Let Katondo deliver (${money(order.handoverFeeMinor, order.currency)} fee)` : actionText[action].label} busy={busy} onPress={() => void act(action)} style={{ marginTop: 16 }} />
      ))}
      {actions.includes('cancel') && !cancelling && <Button label="Cancel order" kind="quiet" disabled={busy} onPress={() => void act('cancel')} style={{ marginTop: 8 }} />}
      {cancelling && (
        <Card>
          <Field label={`Why are you cancelling? ${role === 'buyer' ? 'The seller' : 'The buyer'} will see this.`} multiline maxLength={500} value={reason} onChangeText={setReason} style={{ marginTop: 0 }} />
          <Button label="Cancel this order" kind="danger" busy={busy} disabled={reason.trim().length < 3} onPress={() => void act('cancel')} style={{ marginTop: 16 }} />
          <Button label="Keep the order" kind="text" onPress={() => setCancelling(false)} style={{ alignSelf: 'center' }} />
        </Card>
      )}

      <H2>Items</H2>
      {order.items.map((item, index) => (
        <Row key={index} style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <Text style={{ color: theme.ink, fontSize: 15, flex: 1 }} onPress={item.listingId ? () => go(`/listing/${item.listingId}`) : undefined}>{item.quantity} × {item.title}</Text>
          <P>{money(item.lineTotalMinor, order.currency)}</P>
        </Row>
      ))}
      <Card>
        <Row style={{ justifyContent: 'space-between' }}><P muted>Items</P><P>{money(order.itemsTotalMinor, order.currency)}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 4 }}><P muted>{fulfilmentLabel(order.fulfilment)}</P><P>{order.deliveryFeeMinor ? money(order.deliveryFeeMinor, order.currency) : 'Free'}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}><Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>Total</Text><Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{money(order.totalMinor, order.currency)}</Text></Row>
      </Card>
      {order.paymentMethod !== 'katondo' && <P muted small style={{ marginTop: 8 }}>{role === 'buyer' ? (order.fulfilment === 'platform_delivery' ? 'Pay the driver in cash when it arrives, after checking it.' : `Pay ${order.sellerName} directly when you ${order.fulfilment !== 'collection' ? 'receive' : 'collect'} it, after checking it.`) : (order.fulfilment === 'platform_delivery' ? 'A Katondo driver delivers this and collects payment from the buyer. Katondo will settle the item money with you.' : `The buyer pays you directly on ${order.fulfilment !== 'collection' ? 'delivery' : 'collection'}.`)}</P>}

      <H2>{order.fulfilment !== 'collection' ? 'Delivery' : 'Collection'}</H2>
      {order.deliveryAddress ? <P>{order.deliveryAddress}</P> : null}
      {order.deliveryLandmark ? <P style={{ marginTop: 4 }}><Text style={{ fontWeight: '700' }}>Landmark: </Text>{order.deliveryLandmark}</P> : null}
      {order.deliveryPin ? <Text style={{ color: theme.brand, fontSize: 15, fontWeight: '600', marginTop: 4 }} onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${order.deliveryPin!.lat},${order.deliveryPin!.lng}`)}>Open the delivery pin in maps</Text> : null}
      {role === 'buyer' && courier && (
        <Card style={{ marginTop: 12 }}>
          <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 15 }}>{courierText[courier.status] ?? 'Delivery in progress.'}</Text>
          {courier.driverName && courier.status !== 'cancelled' ? <P style={{ marginTop: 4 }}>Your driver: {courier.driverName}</P> : null}
          {courier.deliveryCode ? <><P style={{ marginTop: 8 }}>Give the driver this code when your order arrives:</P><Text selectable style={{ color: theme.ink, fontWeight: '800', fontSize: 28, letterSpacing: 6, marginTop: 4 }}>{courier.deliveryCode}</Text></> : null}
        </Card>
      )}
      {role === 'seller' && order.contactPhone && <Text style={{ color: theme.brand, fontSize: 15, fontWeight: '600', marginTop: 4 }} onPress={() => Linking.openURL(`tel:${order.contactPhone}`)}>Call the buyer: {order.contactPhone}</Text>}
      {order.note ? <P style={{ marginTop: 4 }}><Text style={{ fontWeight: '700' }}>Note from the buyer: </Text>{order.note}</P> : null}
      {features?.messaging && order.listingId && role === 'buyer' && <Button label={`Message ${order.sellerName}`} kind="quiet" onPress={() => go(`/messages/new?listing=${order.listingId}`)} style={{ marginTop: 16 }} />}
      {features?.messaging && role === 'seller' && <Button label="Open your messages" kind="quiet" onPress={() => go('/messages')} style={{ marginTop: 16 }} />}

      <H2>History</H2>
      {order.events.map((event, index) => (
        <View key={index} style={{ marginBottom: 8 }}>
          <Row style={{ justifyContent: 'space-between' }}><P style={{ fontWeight: '600' }}>{labels[event.status] ?? event.status}</P><P muted small>{dateTime(event.at)}</P></Row>
          {event.note ? <P muted small>{event.note}</P> : null}
        </View>
      ))}
      {order.status === 'completed' && features?.reviews && <Button label="Leave a review" onPress={() => go(`/orders/review/${order.id}`)} style={{ marginTop: 16 }} />}
      {features?.support && <Button label="Get help with this order" kind="text" onPress={() => go(`/help/new?category=order_problem&subject=${order.id}&label=${encodeURIComponent(`${order.reference}: ${order.title}`)}`)} style={{ marginTop: 4 }} />}
    </Screen>
  );
}
