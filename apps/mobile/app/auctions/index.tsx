import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Countdown from '../../components/Countdown';
import Screen from '../../components/Screen';
import { TypeArt, fetchJson, photoAt, rounded, useTheme } from '../../components/kit';
import { Empty, H1, Loading, P, Tabs, go } from '../../components/ui';
import { outcomeText, type Auction } from '../../lib/auctions';
import { money } from '../../lib/orders';

type View_ = 'live' | 'upcoming' | 'ended';

export default function AuctionsScreen() {
  const { theme } = useTheme();
  const [view, setView] = useState<View_>('live');
  const [data, setData] = useState<{ auctions: Auction[]; offset: number } | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    const payload = await fetchJson<{ auctions: Auction[]; serverTime: string }>(`/api/auctions?view=${view}`);
    setData(payload ? { auctions: payload.auctions, offset: new Date(payload.serverTime).getTime() - Date.now() } : null);
  }, [view]);
  useEffect(() => { setData(undefined); void load(); const timer = setInterval(() => void load(), 10_000); return () => clearInterval(timer); }, [load]);

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Auctions</H1>
      <P muted>The highest bid when the clock runs out wins. A bid in the last two minutes adds two more.</P>
      <Tabs value={view} onChange={setView} options={[['live', 'Live now'], ['upcoming', 'Starting soon'], ['ended', 'Just ended']]} />
      {data === undefined && <Loading />}
      {data === null && <P muted>Auctions couldn’t load. Pull down to try again.</P>}
      {data && !data.auctions.length && <Empty title={view === 'live' ? 'No auctions running' : view === 'upcoming' ? 'Nothing scheduled' : 'None this week'} text="Follow shops you like and we’ll tell you when they start one." />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 22 }}>
        {data?.auctions.map((auction) => (
          <Pressable key={auction.id} accessibilityRole="link" accessibilityLabel={`${auction.listing.title}, ${money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)}`} onPress={() => go(`/auctions/${auction.id}`)} style={{ width: '48%' }}>
            <View>
              <TypeArt type={auction.listing.productType} height={150} radius={18} uri={photoAt(auction.listing, 0)} />
              {auction.status === 'live' && <Text style={{ position: 'absolute', left: 8, top: 8, backgroundColor: theme.live, color: '#fff', fontSize: 11, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' }}>LIVE</Text>}
            </View>
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: '600', marginTop: 8 }} numberOfLines={2}>{auction.listing.title}</Text>
            <Text style={{ color: theme.ink, fontSize: 17, fontWeight: '800', fontFamily: rounded, marginTop: 2 }}>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)}</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
              <Text style={{ color: theme.muted, fontSize: 12 }}>{auction.bidCount} bid{auction.bidCount === 1 ? '' : 's'}</Text>
              {auction.status === 'live' ? <Countdown endsAt={auction.endsAt} offsetMs={data.offset} style={{ fontSize: 13 }} />
                : auction.status === 'scheduled' ? <Countdown endsAt={auction.startsAt} offsetMs={data.offset} style={{ fontSize: 13 }} />
                  : <Text style={{ color: theme.muted, fontSize: 12 }}>{outcomeText(auction)}</Text>}
            </View>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
