import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import AuctionBid from '../../components/AuctionBid';
import SaveButton from '../../components/SaveButton';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, H1, Loading, P, go } from '../../components/ui';
import { money } from '../../lib/orders';
import type { LiveStream } from './index';

function Player({ src, live }: { src: string; live: boolean }) {
  const player = useVideoPlayer(src, (instance) => { instance.loop = false; instance.play(); });
  return (
    <View style={{ aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' }}>
      <VideoView player={player} style={{ width: '100%', height: '100%' }} nativeControls fullscreenOptions={{ enable: true }} contentFit="contain" />
      {live && <Text style={{ position: 'absolute', left: 10, top: 10, backgroundColor: '#f2631c', color: '#fff', fontSize: 12, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' }}>LIVE</Text>}
    </View>
  );
}

export default function WatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const [stream, setStream] = useState<LiveStream | null | undefined>(undefined);
  useEffect(() => {
    const load = () => fetchJson<{ stream: LiveStream }>(`/api/live/${encodeURIComponent(String(id))}`).then((payload) => setStream(payload?.stream ?? null));
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [id]);

  if (stream === undefined) return <Screen><Loading /></Screen>;
  if (!stream) return <Screen><H1>This video isn’t available</H1><P muted>It may have ended or been removed.</P></Screen>;

  return (
    <Screen>
      {stream.player === 'livekit' && stream.status === 'live'
        ? <View style={{ aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: '#0b1a13', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}><Text style={{ color: '#e9f2ed', textAlign: 'center' }}>{stream.sellerName} is live. Watch in your browser.</Text><Button label="Watch live" onPress={() => go(`/live/${stream.id}`)} /></View>
        : stream.playbackUrl ? <Player key={stream.playbackUrl} src={stream.playbackUrl} live={stream.status === 'live'} />
        : <View style={{ aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: '#0b1a13', alignItems: 'center', justifyContent: 'center', padding: 24 }}><Text style={{ color: '#e9f2ed', textAlign: 'center' }}>{stream.status === 'waiting' ? `${stream.sellerName} hasn’t started yet. This updates by itself.` : 'This video has ended.'}</Text></View>}
      <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 24, fontWeight: '800', letterSpacing: -0.7, marginTop: 16 }}>{stream.title}</Text>
      <P muted><Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => go(`/shop/${stream.sellerId}`)}>{stream.sellerName}</Text>{stream.status === 'ended' ? ' · recorded' : ''}</P>
      <View style={{ marginTop: 8 }}><SaveButton kind="shop" id={stream.sellerId} name={stream.sellerName} /></View>
      {stream.auctionId && (
        <View style={{ marginTop: 16 }}>
          <Text style={{ color: theme.live, fontWeight: '800', fontSize: 13 }}>PINNED AUCTION</Text>
          <AuctionBid auctionId={stream.auctionId} compact />
        </View>
      )}
      {stream.listings.length > 0 && (
        <View style={{ marginTop: 24 }}>
          <Text style={{ color: theme.ink, fontSize: 17, fontWeight: '700', marginBottom: 8 }}>In this video</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {stream.listings.map((listing) => {
              const image = listing.media.find((item) => item.type === 'image');
              return (
                <Pressable key={listing.id} accessibilityRole="link" onPress={() => go(`/listing/${listing.id}`)} style={{ width: 130 }}>
                  {image ? <Image source={{ uri: image.thumbnailUrl ?? image.url }} style={{ width: 130, height: 130, borderRadius: 12 }} /> : <View style={{ width: 130, height: 130, borderRadius: 12, backgroundColor: theme.brandPale, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: theme.brand, fontWeight: '800', fontSize: 24 }}>{listing.title.slice(0, 1)}</Text></View>}
                  <Text style={{ color: theme.ink, fontWeight: '600', marginTop: 4 }} numberOfLines={2}>{listing.title}</Text>
                  <Text style={{ color: theme.ink, fontWeight: '800' }}>{money(listing.priceMinor, listing.currency)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
    </Screen>
  );
}
