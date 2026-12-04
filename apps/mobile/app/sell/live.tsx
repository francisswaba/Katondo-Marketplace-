import { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { Listing } from '@katondo/contracts';
import LiveBroadcaster from '../../components/LiveBroadcaster';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, Check, Choice, Field, H1, H2, Loading, Notice, P, Row, SignInNeeded, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import type { Auction } from '../../lib/auctions';

type Session = { id: string; title: string; status: 'waiting' | 'live' | 'ended'; streamKey: string | null; server: string | null; secureServer: string | null; endedReason: string | null };

/** Seller: set up a live video and get the details for a streaming app. */
export default function GoLiveScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [listings, setListings] = useState<Listing[]>([]);
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [auctionId, setAuctionId] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<{ session: Session | null }>('/api/seller/live').then((payload) => setSession(payload.session)).catch((failure: Error) => { setMessage({ tone: 'error', text: failure.message }); setSession(null); }), [api]);
  useEffect(() => {
    if (!signedIn) return undefined;
    void load();
    api<{ listings: Array<Listing & { status: string }> }>('/api/seller/listings').then((payload) => setListings(payload.listings.filter((item) => item.status === 'published'))).catch(() => undefined);
    api<{ auctions: Auction[] }>('/api/seller/auctions').then((payload) => setAuctions(payload.auctions.filter((item) => item.status === 'live' || item.status === 'scheduled'))).catch(() => undefined);
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [signedIn, api, load]);

  async function start() {
    setBusy(true); setMessage(null);
    try { await api('/api/seller/live', { method: 'POST', body: { title, listingIds: picked, auctionId: auctionId || undefined } }); await load(); }
    catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(false); }
  }
  function end() {
    if (!session) return;
    Alert.alert('End your live video?', 'Viewers will see that it has ended.', [{ text: 'Keep going', style: 'cancel' }, { text: 'End', style: 'destructive', onPress: () => { void api(`/api/seller/live/${session.id}/end`, { method: 'POST' }).then(load).catch((failure: Error) => setMessage({ tone: 'error', text: failure.message })); } }]);
  }
  async function copy(value: string, what: string) { await Clipboard.setStringAsync(value); setMessage({ tone: 'success', text: `${what} copied.` }); }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Go live" text="Sign in to go live." /></Screen>;
  if (session === undefined) return <Screen><H1>Go live</H1><Loading /></Screen>;
  const open = session && session.status !== 'ended';
  const phoneUrl = session?.server && session.streamKey ? `${session.server}/${session.streamKey}` : '';

  return (
    <Screen>
      <H1>Go live</H1>
      {!open ? (
        <View>
          <P muted>Show your items on camera. People who follow your shop are told when you go live, and you can pin an auction so viewers bid while they watch.</P>
          {session?.endedReason ? <P muted small style={{ marginTop: 8 }}>Your last live video ended: {session.endedReason}</P> : null}
          <Field label="Title" maxLength={120} value={title} onChangeText={setTitle} placeholder="New stock: Saturday sale" />
          {auctions.length > 0 && <><Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginTop: 16 }}>Pin an auction (optional)</Text><Choice selected={!auctionId} title="None" onPress={() => setAuctionId('')} />{auctions.map((auction) => <Choice key={auction.id} selected={auctionId === auction.id} title={auction.listing.title} onPress={() => setAuctionId(auction.id)} />)}</>}
          {listings.length > 0 && (
            <>
              <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginTop: 16 }}>Items to show beside the video (up to 12)</Text>
              {listings.slice(0, 30).map((listing) => <Check key={listing.id} checked={picked.includes(listing.id)} onChange={(on) => setPicked(on ? (picked.length < 12 ? [...picked, listing.id] : picked) : picked.filter((item) => item !== listing.id))}>{listing.title}</Check>)}
            </>
          )}
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          <Button label={busy ? 'Setting up…' : 'Set up live video'} busy={busy} disabled={title.trim().length < 3} onPress={() => void start()} style={{ marginTop: 16 }} />
        </View>
      ) : (
        <View>
          <Card style={{ backgroundColor: session.status === 'live' ? theme.livePale : theme.surface }}>
            <Text style={{ color: session.status === 'live' ? theme.live : theme.ink, fontWeight: '800', fontSize: 17 }}>{session.status === 'live' ? '● You’re live' : 'Waiting for your video'}</Text>
            <P muted small style={{ marginTop: 4 }}>{session.status === 'live' ? 'Viewers can see you now.' : 'Press Start below; this changes to “live” within a few seconds.'}</P>
            <Button label="Open the viewer page" kind="text" onPress={() => go(`/live/${session.id}`)} style={{ alignSelf: 'flex-start' }} />
          </Card>
          <H2>Stream from this phone</H2>
          <P muted small style={{ marginBottom: 10 }}>Point the camera at your items, then press Start. Stay on Wi-Fi or strong data.</P>
          {phoneUrl ? <LiveBroadcaster url={`${session.secureServer}/${session.streamKey}`} /> : null}
          <H2>Or from a computer (OBS)</H2>
          <P small>Server: {session.secureServer}</P>
          <P small>Stream key: {showKey ? session.streamKey : '••••••••••••••••'}</P>
          <Row style={{ marginTop: 8 }}>
            <Button label={showKey ? 'Hide key' : 'Show key'} kind="text" onPress={() => setShowKey(!showKey)} />
            <Button label="Copy key" kind="text" onPress={() => void copy(session.streamKey ?? '', 'Stream key')} />
          </Row>
          <P muted small style={{ marginTop: 6 }}>Keep the key private: anyone with it can stream as your shop. It stops working when you end this session.</P>
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          <Button label="End live video" kind="danger" onPress={end} style={{ marginTop: 18 }} />
        </View>
      )}
    </Screen>
  );
}
