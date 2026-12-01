import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Screen from '../../components/Screen';
import { apiUrl, useTheme } from '../../components/kit';
import { Button, Card, Choice, Field, H1, Loading, Notice, P, Row, SignInNeeded, go } from '../../components/ui';
import { ApiError, useAuth } from '../../lib/auth';
import { dateTime, money } from '../../lib/orders';

type Summary = {
  amountMinor: number; currency: string; dueAt: string | null; pendingPaymentId: string | null; pendingMethod: 'mobile_money' | 'card' | null; suggestedPhone: string | null; methods: Array<'mobile_money' | 'card'>;
  networks: Array<{ id: string; name: string }>; orders: Array<{ id: string; reference: string; status: string; title: string; sellerName: string; totalMinor: number }>;
};
type Payment = { status: 'pending' | 'succeeded' | 'failed'; failureReason: string | null; orders: Array<{ reference: string }> };
const guess = (phone: string) => {
  const local = phone.replace(/\D/g, '').replace(/^260/, '').replace(/^0/, '').slice(0, 2);
  return ['96', '76'].includes(local) ? 'mtn' : ['97', '77', '57'].includes(local) ? 'airtel' : ['95', '75'].includes(local) ? 'zamtel' : '';
};

/** Pay for a checkout by mobile money, then approve the prompt on the phone. */
export default function PayScreen() {
  const { checkoutId } = useLocalSearchParams<{ checkoutId: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [method, setMethod] = useState<'mobile_money' | 'card'>('mobile_money');
  const [network, setNetwork] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Summary>(`/api/payments/checkouts/${checkoutId}`).then((value) => {
    setSummary(value);
    if (value.pendingPaymentId && value.pendingMethod !== 'card') setPaymentId(value.pendingPaymentId);
    if (value.suggestedPhone) { const local = value.suggestedPhone.replace(/^\+260/, '0'); setPhone((current) => current || local); setNetwork((current) => current || guess(local)); }
  }).catch((failure: Error) => setError(failure.message)), [api, checkoutId]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  useEffect(() => {
    if (!paymentId) return undefined;
    let stop = false;
    const tick = async () => {
      const value = await api<Payment>(`/api/payments/${paymentId}`).catch(() => null);
      if (stop || !value) return;
      setPayment(value);
      if (value.status === 'succeeded') router.replace(`/orders?placed=${value.orders.map((order) => order.reference).join(',')}`);
    };
    void tick();
    const timer = setInterval(() => void tick(), 3000);
    return () => { stop = true; clearInterval(timer); };
  }, [paymentId, api]);

  async function pay() {
    setBusy(true); setError(''); setPayment(null);
    try {
      if (method === 'card') {
        // Lenco's secure card form opens in the phone's browser; the number is never typed into Katondo.
        const result = await api<{ paymentId: string; cardPath: string }>(`/api/payments/checkouts/${checkoutId}`, { method: 'POST', body: { method: 'card' } });
        await WebBrowser.openBrowserAsync(`${apiUrl}${result.cardPath}`);
        setPaymentId(result.paymentId);
        return;
      }
      setPaymentId((await api<{ paymentId: string }>(`/api/payments/checkouts/${checkoutId}`, { method: 'POST', body: { network, phone } })).paymentId);
    } catch (failure) {
      if (method !== 'card' && failure instanceof ApiError && failure.status === 409 && typeof failure.payload?.paymentId === 'string') setPaymentId(failure.payload.paymentId);
      setError((failure as Error).message);
    } finally { setBusy(false); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Pay" text="Sign in to pay for your order." /></Screen>;
  if (!summary) return <Screen><H1>Pay</H1>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;
  if (!summary.amountMinor) return <Screen><H1>Nothing to pay</H1><P muted>These orders are already paid or cancelled.</P><Button label="Your orders" onPress={() => go('/orders')} style={{ marginTop: 14, alignSelf: 'flex-start' }} /></Screen>;
  const waiting = Boolean(paymentId) && (!payment || payment.status === 'pending');
  const cardWait = waiting && method === 'card';
  const canCard = summary.methods?.includes('card');

  return (
    <Screen>
      <H1>Pay {money(summary.amountMinor, summary.currency)}</H1>
      {summary.orders.filter((order) => order.status === 'awaiting_payment').map((order) => (
        <Row key={order.id} style={{ justifyContent: 'space-between', marginTop: 6 }}><P style={{ flex: 1 }}>{order.title} · {order.sellerName}</P><P>{money(order.totalMinor, summary.currency)}</P></Row>
      ))}
      <P muted small style={{ marginTop: 10 }}>Katondo holds your money until you confirm you have your items.{summary.dueAt ? ` Pay by ${dateTime(summary.dueAt)}, or the order is cancelled.` : ''}</P>
      {cardWait ? (
        <Card style={{ alignItems: 'center', paddingVertical: 28, marginTop: 18 }}>
          <ActivityIndicator size="large" color={theme.brand} />
          <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 20, fontWeight: '800', marginTop: 12 }}>Confirming your payment</Text>
          <P style={{ textAlign: 'center', marginTop: 6 }}>If you finished paying, this takes a few seconds.</P>
          <Button label="I closed the card form. Start again" kind="text" onPress={() => { setPaymentId(null); setPayment(null); }} style={{ marginTop: 8 }} />
        </Card>
      ) : waiting ? (
        <Card style={{ alignItems: 'center', paddingVertical: 28, marginTop: 18 }}>
          <ActivityIndicator size="large" color={theme.brand} />
          <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 20, fontWeight: '800', marginTop: 12 }}>Check your phone</Text>
          <P style={{ textAlign: 'center', marginTop: 6 }}>Approve the payment of {money(summary.amountMinor, summary.currency)} with your mobile money PIN.</P>
          <P muted small style={{ textAlign: 'center', marginTop: 8 }}>No prompt after a minute? Dial your network’s mobile money menu to see pending approvals.</P>
        </Card>
      ) : (
        <View>
          {payment?.status === 'failed' && <Notice tone="error">{`${payment.failureReason || 'The payment didn’t go through.'}${payment.failureReason?.includes('Contact support') ? '' : ' No money was taken. You can try again.'}`}</Notice>}
          {canCard && <>
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700', marginTop: 18 }}>How do you want to pay?</Text>
            <Choice selected={method === 'mobile_money'} title="Mobile money" onPress={() => { setMethod('mobile_money'); setError(''); }} />
            <Choice selected={method === 'card'} title="Visa or Mastercard" onPress={() => { setMethod('card'); setError(''); }} />
          </>}
          {method === 'mobile_money' && <>
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700', marginTop: 18 }}>Your mobile money network</Text>
            {summary.networks.map((item) => <Choice key={item.id} selected={network === item.id} title={item.name} onPress={() => setNetwork(item.id)} />)}
            <Field label="Mobile money number" keyboardType="phone-pad" autoComplete="tel" value={phone} onChangeText={(value) => { setPhone(value); const g = guess(value); if (g) setNetwork(g); }} placeholder="097 123 4567" />
          </>}
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button label={busy ? 'Opening…' : method === 'card' ? `Pay ${money(summary.amountMinor, summary.currency)} by card` : 'Send payment request'} busy={busy} disabled={method === 'mobile_money' && (!network || !phone.trim())} onPress={() => void pay()} style={{ marginTop: 16 }} />
          <P muted small style={{ marginTop: 10 }}>{method === 'card' ? 'You type your card details into our payment partner’s secure form. Katondo never sees or stores your card number.' : 'Katondo never asks for your PIN. You only enter it in your network’s own prompt.'}</P>
        </View>
      )}
      <Button label="Pay later from your orders" kind="text" onPress={() => go('/orders')} style={{ alignSelf: 'center', marginTop: 10 }} />
    </Screen>
  );
}
