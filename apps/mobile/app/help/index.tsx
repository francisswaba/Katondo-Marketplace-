import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supportCategories, supportStatusLabels, type SupportCaseSummary } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, H1, H2, LinkRow, Notice, P, Pill, Row, go, openWeb } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { shortDate } from '../../lib/orders';

const startable = supportCategories.filter((category) => !category.id.startsWith('report_') && category.id !== 'privacy_request' && category.id !== 'account_recovery');

export default function HelpScreen() {
  const { theme } = useTheme();
  const { signedIn, api, signIn } = useAuth();
  const [cases, setCases] = useState<SupportCaseSummary[] | null>(null);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    if (signedIn) api<{ cases: SupportCaseSummary[] }>('/api/support/cases').then((payload) => setCases(payload.cases)).catch((failure: Error) => setError(failure.message));
  }, [signedIn, api]));

  return (
    <Screen>
      <H1>Help and complaints</H1>
      <H2>Your requests</H2>
      {!signedIn && <><P muted>Sign in to follow your requests and reply to us.</P><Button label="Sign in" onPress={() => void signIn()} style={{ alignSelf: 'flex-start', marginTop: 10 }} /></>}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {signedIn && cases && !cases.length && <P muted>You haven’t opened any requests.</P>}
      {cases?.map((item) => (
        <Card key={item.reference} onPress={() => go(`/help/${item.reference}`)} accessibilityLabel={`${item.reference}, ${item.summary}, ${supportStatusLabels[item.status]}`}>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: theme.muted, fontSize: 13, fontWeight: '700' }}>{item.reference}</Text><Pill text={supportStatusLabels[item.status]} tone={item.status === 'resolved' ? 'good' : item.status === 'waiting_on_requester' ? 'warn' : 'neutral'} /></Row>
          <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700', marginTop: 6 }}>{item.summary}</Text>
          <Row style={{ justifyContent: 'space-between', marginTop: 4 }}><P muted small>Updated {shortDate(item.updatedAt)}</P>{item.unread > 0 && <Pill text={`${item.unread} new`} tone="warn" />}</Row>
        </Card>
      ))}

      <H2>What do you need help with?</H2>
      {startable.map((category) => <LinkRow key={category.id} label={category.label} detail={category.description} onPress={() => go(`/help/new?category=${category.id}`)} />)}
      <LinkRow label="My personal data" detail="See, correct or delete the information Katondo holds about you." onPress={() => (signedIn ? go('/help/new?category=privacy_request') : openWeb('/help/privacy'))} />
      <LinkRow label="Can’t get into your account?" detail="For when you can no longer use the email on your account." onPress={() => openWeb('/help/recover')} />
      <View style={{ marginTop: 18, gap: 8 }}>
        <P muted small>To report a listing, shop or review, open it and choose Report. That tells us exactly what you mean.</P>
        <P muted small>Someone claiming to be from Katondo? <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => openWeb('/help/check-staff')}>Check their staff number</Text>.</P>
      </View>
    </Screen>
  );
}
