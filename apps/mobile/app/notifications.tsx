import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Screen from '../components/Screen';
import { fetchJson, useTheme } from '../components/kit';
import { Button, Card, Empty, H1, Loading, Notice, P, SignInNeeded, go } from '../components/ui';
import { useAuth } from '../lib/auth';
import { dateTime } from '../lib/orders';
import { appPath, pushState, registerPush } from '../lib/push';

type Note = { id: string; title: string; body: string | null; url: string | null; read: boolean; createdAt: string };

export default function NotificationsScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [push, setPush] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await api<{ notifications: Note[] }>('/api/notifications');
      setNotes(payload.notifications);
      if (payload.notifications.some((note) => !note.read)) { await api('/api/notifications/read', { method: 'POST', body: {} }); refreshCounts(); }
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); }
    const features = await fetchJson<{ push?: boolean }>('/api/features');
    setPush(features?.push ? await pushState() : 'off');
  }, [api, refreshCounts]);
  useFocusEffect(useCallback(() => { if (signedIn) void load(); }, [signedIn, load]));

  async function turnOn() {
    setMessage(null);
    try {
      const result = await registerPush(api, true);
      setPush(result);
      setMessage(result === 'granted' ? { tone: 'success', text: 'Done. This phone will get Katondo notifications.' } : { tone: 'error', text: 'Notifications are off for Katondo. You can allow them in your phone’s settings.' });
    } catch { setMessage({ tone: 'error', text: 'Notifications couldn’t be switched on. Try again.' }); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Notifications" text="Sign in to see your notifications." /></Screen>;
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Notifications</H1>
      {push === 'undetermined' && (
        <Notice tone="success">
          <P style={{ fontWeight: '700' }}>Get these as they happen</P>
          <P small style={{ marginTop: 4 }}>New orders, messages, outbid alerts and payments, even when Katondo is closed.</P>
          <Button label="Turn on notifications" onPress={() => void turnOn()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />
        </Notice>
      )}
      {push === 'denied' && <P muted small style={{ marginTop: 8 }}>Notifications are off for Katondo. You can allow them in your phone’s settings.</P>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!notes && !message && <Loading />}
      {notes && !notes.length && <Empty title="Nothing yet" text="We’ll let you know about orders, messages, auctions and payments here." />}
      {notes?.map((note) => (
        <Card key={note.id} onPress={note.url ? () => go(appPath(note.url)) : undefined} style={note.read ? undefined : { borderColor: theme.brand, borderLeftWidth: 4 }}>
          <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700' }}>{note.title}</Text>
          {note.body ? <P muted small style={{ marginTop: 3 }}>{note.body}</P> : null}
          <View style={{ marginTop: 4 }}><P muted small>{dateTime(note.createdAt)}</P></View>
        </Card>
      ))}
    </Screen>
  );
}
