import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { accountRestoreDays } from '@katondo/contracts';
import Screen from '../components/Screen';
import { useTheme } from '../components/kit';
import { Button, Card, Field, H1, H2, Loading, Notice, P, SignInNeeded, Tabs, Toggle } from '../components/ui';
import { useAuth } from '../lib/auth';
import { chooseTheme } from '../lib/theme';
import { pushState, registerPush } from '../lib/push';

type Preferences = {
  locale: string; theme: 'system' | 'light' | 'dark'; marketingEmails: boolean; marketplaceUpdates: boolean; orderUpdates: boolean; savedSearchAlerts: boolean;
  sellerActivityAlerts: boolean; staffOperationalAlerts: boolean; messageEmails?: boolean; savedItemEmails?: boolean; pushNotifications?: boolean; auctionEmails?: boolean; activityMeasurement?: boolean;
  available: { buyer: boolean; seller: boolean; staff: boolean };
};
type Payload = { account: { displayName?: string; email?: string; phone?: string; status?: string; deletionDueAt?: string | null }; preferences: Preferences };

export default function SettingsScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, signOut } = useAuth();
  const [data, setData] = useState<Payload | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [closeText, setCloseText] = useState('');
  const [reload, setReload] = useState(0);
  const [phonePush, setPhonePush] = useState<string | null>(null);
  useEffect(() => { void pushState().then(setPhonePush); }, []);

  useEffect(() => {
    if (!signedIn) return;
    api<Payload>('/api/account/settings').then((payload) => { setData(payload); setPrefs(payload.preferences); }).catch((failure: Error) => setMessage({ tone: 'error', text: failure.message }));
  }, [signedIn, api, reload]);

  function update<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setPrefs((current) => current && { ...current, [key]: value });
    if (key === 'theme') void chooseTheme(value as 'light' | 'dark' | 'system');
  }
  async function save() {
    if (!prefs) return;
    setSaving(true); setMessage(null);
    try { const payload = await api<{ preferences: Preferences }>('/api/account/settings', { method: 'PUT', body: prefs }); setPrefs(payload.preferences); setMessage({ tone: 'success', text: 'Your settings are saved.' }); }
    catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setSaving(false); }
  }
  async function account(path: 'close' | 'restore') {
    setSaving(true); setMessage(null);
    try {
      await api(`/api/account/${path}`, { method: 'POST', body: path === 'close' ? { confirm: closeText.trim().toUpperCase() } : {} });
      setCloseText('');
      setMessage({ tone: 'success', text: path === 'close' ? `Your account is closing. You have ${accountRestoreDays} days to change your mind.` : 'Welcome back. Your account and listings are restored.' });
      setReload((value) => value + 1);
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setSaving(false); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Settings" text="Sign in to manage your account." /></Screen>;
  if (!data || !prefs) return <Screen><H1>Settings</H1>{message ? <Notice tone={message.tone}>{message.text}</Notice> : <Loading />}</Screen>;

  return (
    <Screen>
      <H1>Settings</H1>
      <Card>
        <P style={{ fontWeight: '800' }}>{data.account.displayName || 'Your account'}</P>
        {data.account.email ? <P small muted style={{ marginTop: 2 }}>{data.account.email}</P> : null}
        <Button label="Sign out" kind="quiet" onPress={() => void signOut()} style={{ marginTop: 16 }} />
      </Card>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {data.account.status === 'pending_deletion' && (
        <Card style={{ borderColor: theme.danger }}>
          <P style={{ fontWeight: '800' }}>Your account is closing</P>
          <P small muted style={{ marginTop: 4 }}>Your profile, shop and listings are hidden. On {data.account.deletionDueAt ? new Date(data.account.deletionDueAt).toLocaleDateString('en-ZM', { day: 'numeric', month: 'long', year: 'numeric' }) : 'the closing date'} Katondo permanently removes your details. Until then you can change your mind.</P>
          <Button label="Restore my account" busy={saving} onPress={() => void account('restore')} style={{ marginTop: 16 }} />
        </Card>
      )}

      <H2>Your details</H2>
      <Card>
        {[['Name', data.account.displayName], ['Email', data.account.email], ['Phone', data.account.phone]].map(([label, value]) => (
          <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}><P muted>{label}</P><P style={{ flexShrink: 1, textAlign: 'right' }}>{value || 'Not provided'}</P></View>
        ))}
      </Card>
      <P muted small style={{ marginTop: 8 }}>Katondo never sees your password. To change it, sign out, choose Sign in, then “Forgot password?”. If you signed up with Google or Facebook, manage your password with them.</P>

      <H2>Appearance</H2>
      <Tabs value={prefs.theme} onChange={(value) => update('theme', value)} options={[['system', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']]} />

      <H2>Notifications</H2>
      <Toggle label="Phone notifications" detail="Alerts for orders, messages, auctions and payments on phones where you’ve allowed them." value={prefs.pushNotifications !== false} onChange={(value) => update('pushNotifications', value)} />
      {phonePush === 'undetermined' && <Button label="Allow notifications on this phone" kind="quiet" onPress={() => void registerPush(api, true).then(setPhonePush).catch(() => undefined)} style={{ marginTop: 8 }} />}
      {phonePush === 'denied' && <P muted small style={{ marginTop: 8 }}>Notifications are blocked for Katondo on this phone. Allow them in your phone’s settings.</P>}
      <H2>Emails</H2>
      <Toggle label="Auction emails" detail="When you’re outbid, and when a shop you follow starts an auction or goes live." value={prefs.auctionEmails !== false} onChange={(value) => update('auctionEmails', value)} />
      <Toggle label="Marketplace updates" detail="Important product and service announcements." value={prefs.marketplaceUpdates} onChange={(value) => update('marketplaceUpdates', value)} />
      <Toggle label="Saved item emails" detail="When something you saved gets cheaper or is back in stock." value={prefs.savedItemEmails !== false} onChange={(value) => update('savedItemEmails', value)} />
      <Toggle label="Message emails" detail="When someone messages you. At most one per conversation every 30 minutes." value={prefs.messageEmails !== false} onChange={(value) => update('messageEmails', value)} />
      <Toggle label="Offers and discovery" detail="Optional promotions, recommendations and marketplace news." value={prefs.marketingEmails} onChange={(value) => update('marketingEmails', value)} />
      {prefs.available.seller && <Toggle label="Seller activity" detail="Listing and storefront notifications." value={prefs.sellerActivityAlerts} onChange={(value) => update('sellerActivityAlerts', value)} />}
      <P muted small style={{ marginTop: 8 }}>Order emails always go out, because they tell you what’s happening with your money and items.</P>

      <H2 style={{ marginTop: 32 }}>How Katondo uses your activity</H2>
      <Toggle
        label="Activity measurement"
        detail="Lets Katondo count which screens and features you use, so we can see what works and fix what doesn’t. Kept 30 days, never used to profile you or to decide anything about your account. Turn it off and we stop counting yours."
        value={prefs.activityMeasurement !== false}
        onChange={(value) => update('activityMeasurement', value)}
      />

      <Button label={saving ? 'Saving…' : 'Save settings'} busy={saving} onPress={() => void save()} style={{ marginTop: 16 }} />

      {data.account.status !== 'pending_deletion' && !prefs.available.staff && (
        <>
          <H2 style={{ marginTop: 40 }}>Close your account</H2>
          <P muted small>Your profile, shop and listings are hidden straight away. You have {accountRestoreDays} days to change your mind: sign in and choose Restore my account. After that, Katondo permanently removes your name, contact details and messages. Records the law requires us to keep, such as completed orders, are kept without your contact details. Finish or cancel any open orders first.</P>
          <Field label="Type CLOSE to confirm" autoCapitalize="characters" autoCorrect={false} value={closeText} onChangeText={setCloseText} />
          <Button label="Close my account" kind="danger" busy={saving} disabled={closeText.trim().toUpperCase() !== 'CLOSE'} onPress={() => void account('close')} style={{ marginTop: 16 }} />
        </>
      )}
      <Button label="Sign out" kind="text" onPress={() => void signOut()} style={{ alignSelf: 'center', marginTop: 24 }} />
      <Text style={{ color: theme.muted, fontSize: 12, textAlign: 'center', marginTop: 8 }}>Language: English (Zambia)</Text>
    </Screen>
  );
}
