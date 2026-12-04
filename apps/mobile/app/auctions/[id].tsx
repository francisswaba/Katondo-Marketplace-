import { useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import AuctionBid from '../../components/AuctionBid';
import Screen from '../../components/Screen';
import { TypeArt, photoAt, useTheme } from '../../components/kit';
import { Button, P, go } from '../../components/ui';
import type { AuctionDetail } from '../../lib/auctions';

export default function AuctionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const [detail, setDetail] = useState<AuctionDetail | null>(null);
  const listing = detail?.auction.listing;
  return (
    <Screen>
      {listing && <TypeArt type={listing.productType} height={280} radius={24} uri={photoAt(listing, 0, 'full')} />}
      {listing && <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 28, fontWeight: '800', letterSpacing: -0.9, marginTop: 16 }}>{listing.title}</Text>}
      {detail && <P muted>From <Text style={{ color: theme.brand, fontWeight: '600' }} onPress={() => go(`/shop/${detail.auction.sellerId}`)}>{detail.auction.sellerName}</Text> · {listing?.condition}</P>}
      <AuctionBid auctionId={String(id)} onLoaded={setDetail} />
      {listing && (
        <View style={{ marginTop: 16 }}>
          <Text style={{ color: theme.ink, fontSize: 17, fontWeight: '700' }}>About this item</Text>
          <P muted style={{ marginTop: 4 }}>{listing.description}</P>
          <Button label="See the full listing" kind="text" onPress={() => go(`/listing/${listing.id}`)} style={{ alignSelf: 'flex-start' }} />
        </View>
      )}
    </Screen>
  );
}
