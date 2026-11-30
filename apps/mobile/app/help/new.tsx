import { useState } from 'react';
import { Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { privacyRequestTypes, supportCategories, supportMessageMaxLength, supportReportReasons, supportSummaryMaxLength, type SupportCategory } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Choice, Field, H1, H2, Notice, P, SignInNeeded, go } from '../../components/ui';
import { ApiError, useAuth } from '../../lib/auth';

const placeholders: Partial<Record<SupportCategory, string>> = {
  order_problem: 'What did you order, what happened, and what would put it right? A refund, a replacement, or something else?',
  report_listing: 'What’s wrong with this listing? Include anything that helps us check, such as why you think it’s fake.',
  report_shop: 'What has this seller done? Include dates and what was said, if you can.',
  report_review: 'What’s wrong with this review? For example, it’s false, abusive or shares someone’s phone number.',
  account: 'What were you trying to do, and what happened instead?',
  seller_decision: 'Which decision do you disagree with, and why?',
  privacy_request: 'Which information is this about? For corrections, tell us what should change.',
  other: 'Tell us what happened.',
};

export default function NewRequestScreen() {
  const params = useLocalSearchParams<{ category?: string; subject?: string; label?: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const known = supportCategories.find((item) => item.id === params.category);
  const isReport = Boolean(known?.id.startsWith('report_'));
  const [category, setCategory] = useState<SupportCategory | ''>(known && (!isReport || params.subject) ? known.id : '');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [reportReason, setReportReason] = useState('');
  const [privacyType, setPrivacyType] = useState('');
  const [error, setError] = useState('');
  const [existing, setExisting] = useState('');
  const [sending, setSending] = useState(false);

  const chosen = supportCategories.find((item) => item.id === category);
  const reporting = Boolean(chosen?.id.startsWith('report_'));
  const choices = supportCategories.filter((item) => !item.id.startsWith('report_') && item.id !== 'account_recovery');

  async function submit() {
    if (!category) { setError('Choose what your request is about.'); return; }
    setSending(true); setError(''); setExisting('');
    try {
      const payload = await api<{ reference: string }>('/api/support/cases', {
        method: 'POST',
        body: {
          category, summary, details,
          ...(reporting || (category === 'order_problem' && params.subject) ? { subjectId: params.subject } : {}),
          ...(reporting ? { reportReason } : {}),
          ...(category === 'privacy_request' ? { privacyRequestType: privacyType } : {}),
        },
      });
      router.replace(`/help/${payload.reference}?new=1`);
    } catch (failure) {
      setError((failure as Error).message);
      if (failure instanceof ApiError && typeof failure.payload?.reference === 'string') setExisting(failure.payload.reference);
      setSending(false);
    }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title={reporting ? chosen!.label : 'New request'} text="Sign in so we can reply to you and you can follow your request." /></Screen>;

  return (
    <Screen>
      <H1>{reporting ? chosen!.label : 'New request'}</H1>
      {reporting && params.label ? <P muted>About: <Text style={{ fontWeight: '700', color: theme.ink }}>{params.label}</Text></P> : null}
      {isReport && !params.subject && <Notice tone="error">Open the listing, shop or review you want to report and use its Report link.</Notice>}
      {!reporting && (
        <>
          <H2>What is this about?</H2>
          {choices.map((item) => <Choice key={item.id} selected={category === item.id} title={item.label} detail={item.description} onPress={() => setCategory(item.id)} />)}
        </>
      )}
      {reporting && (
        <>
          <H2>Why are you reporting this?</H2>
          {supportReportReasons.map((reason) => <Choice key={reason.id} selected={reportReason === reason.id} title={reason.label} onPress={() => setReportReason(reason.id)} />)}
        </>
      )}
      {category === 'privacy_request' && (
        <>
          <H2>What would you like us to do?</H2>
          {privacyRequestTypes.map((type) => <Choice key={type.id} selected={privacyType === type.id} title={type.label} onPress={() => setPrivacyType(type.id)} />)}
        </>
      )}
      {category ? (
        <>
          <Field label="Title" maxLength={supportSummaryMaxLength} value={summary} onChangeText={setSummary} placeholder="For example: Phone arrived with a cracked screen" style={{ marginTop: 22 }} />
          <Field label="What happened?" multiline maxLength={supportMessageMaxLength} value={details} onChangeText={setDetails} placeholder={placeholders[category]} hint={`${details.length.toLocaleString('en')} / ${supportMessageMaxLength.toLocaleString('en')}`} />
          <P muted small style={{ marginTop: 10 }}>Don’t include passwords, card numbers or PINs. Katondo will never ask for them.</P>
        </>
      ) : null}
      {error ? <Notice tone="error"><Text style={{ color: theme.ink }}>{error}{existing ? <Text style={{ color: theme.brand, fontWeight: '700' }} onPress={() => go(`/help/${existing}`)}>  Open {existing}</Text> : null}</Text></Notice> : null}
      <Button label={sending ? 'Sending…' : 'Send request'} busy={sending} disabled={!category || (isReport && !params.subject) || (reporting && !reportReason) || (category === 'privacy_request' && !privacyType)} onPress={() => void submit()} style={{ marginTop: 18 }} />
    </Screen>
  );
}
