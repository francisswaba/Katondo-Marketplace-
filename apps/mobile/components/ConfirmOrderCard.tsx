import { useState } from 'react';
import { Text, View } from 'react-native';
import type { SellerOverview } from '@katondo/contracts';
import { useTheme } from './kit';
import { Button, Field, Notice, go } from './ui';
import { useAuth } from '../lib/auth';
import { money } from '../lib/orders';

type Pending = SellerOverview['toConfirm'][number];
const fulfilmentWords: Record<string, string> = { collection: 'Buyer collects', seller_delivery: 'You deliver', platform_delivery: 'Katondo delivers' };

export function confirmByText(iso: string) {
  return new Date(iso).toLocaleString('en-ZM', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** One order waiting for the seller, with Confirm and "Can't sell it" right on it. Same words as the website. */
export default function ConfirmOrderCard({ order, onDone }: { order: Pending; onDone: (text: string) => void }) {
  const { theme } = useTheme();
  const { api } = useAuth();
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  async function act(action: 'confirm' | 'cancel') {
    setBusy(true); setError('');
    try {
      await api(`/api/orders/${order.id}/${action}`, { method: 'POST', body: action === 'cancel' ? { reason } : {} });
      onDone(action === 'confirm' ? `Confirmed ${order.reference}. We’ve told the buyer.` : `Cancelled ${order.reference}. We’ve told the buyer why.`);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  return (
    <View style={{ padding: 16, borderRadius: 12, backgroundColor: theme.brandPale, gap: 8, marginTop: 12 }}>
      <Text accessibilityRole="link" onPress={() => go(`/orders/${order.id}`)} style={{ color: theme.ink, fontSize: 16, fontWeight: '700' }}>
        {order.quantity > 1 ? `${order.quantity} × ` : ''}{order.title} · {money(order.totalMinor, order.currency)}
      </Text>
      <Text style={{ color: theme.muted, fontSize: 13 }}>{order.reference} · {order.buyerName ?? 'Buyer'} · {fulfilmentWords[order.fulfilment] ?? order.fulfilment} · {order.paymentMethod === 'direct' ? 'Buyer pays you directly' : 'Paid through Katondo'}</Text>
      <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>Confirm by {confirmByText(order.confirmBy)}</Text>
      {!declining ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
          <Button label="Confirm" busy={busy} onPress={() => void act('confirm')} style={{ flex: 1 }} />
          <Button label="Can’t sell it" kind="quiet" disabled={busy} onPress={() => setDeclining(true)} style={{ flex: 1 }} />
        </View>
      ) : (
        <View>
          <Field label="Why can’t you sell it? The buyer sees this." value={reason} onChangeText={setReason} multiline maxLength={500} placeholder="Sold out, damaged…" />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button label="Cancel the order" kind="danger" busy={busy} disabled={reason.trim().length < 3} onPress={() => void act('cancel')} style={{ flex: 1 }} />
            <Button label="Keep it" kind="quiet" disabled={busy} onPress={() => setDeclining(false)} style={{ flex: 1 }} />
          </View>
        </View>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </View>
  );
}
