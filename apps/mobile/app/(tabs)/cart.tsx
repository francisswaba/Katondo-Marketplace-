import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Stepper } from '../../components/AddToCart';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, Empty, H1, H2, Loading, Notice, P, Row, SignInNeeded, Thumb, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money, type Cart } from '../../lib/orders';
import { forgetSaved } from '../../lib/saved';

export default function CartScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<Cart>('/api/cart').then(setCart).catch((failure: Error) => setError(failure.message)), [api]);
  useFocusEffect(useCallback(() => { if (signedIn) void load(); }, [signedIn, load]));

  async function setQuantity(listingId: string, quantity: number) {
    setBusy(listingId); setError('');
    try { setCart(await api<Cart>(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity } })); refreshCounts(); }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(''); }
  }
  async function saveForLater(listingId: string) {
    setBusy(listingId); setError('');
    try { await api(`/api/cart/items/${listingId}/save-for-later`, { method: 'POST' }); await load(); refreshCounts(); forgetSaved(); }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(''); }
  }

  if (ready && !signedIn) return <Screen tab><SignInNeeded title="Your cart" text="Sign in to add items to your cart and check out." /></Screen>;

  const items = cart?.sellers.flatMap((seller) => seller.items) ?? [];
  const blocked = items.some((item) => item.problem);
  const total = items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);

  return (
    <Screen tab refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Your cart</H1>
      {!cart && !error && <Loading />}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {cart && !items.length && <Empty title="Your cart is empty" text="Find something you like and add it here." action={{ label: 'Browse Katondo', onPress: () => go('/browse') }} />}
      {cart && items.length > 0 && (
        <>
          <P muted>Items from different sellers become separate orders. You’ll choose collection or delivery for each at checkout.</P>
          {cart.sellers.map((seller) => (
            <View key={seller.sellerId}>
              <H2><Text onPress={() => go(`/shop/${seller.sellerId}`)}>{seller.sellerName}</Text></H2>
              <P muted small>{seller.delivery ? `Collect, or delivery to ${seller.delivery.area} for ${money(seller.delivery.feeMinor, cart.currency)}` : 'Collection only'}</P>
              {seller.items.map((item) => (
                <Card key={item.listingId} style={item.problem ? { borderColor: theme.danger } : undefined}>
                  <Row style={{ alignItems: 'flex-start' }}>
                    <Thumb uri={item.imageUrl} letter={item.title} theme={theme} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700' }} onPress={() => go(`/listing/${item.listingId}`)}>{item.title}</Text>
                      <P muted small>{money(item.priceMinor, item.currency)} each</P>
                      {item.problem && <Text style={{ color: theme.danger, fontSize: 13, fontWeight: '700' }}>{item.problem}</Text>}
                    </View>
                    <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '800' }}>{money(item.priceMinor * item.quantity, item.currency)}</Text>
                  </Row>
                  <Row style={{ marginTop: 10, justifyContent: 'space-between' }}>
                    <Row>
                      <Stepper sign="−" label={`One fewer ${item.title}`} disabled={busy === item.listingId || item.quantity <= 1} onPress={() => void setQuantity(item.listingId, item.quantity - 1)} />
                      <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700', minWidth: 22, textAlign: 'center' }}>{item.quantity}</Text>
                      <Stepper sign="+" label={`One more ${item.title}`} disabled={busy === item.listingId || item.quantity >= Math.min(item.available, 99)} onPress={() => void setQuantity(item.listingId, item.quantity + 1)} />
                    </Row>
                    <Row style={{ gap: 14 }}>
                      <Button label="Save for later" kind="text" disabled={busy === item.listingId} onPress={() => void saveForLater(item.listingId)} />
                      <Button label="Remove" kind="dangerText" disabled={busy === item.listingId} onPress={() => void setQuantity(item.listingId, 0)} />
                    </Row>
                  </Row>
                </Card>
              ))}
            </View>
          ))}
          <Card style={{ marginTop: 24 }}>
            <Row style={{ justifyContent: 'space-between' }}><P>Items</P><Text style={{ color: theme.ink, fontSize: 17, fontWeight: '800' }}>{money(total, cart.currency)}</Text></Row>
            <P muted small style={{ marginTop: 6 }}>Delivery is chosen at checkout. You pay each seller directly when you collect or receive your items.</P>
            {blocked && <Notice tone="error">Remove or change the items marked above to continue.</Notice>}
            <Button label="Go to checkout" disabled={blocked} onPress={() => go('/checkout')} style={{ marginTop: 14 }} />
          </Card>
        </>
      )}
    </Screen>
  );
}
