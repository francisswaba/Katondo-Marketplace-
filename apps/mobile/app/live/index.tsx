import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, Empty, H1, H2, Loading, P, go } from '../../components/ui';
import { shortDate } from '../../lib/orders';

export type LiveStream = {
  id: string; title: string; status: 'waiting' | 'live' | 'ended'; sellerId: string; sellerName: string; startedAt: string | null;
  playbackUrl: string | null; posterUrl: string | null; isRecording: boolean; provider?: string; player?: 'hls' | 'livekit'; auctionId: string | null;
  listings: Array<{ id: string; title: string; priceMinor: number; currency: string; media: Array<{ type: string; url: string; thumbnailUrl?: string | null }> }>;
};

export default function LiveScreen() {
  const { theme } = useTheme();
  const [streams, setStreams] = useState<LiveStream[] | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(() => fetchJson<{ streams: LiveStream[] }>('/api/live').then((payload) => setStreams(payload?.streams ?? null)), []);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 15_000); return () => clearInterval(timer); }, [load]);
  const live = streams?.filter((stream) => stream.status === 'live') ?? [];
  const recorded = streams?.filter((stream) => stream.status !== 'live') ?? [];

  const tile = (stream: LiveStream) => (
    <Pressable key={stream.id} accessibilityRole="link" accessibilityLabel={`${stream.title}, ${stream.sellerName}${stream.status === 'live' ? ', live now' : ''}`} onPress={() => go(`/live/${stream.id}`)} style={{ width: '48%' }}>
      <View style={{ height: 120, borderRadius: 12, overflow: 'hidden', backgroundColor: '#0b1a13' }}>
        {stream.posterUrl && <Image source={{ uri: stream.posterUrl }} style={{ width: '100%', height: '100%' }} />}
        {stream.status === 'live' && <Text style={{ position: 'absolute', left: 8, top: 8, backgroundColor: theme.live, color: '#fff', fontSize: 11, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' }}>LIVE</Text>}
      </View>
      <Text style={{ color: theme.ink, fontWeight: '700', marginTop: 4 }} numberOfLines={2}>{stream.title}</Text>
      <Text style={{ color: theme.muted, fontSize: 12 }}>{stream.sellerName}{stream.status !== 'live' && stream.startedAt ? ` · ${shortDate(stream.startedAt)}` : ''}</Text>
    </Pressable>
  );

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Live</H1>
      <P muted>Sellers showing their items on camera. Bid on pinned auctions while you watch.</P>
      <Button label="See all auctions" kind="text" onPress={() => go('/auctions')} style={{ alignSelf: 'flex-start' }} />
      {streams === undefined && <Loading />}
      {streams === null && <P muted>Live video couldn’t load. Pull down to try again.</P>}
      {streams && !live.length && <Empty title="Nobody is live right now" text="Follow shops you like and we’ll tell you when they go live." />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16, marginTop: 8 }}>{live.map(tile)}</View>
      {recorded.length > 0 && <><H2>Watch again</H2><View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>{recorded.map(tile)}</View></>}
    </Screen>
  );
}
