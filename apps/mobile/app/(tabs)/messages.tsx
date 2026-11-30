import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { ConversationSummary } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Card, Empty, H1, Loading, Notice, Row, SignInNeeded, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { timeLabel } from '../../lib/orders';


export default function InboxScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [inbox, setInbox] = useState<ConversationSummary[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<{ conversations: ConversationSummary[] }>('/api/conversations').then((payload) => { setInbox(payload.conversations); refreshCounts(); }).catch((failure: Error) => setError(failure.message)), [api, refreshCounts]);
  useFocusEffect(useCallback(() => {
    if (!signedIn) return undefined;
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [signedIn, load]));

  if (ready && !signedIn) return <Screen tab><SignInNeeded title="Messages" text="Sign in to message sellers and see your conversations." /></Screen>;

  return (
    <Screen tab refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Messages</H1>
      {!inbox && !error && <Loading />}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {inbox && !inbox.length && <Empty title="No conversations yet" text="Open a listing and choose “Message” to ask the seller a question." />}
      {inbox?.map((item) => (
        <Card key={item.id} onPress={() => go(`/messages/${item.id}`)} accessibilityLabel={`${item.counterpartName}, ${item.listingTitle}${item.unread ? `, ${item.unread} unread` : ''}`}>
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: theme.brand, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>{item.counterpartName.slice(0, 1)}</Text></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Row style={{ justifyContent: 'space-between' }}><Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700', flex: 1 }} numberOfLines={1}>{item.counterpartName}</Text><Text style={{ color: theme.muted, fontSize: 12 }}>{timeLabel(item.lastMessageAt)}</Text></Row>
              <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>{item.listingTitle}</Text>
              <Text style={{ color: item.unread ? theme.ink : theme.muted, fontSize: 14, fontWeight: item.unread ? '700' : '400' }} numberOfLines={1}>{item.lastMessage ?? ''}</Text>
            </View>
            {item.unread > 0 && <Text style={{ minWidth: 22, height: 22, borderRadius: 11, overflow: 'hidden', backgroundColor: theme.live, color: '#fff', textAlign: 'center', lineHeight: 22, fontSize: 12, fontWeight: '800' }}>{item.unread}</Text>}
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
