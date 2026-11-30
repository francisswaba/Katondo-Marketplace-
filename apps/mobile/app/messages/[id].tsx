import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { messageFlagWarnings, messageMaxLength, type ConversationDetail, type ConversationSummary, type ListingResponse } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, Choice, Field, Loading, Notice, P, Row, SignInNeeded, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { timeLabel } from '../../lib/orders';

const quickStarts = ['Is this still available?', 'Can I see it in person?', 'Does the price include delivery?'];
const reportReasons = [['scam', 'Scam or fraud'], ['abuse', 'Abusive or threatening'], ['spam', 'Spam'], ['other', 'Something else']] as const;

export default function ThreadScreen() {
  const { id, listing: listingId } = useLocalSearchParams<{ id: string; listing?: string }>();
  const isNew = id === 'new';
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [thread, setThread] = useState<ConversationDetail | null>(null);
  const [newListing, setNewListing] = useState<ListingResponse['listing'] | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<string>('scam');
  const [details, setDetails] = useState('');
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const loadThread = useCallback(() => api<ConversationDetail>(`/api/conversations/${id}`).then((value) => { setThread(value); refreshCounts(); }), [api, id, refreshCounts]);

  useEffect(() => {
    if (!signedIn) return undefined;
    if (isNew) {
      if (!listingId) return undefined;
      // Already talking about this listing? Open that conversation instead.
      api<{ conversations: ConversationSummary[] }>('/api/conversations').then((payload) => {
        const existing = payload.conversations.find((item) => item.listingId === listingId && item.role === 'buyer');
        if (existing) { router.replace(`/messages/${existing.id}`); return; }
        void fetchJson<ListingResponse>(`/api/listings/${listingId}`).then((value) => setNewListing(value?.listing ?? null));
      }).catch((failure: Error) => setError(failure.message));
      return undefined;
    }
    loadThread().catch((failure: Error) => setError(failure.message));
    const timer = setInterval(() => void loadThread().catch(() => undefined), 10_000);
    return () => clearInterval(timer);
  }, [signedIn, isNew, listingId, api, loadThread]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true); setError('');
    try {
      if (thread) {
        await api(`/api/conversations/${thread.id}/messages`, { method: 'POST', body: { body } });
        setDraft(''); await loadThread();
      } else if (newListing) {
        const payload = await api<{ conversationId: string }>(`/api/listings/${newListing.id}/messages`, { method: 'POST', body: { body } });
        setDraft('');
        router.replace(`/messages/${payload.conversationId}`);
      }
    } catch (failure) { setError((failure as Error).message); } finally { setSending(false); }
  }

  async function setBlocked(blocking: boolean) {
    if (!thread) return;
    try {
      await api(`/api/conversations/${thread.id}/block`, { method: blocking ? 'POST' : 'DELETE' });
      setNotice(blocking ? `${thread.counterpartName} is blocked.` : `${thread.counterpartName} is unblocked.`);
      await loadThread();
    } catch (failure) { setError((failure as Error).message); }
  }
  function toggleBlock() {
    if (!thread) return;
    if (thread.blockedByMe) { void setBlocked(false); return; }
    Alert.alert(`Block ${thread.counterpartName}?`, 'Neither of you will be able to send messages until you unblock them.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => void setBlocked(true) },
    ]);
  }
  async function sendReport() {
    if (!thread) return;
    try {
      await api(`/api/conversations/${thread.id}/report`, { method: 'POST', body: { reason, details } });
      setReporting(false); setDetails('');
      setNotice('Thanks. Katondo’s team will review this conversation. You can also block this person.');
    } catch (failure) { setError((failure as Error).message); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Messages" text="Sign in to message sellers." /></Screen>;
  if (!thread && !newListing) return <Screen>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  const title = thread ? thread.counterpartName : newListing!.sellerName;
  const subtitle = thread ? thread.listingTitle : newListing!.title;
  const link = thread?.listingId ?? newListing?.id;

  return (
    <Screen scroll={false}>
      <View style={{ paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.line }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 18, fontWeight: '800' }}>{title}</Text>
            <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '600' }} numberOfLines={1} onPress={link ? () => go(`/listing/${link}`) : undefined}>{subtitle}</Text>
          </View>
          {thread && <Row style={{ gap: 14 }}><Button label="Report" kind="text" onPress={() => setReporting(!reporting)} /><Button label={thread.blockedByMe ? 'Unblock' : 'Block'} kind="text" onPress={toggleBlock} /></Row>}
        </Row>
      </View>
      <ScrollView ref={scroller} style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 8 }} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })} keyboardShouldPersistTaps="handled">
        {reporting && thread && (
          <View style={{ marginBottom: 12 }}>
            <P style={{ fontWeight: '700' }}>Why are you reporting this conversation?</P>
            {reportReasons.map(([key, label]) => <Choice key={key} selected={reason === key} title={label} onPress={() => setReason(key)} />)}
            <Field label="Anything else we should know? (optional)" multiline maxLength={1000} value={details} onChangeText={setDetails} />
            <P muted small style={{ marginTop: 8 }}>Katondo staff will be able to read this conversation to look into it.</P>
            <Row style={{ marginTop: 10 }}><Button label="Send report" onPress={() => void sendReport()} /><Button label="Cancel" kind="text" onPress={() => setReporting(false)} /></Row>
          </View>
        )}
        {!thread && <Notice><P small>Keep chatting and paying on Katondo. Never send a deposit by mobile money or bank transfer before you’ve seen the item.</P></Notice>}
        {thread?.messages.map((message) => (
          <View key={message.id} style={{ alignItems: message.mine ? 'flex-end' : 'flex-start' }}>
            <View style={{ maxWidth: '82%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomRightRadius: message.mine ? 6 : 18, borderBottomLeftRadius: message.mine ? 18 : 6, backgroundColor: message.mine ? theme.brand : theme.surface, borderWidth: message.mine ? 0 : 1, borderColor: theme.line }}>
              <Text style={{ color: message.mine ? '#fff' : theme.ink, fontSize: 15, lineHeight: 21, fontStyle: message.removed ? 'italic' : 'normal' }}>{message.removed ? 'Message removed by Katondo' : message.body}</Text>
              <Text style={{ color: message.mine ? 'rgba(255,255,255,0.75)' : theme.muted, fontSize: 11, marginTop: 4, alignSelf: 'flex-end' }}>{timeLabel(message.createdAt)}</Text>
            </View>
            {message.flags.map((flag) => <Text key={flag} style={{ color: '#b45309', fontSize: 13, marginTop: 4, maxWidth: '82%' }}>⚠ {messageFlagWarnings[flag]}</Text>)}
          </View>
        ))}
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </ScrollView>
      {thread?.closed
        ? <P muted style={{ padding: 18, paddingBottom: insets.bottom + 18 }}>{thread.blockedByMe ? `You blocked ${thread.counterpartName}. Unblock them to send messages.` : 'You can’t send messages in this conversation.'}</P>
        : (
          <View style={{ padding: 12, paddingBottom: insets.bottom + 12, borderTopWidth: 1, borderTopColor: theme.line, backgroundColor: theme.paper }}>
            {!thread && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 10 }}>
                {quickStarts.map((text) => (
                  <Pressable key={text} accessibilityRole="button" onPress={() => setDraft(text)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface }}>
                    <Text style={{ color: theme.ink, fontSize: 14 }}>{text}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <Row style={{ alignItems: 'flex-end' }}>
              <TextInput value={draft} onChangeText={setDraft} multiline maxLength={messageMaxLength} placeholder="Write a message" placeholderTextColor={theme.muted} accessibilityLabel="Message"
                style={{ flex: 1, minHeight: 46, maxHeight: 130, borderRadius: 23, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink, fontSize: 16, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 }} />
              <Button label="Send" busy={sending} disabled={!draft.trim()} onPress={() => void send()} style={{ minHeight: 46 }} />
            </Row>
          </View>
        )}
    </Screen>
  );
}
