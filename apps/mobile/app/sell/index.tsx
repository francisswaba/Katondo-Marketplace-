import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { MarketConfiguration } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, Card, Check, Choice, Field, H1, H2, Loading, Notice, P, go, openWeb } from '../../components/ui';
import { signInAvailable, useAuth } from '../../lib/auth';

type Config = { enabled: boolean; authenticationEnabled: boolean; sellerTerms: { version: string; url: string } | null; privacyNotice: { version: string; url: string } | null; market: MarketConfiguration };
type Application = { display_name?: string; displayName?: string; verification_status?: string; verificationStatus?: string; seller_type?: string; sellerType?: string; city?: string };

const statusWords: Record<string, string> = { pending: 'waiting for review', in_review: 'being reviewed', verified: 'approved', rejected: 'not approved', suspended: 'suspended' };

export default function SellScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, signIn } = useAuth();
  const [config, setConfig] = useState<Config | null | undefined>(undefined);
  const [application, setApplication] = useState<Application | null | undefined>(undefined);
  const [sellerType, setSellerType] = useState<'individual' | 'business'>('individual');
  const [form, setForm] = useState({ legalName: '', displayName: '', city: '', nrcNumber: '', contactPhone: '', businessRegistrationNumber: '' });
  const [adult, setAdult] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { void fetchJson<Config>('/api/seller/onboarding/config').then(setConfig); }, []);
  useEffect(() => {
    if (!signedIn) { setApplication(undefined); return; }
    api<{ application: Application | null }>('/api/seller/onboarding').then((payload) => setApplication(payload.application)).catch((failure: Error) => setMessage({ tone: 'error', text: failure.message }));
  }, [signedIn, api]);

  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const canApply = Boolean(config?.enabled && config.authenticationEnabled && config.sellerTerms && config.privacyNotice && signInAvailable);

  async function submit() {
    setSubmitting(true); setMessage(null);
    try {
      const payload = await api<{ application: Application }>('/api/seller/onboarding', {
        method: 'POST',
        body: {
          sellerType, legalName: form.legalName, displayName: form.displayName, city: form.city,
          businessRegistrationNumber: sellerType === 'business' ? form.businessRegistrationNumber : '',
          nrcNumber: sellerType === 'individual' ? form.nrcNumber : undefined,
          contactPhone: sellerType === 'individual' ? form.contactPhone : undefined,
          confirmAdult: adult, acceptSellerTerms: terms, acknowledgePrivacyNotice: privacy,
        },
      });
      setApplication(payload.application);
      setMessage({ tone: 'success', text: 'Your application is in. We’ll email you when we’ve reviewed it. You can start preparing listings now.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setSubmitting(false); }
  }

  const status = application?.verification_status || application?.verificationStatus || 'pending';
  const filled = form.legalName.trim().length >= 2 && form.displayName.trim().length >= 2 && form.city.trim().length >= 2
    && (sellerType === 'business' ? form.businessRegistrationNumber.trim().length >= 2 : /^\s*\d{6}\s*\/?\s*\d{2}\s*\/?\s*\d\s*$/.test(form.nrcNumber) && form.contactPhone.trim().length >= 9)
    && adult && terms && privacy;

  return (
    <Screen>
      <H1>Sell on Katondo</H1>
      <P muted>Create a shop for the things you make, find or have loved. Every seller is checked before their listings can go live.</P>
      {config === undefined && <Loading />}
      {config !== undefined && !canApply && <Notice>Seller applications aren’t open yet. Check back soon.</Notice>}
      {canApply && ready && !signedIn && <><Notice>Sign in to start or check your application.</Notice><Button label="Sign in to apply" onPress={() => void signIn()} style={{ marginTop: 12 }} /></>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      {signedIn && application && (
        <Card style={{ marginTop: 18 }}>
          <P muted small>Your application</P>
          <Text style={{ color: theme.ink, fontSize: 20, fontWeight: '800', marginTop: 4 }}>{application.display_name || application.displayName || 'Your shop'}</Text>
          <P style={{ marginTop: 6 }}>Your application is <Text style={{ fontWeight: '800' }}>{statusWords[status] ?? status}</Text>.</P>
          {status === 'verified' && <Button label="List something" onPress={() => go('/sell/studio')} style={{ marginTop: 12 }} />}
          {(status === 'pending' || status === 'in_review') && <Button label="Prepare a listing" kind="quiet" onPress={() => go('/sell/studio')} style={{ marginTop: 12 }} />}
          {status === 'rejected' && <Button label="Ask for a second look" kind="quiet" onPress={() => go('/help/new?category=seller_decision')} style={{ marginTop: 12 }} />}
        </Card>
      )}

      {canApply && signedIn && application === null && (
        <>
          <H2>Tell us about your shop</H2>
          <P muted small>Use your legal details. We only ask for what we need for this first check.</P>
          <Choice selected={sellerType === 'individual'} title="Individual" detail="Selling things you own or make. We’ll ask for your NRC and phone number." onPress={() => setSellerType('individual')} />
          <Choice selected={sellerType === 'business'} title="Registered business" detail="We’ll ask for your PACRA registration number." onPress={() => setSellerType('business')} />
          <Field label="Legal name" autoComplete="name" maxLength={160} value={form.legalName} onChangeText={set('legalName')} />
          <Field label="Shop name" maxLength={120} value={form.displayName} onChangeText={set('displayName')} />
          <Field label="City" maxLength={100} value={form.city} onChangeText={set('city')} />
          {sellerType === 'individual' && <Field label="NRC number" placeholder="123456/78/9" keyboardType="numbers-and-punctuation" autoCorrect={false} value={form.nrcNumber} onChangeText={set('nrcNumber')} />}
          {sellerType === 'individual' && <Field label="Phone number" placeholder="097 123 4567" keyboardType="phone-pad" autoComplete="tel" value={form.contactPhone} onChangeText={set('contactPhone')} />}
          {sellerType === 'business' && <Field label="PACRA registration number" maxLength={80} autoCapitalize="characters" value={form.businessRegistrationNumber} onChangeText={set('businessRegistrationNumber')} />}
          <Check checked={adult} onChange={setAdult}>{`I’m 18 or over${sellerType === 'business' ? ' and allowed to act for this business' : ''}.`}</Check>
          <Check checked={terms} onChange={setTerms}><Text style={{ color: theme.ink, fontSize: 15 }}>I accept the <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => openWeb(config!.sellerTerms!.url)}>Seller Terms ({config!.sellerTerms!.version})</Text>.</Text></Check>
          <Check checked={privacy} onChange={setPrivacy}><Text style={{ color: theme.ink, fontSize: 15 }}>I have read the <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => openWeb(config!.privacyNotice!.url)}>Privacy Notice ({config!.privacyNotice!.version})</Text>.</Text></Check>
          <Button label={submitting ? 'Sending…' : 'Send application'} busy={submitting} disabled={!filled} onPress={() => void submit()} style={{ marginTop: 14 }} />
        </>
      )}

      <H2>How it works</H2>
      <P muted small>1. Apply here with your details.{'\n'}2. We check your application and email you, usually within a few working days.{'\n'}3. Once approved, your listings go live. You can prepare drafts while you wait.</P>
    </Screen>
  );
}
