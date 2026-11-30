import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { supportAppealWindowDays, supportCategories, supportMessageMaxLength, supportStatusLabels, type SupportCaseDetail, type SupportStatus } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, Field, H1, Loading, Notice, P, Pill, Row, SignInNeeded, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { dateTime } from '../../lib/orders';

const steps: SupportStatus[] = ['received', 'in_review', 'resolved'];

export default function CaseScreen() {
  const { reference, new: justOpened } = useLocalSearchParams<{ reference: string; new?: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [detail, setDetail] = useState<SupportCaseDetail | null>(null);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [appeal, setAppeal] = useState('');
  const [appealOpen, setAppealOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(() => api<SupportCaseDetail>(`/api/support/cases/${encodeURIComponent(reference)}`).then(setDetail).catch((failure: Error) => setError(failure.message)), [api, reference]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  async function sendReply() {
    setSending(true); setError('');
    try { await api(`/api/support/cases/${reference}/messages`, { method: 'POST', body: { body: reply } }); setReply(''); await load(); }
    catch (failure) { setError((failure as Error).message); } finally { setSending(false); }
  }
  async function sendAppeal() {
    setSending(true); setError('');
    try { const payload = await api<{ reference: string }>(`/api/support/cases/${reference}/appeal`, { method: 'POST', body: { reason: appeal } }); router.replace(`/help/${payload.reference}?new=1`); }
    catch (failure) { setError((failure as Error).message); setSending(false); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title={reference} text="Sign in to see this request." /></Screen>;
  if (!detail) return <Screen>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  const category = supportCategories.find((item) => item.id === detail.category);
  const stepIndex = detail.status === 'waiting_on_requester' ? 1 : steps.indexOf(detail.status);

  return (
    <Screen>
      {justOpened && <Notice tone="success">{detail.isAppeal ? 'We’ll look at the decision again. A different person from the one who made it will handle this.' : 'Request sent. We’ll reply here, and you can add more details at any time.'}</Notice>}
      <Text style={{ color: theme.muted, fontSize: 14, fontWeight: '700', marginTop: 12 }}>{detail.reference}</Text>
      <H1>{detail.summary}</H1>
      <P muted>{category?.label}{detail.subjectLabel ? `: ${detail.subjectLabel}` : ''}</P>
      {detail.appealOfReference && <P small style={{ marginTop: 6 }}>This is a second look at <Text style={{ color: theme.brand, fontWeight: '700' }} onPress={() => go(`/help/${detail.appealOfReference}`)}>{detail.appealOfReference}</Text>.</P>}
      <Row style={{ marginTop: 14, flexWrap: 'wrap' }}>
        {steps.map((step, index) => <Pill key={step} text={index === 1 && detail.status === 'waiting_on_requester' ? supportStatusLabels.waiting_on_requester : supportStatusLabels[step]} tone={index < stepIndex ? 'good' : index === stepIndex ? 'warn' : 'neutral'} />)}
      </Row>
      {detail.status === 'waiting_on_requester' && <Notice>We need something from you to continue. See our latest message below.</Notice>}
      {detail.messages.map((message) => (
        <Card key={message.id} style={message.author === 'you' ? { backgroundColor: theme.brandPale, borderColor: theme.brandPale } : undefined}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 14 }}>{message.author === 'you' ? 'You' : message.author === 'katondo' ? (message.staffLabel ? `${message.staffLabel}, Katondo` : 'Katondo') : 'Update'}</Text>
            <P muted small>{dateTime(message.createdAt)}</P>
          </Row>
          <P style={{ marginTop: 6 }}>{message.body}</P>
        </Card>
      ))}
      {detail.canReply && (
        <View>
          <Field label="Add a message" multiline maxLength={supportMessageMaxLength} value={reply} onChangeText={setReply} />
          <Button label={sending ? 'Sending…' : 'Send'} busy={sending} disabled={!reply.trim()} onPress={() => void sendReply()} style={{ marginTop: 12 }} />
        </View>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {detail.status === 'resolved' && detail.appealReference && <P small style={{ marginTop: 14 }}>You asked for this decision to be looked at again in <Text style={{ color: theme.brand, fontWeight: '700' }} onPress={() => go(`/help/${detail.appealReference}`)}>{detail.appealReference}</Text>.</P>}
      {detail.canAppeal && !appealOpen && (
        <Card>
          <P small>Disagree with this decision? You can ask for it to be looked at again by someone else, once, within {supportAppealWindowDays} days.</P>
          <Button label="Ask for a second look" kind="quiet" onPress={() => setAppealOpen(true)} style={{ marginTop: 10 }} />
        </Card>
      )}
      {appealOpen && (
        <View>
          <Field label="Why do you disagree?" multiline maxLength={supportMessageMaxLength} value={appeal} onChangeText={setAppeal} />
          <Button label={sending ? 'Sending…' : 'Ask for a second look'} busy={sending} disabled={!appeal.trim()} onPress={() => void sendAppeal()} style={{ marginTop: 12 }} />
          <Button label="Cancel" kind="text" onPress={() => setAppealOpen(false)} style={{ alignSelf: 'center' }} />
        </View>
      )}
    </Screen>
  );
}
