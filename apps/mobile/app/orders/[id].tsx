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
  listingId: string | null; deliveryAddress: string | null; contactPhone: string | null; note: string | null;
  cancelReason: string | null; cancelledBy: string | null;
  items: Array<{ listingId: string | null; title: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number }>;
  events: Array<{ status: string; actor: string; note: string | null; at: string }>;
};
type Payload = { role: 'buyer' | 'seller'; actions: string[]; order: Detail };

const actionText: Record<string, { label: string; done: string }> = {
  confirm: { label: 'Confirm order', done: 'Confirmed. The buyer has been told.' },
  ready: { label: 'Mark ready to collect', done: 'Marked ready. The buyer has been told to arrange collection.' },
  dispatch: { label: 'Mark as sent', done: 'Marked as sent. The buyer has been told.' },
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

  const load = useCallback(() => api<Payload>(`/api/orders/${id}`).then(setData).catch((failure: Error) => setError(failure.message)), [api, id]);
  useEffect(() => { if (signedIn) void load(); void fetchJson<FeatureFlags>('/api/features').then(setFeatures); }, [signedIn, load]);

  if (ready && !signedIn) return <Screen><SignInNeeded title="Order" text="Sign in to see this order." /></Screen>;
  if (!data) return <Screen>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  const { order, role, actions } = data;
  const labels = role === 'seller' ? sellerStatusLabels : statusLabels;
  const steps = ['pending', 'confirmed', order.fulfilment === 'seller_delivery' ? 'dispatched' : 'ready_for_collection', 'completed'];
  const reached = order.status === 'cancelled' ? -1 : steps.indexOf(order.status);
  const completeLabel = role === 'buyer' ? 'I’ve received it' : order.fulfilment === 'seller_delivery' ? 'Mark as delivered' : 'Mark as collected';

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
                <Text style={{ color: index <= reached ? theme.ink : theme.muted, fontSize: 15, fontWeight: index === reached ? '800' : '500', paddingBottom: 14 }}>{labels[step]}</Text>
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
      {actions.includes('pay') && order.checkoutId && <Button label={`Pay ${money(order.totalMinor, order.currency)}`} onPress={() => go(`/pay/${order.checkoutId}`)} style={{ marginTop: 12 }} />}
      {flash ? <Notice tone="success">{flash}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {actions.filter((action) => action !== 'cancel' && action !== 'pay').map((action) => (
        <Button key={action} label={action === 'complete' ? completeLabel : actionText[action].label} busy={busy} onPress={() => void act(action)} style={{ marginTop: 12 }} />
      ))}
      {actions.includes('cancel') && !cancelling && <Button label="Cancel order" kind="quiet" disabled={busy} onPress={() => void act('cancel')} style={{ marginTop: 10 }} />}
      {cancelling && (
        <Card>
          <Field label={`Why are you cancelling? ${role === 'buyer' ? 'The seller' : 'The buyer'} will see this.`} multiline maxLength={500} value={reason} onChangeText={setReason} style={{ marginTop: 0 }} />
          <Button label="Cancel this order" kind="danger" busy={busy} disabled={reason.trim().length < 3} onPress={() => void act('cancel')} style={{ marginTop: 12 }} />
          <Button label="Keep the order" kind="text" onPress={() => setCancelling(false)} style={{ alignSelf: 'center' }} />
        </Card>
      )}

      <H2>Items</H2>
      {order.items.map((item, index) => (
        <Row key={index} style={{ justifyContent: 'space-between', marginBottom: 6 }}>
          <Text style={{ color: theme.ink, fontSize: 15, flex: 1 }} onPress={item.listingId ? () => go(`/listing/${item.listingId}`) : undefined}>{item.quantity} × {item.title}</Text>
          <P>{money(item.lineTotalMinor, order.currency)}</P>
        </Row>
      ))}
      <Card>
        <Row style={{ justifyContent: 'space-between' }}><P muted>Items</P><P>{money(order.itemsTotalMinor, order.currency)}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 4 }}><P muted>{fulfilmentLabel(order.fulfilment)}</P><P>{order.deliveryFeeMinor ? money(order.deliveryFeeMinor, order.currency) : 'Free'}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}><Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>Total</Text><Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{money(order.totalMinor, order.currency)}</Text></Row>
      </Card>
      {order.paymentMethod !== 'katondo' && <P muted small style={{ marginTop: 8 }}>{role === 'buyer' ? `Pay ${order.sellerName} directly when you ${order.fulfilment === 'seller_delivery' ? 'receive' : 'collect'} it, after checking it.` : `The buyer pays you directly on ${order.fulfilment === 'seller_delivery' ? 'delivery' : 'collection'}.`}</P>}

      <H2>{order.fulfilment === 'seller_delivery' ? 'Delivery' : 'Collection'}</H2>
      {order.deliveryAddress ? <P>{order.deliveryAddress}</P> : null}
      {role === 'seller' && order.contactPhone && <Text style={{ color: theme.brand, fontSize: 15, fontWeight: '600', marginTop: 6 }} onPress={() => Linking.openURL(`tel:${order.contactPhone}`)}>Call the buyer: {order.contactPhone}</Text>}
      {order.note ? <P style={{ marginTop: 6 }}><Text style={{ fontWeight: '700' }}>Note from the buyer: </Text>{order.note}</P> : null}
      {features?.messaging && order.listingId && role === 'buyer' && <Button label={`Message ${order.sellerName}`} kind="quiet" onPress={() => go(`/messages/new?listing=${order.listingId}`)} style={{ marginTop: 12 }} />}
      {features?.messaging && role === 'seller' && <Button label="Open your messages" kind="quiet" onPress={() => go('/messages')} style={{ marginTop: 12 }} />}

      <H2>History</H2>
      {order.events.map((event, index) => (
        <View key={index} style={{ marginBottom: 10 }}>
          <Row style={{ justifyContent: 'space-between' }}><P style={{ fontWeight: '600' }}>{labels[event.status] ?? event.status}</P><P muted small>{dateTime(event.at)}</P></Row>
          {event.note ? <P muted small>{event.note}</P> : null}
        </View>
      ))}
      {order.status === 'completed' && features?.reviews && <Button label="Leave a review" onPress={() => go(`/orders/review/${order.id}`)} style={{ marginTop: 12 }} />}
      {features?.support && <Button label="Get help with this order" kind="text" onPress={() => go(`/help/new?category=order_problem&subject=${order.id}&label=${encodeURIComponent(`${order.reference}: ${order.title}`)}`)} style={{ marginTop: 6 }} />}
    </Screen>
  );
}
