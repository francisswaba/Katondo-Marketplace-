import { useEffect, useMemo, useState } from 'react';
import { markExposed, recordConversion, useVariant } from '../lib/experiments';

const waitSteps = ['Checking stock…', 'Reserving your items…', 'Telling the seller…', 'Almost done…'];
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import type { FeatureFlags } from '@katondo/contracts';
import Screen from '../components/Screen';
import DistrictPicker from '../components/DistrictPicker';
import LocationField, { type Pin } from '../components/LocationField';
import { fetchJson, useTheme } from '../components/kit';
import { Button, Card, Check, Choice, Empty, Field, H1, H2, Loading, Notice, P, Row, SignInNeeded, go } from '../components/ui';
import { useAuth } from '../lib/auth';
import { money, type Cart } from '../lib/orders';

type Pick = { fulfilment: 'collection' | 'seller_delivery' | 'platform_delivery'; address: string; placeId: string; note: string; pin: Pin | null; landmark: string };

export default function CheckoutScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [phone, setPhone] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
  // Experiment checkout_wait_messages: 'steps' says what is happening while the order is placed.
  const waitStyle = useVariant('checkout_wait_messages');
  const [step, setStep] = useState(0);
  useEffect(() => { recordConversion('checkout_started'); }, []);
  useEffect(() => {
    if (!placing || waitStyle !== 'steps') { setStep(0); return; }
    const timer = setInterval(() => setStep((current) => Math.min(current + 1, waitSteps.length - 1)), 900);
    return () => clearInterval(timer);
  }, [placing, waitStyle]);
  const [payments, setPayments] = useState(false);
  const [method, setMethod] = useState<'katondo' | 'direct'>('direct');
  useEffect(() => { void fetchJson<FeatureFlags>('/api/features').then((flags) => { if (flags?.payments) { setPayments(true); setMethod('katondo'); } }); }, []);

  useEffect(() => {
    if (!signedIn) return;
    api<Cart>('/api/cart').then((loaded) => {
      setCart(loaded);
      setPicks(Object.fromEntries(loaded.sellers.map((seller) => [seller.sellerId, { fulfilment: 'collection', address: '', placeId: '', note: '', pin: null, landmark: '' }])));
    }).catch((failure: Error) => setError(failure.message));
  }, [signedIn, api]);

  const totals = useMemo(() => {
    let items = 0; let delivery = 0;
    for (const seller of cart?.sellers ?? []) {
      items += seller.items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
      if (picks[seller.sellerId]?.fulfilment === 'seller_delivery' && seller.delivery) delivery += seller.delivery.feeMinor;
      if (picks[seller.sellerId]?.fulfilment === 'platform_delivery' && cart?.platformDelivery) delivery += cart.platformDelivery.feeMinor;
    }
    return { items, delivery };
  }, [cart, picks]);

  if (ready && !signedIn) return <Screen><SignInNeeded title="Checkout" text="Sign in to check out." /></Screen>;
  if (!cart) return <Screen><H1>Checkout</H1>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;
  if (!cart.sellers.length) return <Screen><Empty title="Nothing to check out" text="Your cart is empty." action={{ label: 'Browse Katondo', onPress: () => go('/browse') }} /></Screen>;
  if (cart.sellers.some((seller) => seller.items.some((item) => item.problem))) {
    return <Screen><Empty title="Check your cart first" text="Some items have changed since you added them." action={{ label: 'Back to your cart', onPress: () => go('/cart') }} /></Screen>;
  }

  const choose = (sellerId: string, patch: Partial<Pick>) => setPicks((current) => ({ ...current, [sellerId]: { ...current[sellerId], ...patch } }));

  async function place() {
    setPlacing(true); setError('');
    markExposed('checkout_wait_messages');
    try {
      const result = await api<{ orders: Array<{ id: string; reference: string }>; checkoutId: string | null; paymentRequired?: boolean }>('/api/checkout', {
        method: 'POST',
        body: {
          paymentMethod: method, acceptDirectPayment: method === 'direct' ? accepted : undefined, contactPhone: phone,
          sellers: cart!.sellers.map((seller) => ({ sellerId: seller.sellerId, fulfilment: picks[seller.sellerId].fulfilment, deliveryAddress: picks[seller.sellerId].address, deliveryPlaceId: picks[seller.sellerId].placeId || undefined, deliveryPin: picks[seller.sellerId].pin || undefined, deliveryLandmark: picks[seller.sellerId].landmark || undefined, note: picks[seller.sellerId].note })),
        },
      });
      refreshCounts();
      recordConversion('order_placed');
      router.replace(result.paymentRequired && result.checkoutId ? `/pay/${result.checkoutId}` : `/orders?placed=${result.orders.map((order) => order.reference).join(',')}`);
    } catch (failure) { setError((failure as Error).message); setPlacing(false); }
  }

  return (
    <Screen>
      <H1>Checkout</H1>
      {cart.sellers.map((seller, index) => {
        const pick = picks[seller.sellerId];
        const subtotal = seller.items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
        return (
          <Card key={seller.sellerId} style={{ marginTop: 16 }}>
            <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 17, fontWeight: '800' }}>Order {index + 1} of {cart.sellers.length}: {seller.sellerName}</Text>
            {seller.items.map((item) => (
              <Row key={item.listingId} style={{ justifyContent: 'space-between', marginTop: 8 }}>
                <P style={{ flex: 1 }}>{item.quantity} × {item.title}</P><P>{money(item.priceMinor * item.quantity, item.currency)}</P>
              </Row>
            ))}
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700', marginTop: 16 }}>How will you get it?</Text>
            <Choice selected={pick?.fulfilment === 'collection'} onPress={() => choose(seller.sellerId, { fulfilment: 'collection' })} title="Collect from the seller" detail="Free. Agree a time and place in Katondo messages; meet somewhere public." />
            {seller.delivery && (
              <Choice selected={pick?.fulfilment === 'seller_delivery'} onPress={() => choose(seller.sellerId, { fulfilment: 'seller_delivery' })}
                title={`The seller delivers, ${money(seller.delivery.feeMinor, cart.currency)}`}
                detail={`To ${seller.delivery.area}, usually in ${seller.delivery.minDays === seller.delivery.maxDays ? seller.delivery.minDays : `${seller.delivery.minDays}–${seller.delivery.maxDays}`} days.`} />
            )}
            {cart.platformDelivery && (
              <Choice selected={pick?.fulfilment === 'platform_delivery'} onPress={() => choose(seller.sellerId, { fulfilment: 'platform_delivery' })}
                title={`Deliver item(s) to me, ${money(cart.platformDelivery.feeMinor, cart.currency)}`}
                detail="A Katondo driver collects from the seller and brings it to you. You get a 6-digit code to give the driver when it arrives." />
            )}
            {(pick?.fulfilment === 'seller_delivery' || pick?.fulfilment === 'platform_delivery') && (
              <>
                <DistrictPicker value={pick.placeId} onChange={(placeId) => choose(seller.sellerId, { placeId })} />
                <Field label="Delivery address" multiline maxLength={500} value={pick.address} onChangeText={(address) => choose(seller.sellerId, { address })} placeholder="House number, street, area and a landmark" />
                <LocationField pin={pick.pin} landmark={pick.landmark} onChange={(pin, landmark) => choose(seller.sellerId, { pin, landmark })} sharedWith={`${seller.sellerName} and anyone delivering this order`} />
              </>
            )}
            <Field label={`Note for ${seller.sellerName} (optional)`} maxLength={500} value={pick?.note ?? ''} onChangeText={(note) => choose(seller.sellerId, { note })} placeholder="For example, the best time to reach you" />
            <P style={{ marginTop: 16, fontWeight: '700' }}>Order total: {money(subtotal + (pick?.fulfilment === 'seller_delivery' && seller.delivery ? seller.delivery.feeMinor : pick?.fulfilment === 'platform_delivery' && cart.platformDelivery ? cart.platformDelivery.feeMinor : 0), cart.currency)}</P>
          </Card>
        );
      })}
      <H2>Your phone number</H2>
      <Field label="So sellers can reach you about these orders" keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" value={phone} onChangeText={setPhone} placeholder="097 123 4567" />
      <Card style={{ marginTop: 24 }}>
        <Row style={{ justifyContent: 'space-between' }}><P muted>Items</P><P>{money(totals.items, cart.currency)}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 4 }}><P muted>Delivery</P><P>{totals.delivery ? money(totals.delivery, cart.currency) : 'Free (collection)'}</P></Row>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}><Text style={{ color: theme.ink, fontSize: 17, fontWeight: '800' }}>Total</Text><Text style={{ color: theme.ink, fontSize: 17, fontWeight: '800' }}>{money(totals.items + totals.delivery, cart.currency)}</Text></Row>
      </Card>
      {payments && (
        <>
          <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700', marginTop: 24 }}>How will you pay?</Text>
          <Choice selected={method === 'katondo'} onPress={() => setMethod('katondo')} title="Pay now by mobile money" detail="MTN, Airtel or Zamtel. Katondo holds your money and only pays the seller once you’ve confirmed you have the item. Cancelled orders are refunded." />
          <Choice selected={method === 'direct'} onPress={() => setMethod('direct')} title="Pay the seller directly" detail="Cash or mobile money when you collect or receive it." />
        </>
      )}
      {method === 'direct' && <>
      <Notice>
        <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 15 }}>You pay each seller directly</Text>
        <P small style={{ marginTop: 4 }}>Pay in cash or by mobile money when you collect or receive your items, after you’ve checked them. Paying through Katondo is coming later.</P>
        <P small muted style={{ marginTop: 4 }}>Katondo isn’t part of payments made directly, can’t refund them, and isn’t responsible if something goes wrong with them, to the extent the law allows. Never pay before you’re sure the seller and the item are real.</P>
      </Notice>
      <View style={{ marginTop: 8 }}><Check checked={accepted} onChange={setAccepted}>I understand I’ll pay the seller directly</Check></View>
      </>}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button label={placing ? (waitStyle === 'steps' ? waitSteps[step] : 'Placing your order…') : method === 'katondo' ? `Continue to pay ${money(totals.items + totals.delivery, cart.currency)}` : cart.sellers.length > 1 ? `Place ${cart.sellers.length} orders` : 'Place order'} busy={placing} disabled={(method === 'direct' && !accepted) || !phone.trim()} onPress={() => void place()} style={{ marginTop: 16 }} />
      <P muted small style={{ marginTop: 8, textAlign: 'center' }}>{method === 'katondo' ? 'Next, you approve the payment on your phone with your mobile money PIN.' : 'Nothing is charged now. Sellers have 3 days to confirm.'}</P>
    </Screen>
  );
}
