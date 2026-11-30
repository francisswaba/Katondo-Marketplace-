import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from './kit';
import { Button, Card, Choice, Field, H2, Notice, P, Row } from './ui';
import { money, shortDate } from '../lib/orders';

type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
type Details = {
  payoutsOn: boolean; commissionPercent: number; network: string | null; phone: string | null;
  payouts: Array<{ reference: string; status: string; amountMinor: number; commissionMinor: number; currency: string; holdReason: string | null; paidAt: string | null; createdAt: string }>;
};
const statusWords: Record<string, string> = { queued: 'Being sent', on_hold: 'On hold', submitted: 'Being sent', paid: 'Paid', failed: 'Didn’t go through', cancelled: 'Cancelled' };

/** Seller: where Katondo pays them, and their payouts. */
export default function PayoutSettings({ api }: { api: Api }) {
  const { theme } = useTheme();
  const [details, setDetails] = useState<Details | null>(null);
  const [network, setNetwork] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => { api<Details>('/api/seller/payout-details').then((value) => { setDetails(value); setNetwork(value.network ?? ''); }).catch(() => setDetails(null)); }, [api]);
  if (!details) return null;

  async function save() {
    setMessage(null);
    try {
      const saved = await api<{ phone: string }>('/api/seller/payout-details', { method: 'PUT', body: { network, phone } });
      setDetails((current) => current && { ...current, network, phone: saved.phone }); setPhone('');
      setMessage({ tone: 'success', text: 'Saved. We’ve emailed you to confirm the change.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); }
  }

  return (
    <Card style={{ marginTop: 24 }}>
      <H2 style={{ marginTop: 0 }}>Getting paid</H2>
      <P muted small>When a buyer pays through Katondo, we hold the money until they confirm they have the item, then send it to your mobile money{details.commissionPercent ? `, less ${details.commissionPercent}% commission` : ''}.{details.payoutsOn ? '' : ' Payouts start soon; until then they wait here, safely.'}</P>
      <P style={{ marginTop: 10, fontWeight: '600' }}>{details.phone ? `Paid to ${details.phone} (${details.network?.toUpperCase()})` : 'Add the number you want to be paid on.'}</P>
      {[['mtn', 'MTN MoMo'], ['airtel', 'Airtel Money'], ['zamtel', 'Zamtel Kwacha']].map(([id, name]) => <Choice key={id} selected={network === id} title={name} onPress={() => setNetwork(id)} />)}
      <Field label={details.phone ? 'New number' : 'Mobile money number'} keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="096 123 4567" />
      <Button label={details.phone ? 'Change number' : 'Save'} kind="quiet" disabled={!network || !phone.trim()} onPress={() => void save()} style={{ marginTop: 12 }} />
      <P muted small style={{ marginTop: 8 }}>Use a number registered in your own name. We email you whenever it changes.</P>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {details.payouts.map((payout) => (
        <View key={`${payout.reference}-${payout.createdAt}`} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.line, marginTop: 8 }}>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: theme.ink }}>{payout.reference}</Text><Text style={{ color: theme.ink, fontWeight: '800' }}>{money(payout.amountMinor, payout.currency)}</Text></Row>
          <P muted small>{statusWords[payout.status] ?? payout.status}{payout.paidAt ? ` ${shortDate(payout.paidAt)}` : ''}{payout.status === 'on_hold' && payout.holdReason ? `: ${payout.holdReason}` : ''}</P>
        </View>
      ))}
    </Card>
  );
}
