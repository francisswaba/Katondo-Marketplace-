import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '../lib/auth';
import { useTheme } from './kit';
import { Button, Notice, go } from './ui';

/** Quantity, "Buy now" and "Add to cart" on a listing. Signing in comes first. */
export default function AddToCart({ listingId, available }: { listingId: string; available: number }) {
  const { theme } = useTheme();
  const { signedIn, signIn, api, refreshCounts } = useAuth();
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  if (available < 1) return <Button label="Sold out" disabled onPress={() => undefined} style={{ marginTop: 20 }} />;

  async function add(checkout: boolean) {
    if (!signedIn) { await signIn(); return; }
    setBusy(true); setMessage(null);
    try {
      await api(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity } });
      refreshCounts();
      if (checkout) { go('/checkout'); return; }
      setMessage({ tone: 'success', text: 'Added to your cart.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(false); }
  }

  const max = Math.min(available, 20);
  return (
    <View style={{ marginTop: 20 }}>
      {available > 1 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 }} accessibilityLabel={`Quantity ${quantity}`}>
          <Text style={{ color: theme.muted, fontSize: 14 }}>Quantity</Text>
          <Stepper sign="−" label="One fewer" disabled={quantity <= 1} onPress={() => setQuantity(quantity - 1)} />
          <Text style={{ color: theme.ink, fontSize: 17, fontWeight: '700', minWidth: 24, textAlign: 'center' }}>{quantity}</Text>
          <Stepper sign="+" label="One more" disabled={quantity >= max} onPress={() => setQuantity(quantity + 1)} />
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button label="Buy now" busy={busy} onPress={() => void add(true)} style={{ flex: 1 }} />
        <Button label="Add to cart" kind="quiet" disabled={busy} onPress={() => void add(false)} style={{ flex: 1 }} />
      </View>
      {message && (
        <Notice tone={message.tone}>
          <Text style={{ color: theme.ink, fontSize: 14 }}>{message.text}{message.tone === 'success' && <Text style={{ color: theme.brand, fontWeight: '700' }} onPress={() => go('/cart')}>  View cart</Text>}</Text>
        </Notice>
      )}
    </View>
  );
}

export function Stepper({ sign, label, disabled, onPress }: { sign: string; label: string; disabled?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} hitSlop={6} disabled={disabled} onPress={onPress}
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ color: theme.ink, fontSize: 20 }}>{sign}</Text>
    </Pressable>
  );
}
