import { useEffect, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { useAuth } from '../lib/auth';
import { useTheme } from './kit';
import { Button, Check, H1, Notice, P, openWeb } from './ui';

/** Asks signed-in customers, once per policy version, to confirm they are 18+ and accept the privacy notice and terms. */
export default function PolicyGate() {
  const { signedIn, api, signOut } = useAuth();
  const { theme } = useTheme();
  const [version, setVersion] = useState<string | null>(null);
  const [adult, setAdult] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!signedIn) { setVersion(null); return; }
    api<{ account: { policiesRequired?: boolean; policyVersion?: string | null } }>('/api/account/settings')
      .then(({ account }) => setVersion(account.policiesRequired && account.policyVersion ? account.policyVersion : null))
      .catch(() => undefined);
  }, [signedIn, api]);

  async function accept() {
    setSaving(true); setError('');
    try {
      await api('/api/account/accept-policies', { method: 'POST', body: { confirmAdult: adult, acceptPolicies: accepted, version } });
      setVersion(null);
    } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  }

  return (
    <Modal visible={Boolean(version)} animationType="slide" onRequestClose={() => undefined}>
      <ScrollView style={{ backgroundColor: theme.paper }} contentContainerStyle={{ padding: 24, paddingTop: 80 }}>
        <H1>Before you start</H1>
        <P muted>Katondo is for people aged 18 and over. Please confirm your age and read how we handle your information and what we expect from everyone on Katondo.</P>
        <View style={{ marginTop: 18 }}>
          <Check checked={adult} onChange={setAdult}>I’m 18 or over</Check>
          <Check checked={accepted} onChange={setAccepted}>
            <Text style={{ color: theme.ink, fontSize: 15, lineHeight: 21 }}>
              I accept Katondo’s <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => openWeb('/terms')}>Terms of use</Text> and have read the <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => openWeb('/privacy')}>Privacy notice</Text>
            </Text>
          </Check>
        </View>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button label={saving ? 'Saving…' : 'Continue'} disabled={!adult || !accepted} busy={saving} onPress={accept} style={{ marginTop: 20 }} />
        <Button label="Sign out" kind="text" onPress={() => void signOut()} style={{ marginTop: 8, alignSelf: 'center' }} />
        <P muted small style={{ marginTop: 12 }}>Don’t agree? Sign out, or close your account from account settings on the website.</P>
      </ScrollView>
    </Modal>
  );
}
