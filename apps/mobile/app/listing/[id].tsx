import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { getProductType, type FeatureFlags, type ListingResponse, type ShopReviewsResponse } from '@katondo/contracts';
import Screen from '../../components/Screen';
import AddToCart from '../../components/AddToCart';
import SaveButton from '../../components/SaveButton';
import { go } from '../../components/ui';
import Countdown from '../../components/Countdown';
import type { Auction } from '../../lib/auctions';
import { money } from '../../lib/orders';
import { BrandMark, Stars, TypeArt, fetchJson, photoAt, formatPrice, ratingLabel, rounded, useTheme, type Theme } from '../../components/kit';
import { recordConversion } from '../../lib/experiments';

export default function ListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const s = styles(theme);
  const [data, setData] = useState<ListingResponse | null>(null);
  const [reviews, setReviews] = useState<ShopReviewsResponse | null>(null);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [auction, setAuction] = useState<Auction | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [listing, flags] = await Promise.all([
      fetchJson<ListingResponse>(`/api/listings/${encodeURIComponent(String(id))}`),
      fetchJson<FeatureFlags>('/api/features'),
    ]);
    setFeatures(flags);
    setData(listing);
    if (flags?.auctions && listing) { const open = await fetchJson<{ auction: Auction | null }>(`/api/listings/${encodeURIComponent(String(id))}/auction`); setAuction(open?.auction && ['live', 'scheduled'].includes(open.auction.status) ? open.auction : null); }
    setState(listing ? 'ready' : 'missing');
    if (listing) recordConversion('listing_viewed');
    const sellerId = listing?.listing.sellerId;
    setReviews(sellerId ? await fetchJson<ShopReviewsResponse>(`/api/shops/${sellerId}/reviews`) : null);
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  if (state === 'loading') {
    return <Screen><View style={{ alignItems: 'center', marginTop: 80 }} accessibilityLabel="Loading listing"><BrandMark size={56} colour={theme.brand} live /></View></Screen>;
  }
  if (!data) {
    return (
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text style={s.title}>This listing isn’t available.</Text>
        <Text style={[s.muted, { marginTop: 8 }]}>It may have sold or been removed, or your connection dropped. Pull down to try again.</Text>
      </Screen>
    );
  }

  const { listing, market } = data;
  const type = getProductType(listing.productType);
  const details = type.fields.filter((field) => listing.attributes[field.key]);
  const rating = reviews?.enabled && reviews.summary.count > 0 && reviews.summary.average !== null ? reviews.summary : null;

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <TypeArt type={listing.productType} height={340} radius={28} uri={photoAt(listing, 0, 'full')} />
      {listing.displayStyle === 'gallery' && (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
          {[0, 1, 2].map((index) => <View key={index} style={{ flex: 1 }}><TypeArt type={listing.productType} height={70} radius={14} uri={photoAt(listing, index + 1)} /></View>)}
        </View>
      )}

      <Text style={s.category}>{listing.categoryName}</Text>
      <Text style={s.title} accessibilityRole="header">{listing.title}</Text>
      <Text style={s.price}>{formatPrice(listing.priceMinor, listing.currency, market.locale)}</Text>

      <View style={s.facts}>
        {[...details.map((field) => ({ label: field.label, value: listing.attributes[field.key] })),
          { label: 'Condition', value: listing.condition },
          { label: 'Available', value: String(listing.quantity) }].map((fact, index) => (
          <View key={fact.label} style={[s.fact, index % 2 === 1 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.line }]}>
            <Text style={s.muted}>{fact.label}</Text>
            <Text style={s.factValue}>{fact.value}</Text>
          </View>
        ))}
      </View>

      {auction ? (
        <Pressable accessibilityRole="link" onPress={() => go(`/auctions/${auction.id}`)} style={{ marginTop: 16, padding: 16, borderRadius: 12, backgroundColor: theme.livePale, gap: 4 }}>
          <Text style={{ color: theme.live, fontWeight: '800', fontSize: 13 }}>{auction.status === 'live' ? 'LIVE AUCTION' : 'AUCTION SOON'}</Text>
          <Text style={{ color: theme.ink, fontSize: 22, fontWeight: '800', fontFamily: rounded }}>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)} <Text style={{ fontSize: 14, fontWeight: '500', color: theme.muted }}>{auction.currentBidMinor === null ? 'starting bid' : `after ${auction.bidCount} bids`}</Text></Text>
          <Text style={{ color: theme.muted, fontSize: 13 }}>{auction.status === 'live' ? 'Ends in ' : 'Starts in '}<Countdown endsAt={auction.status === 'live' ? auction.endsAt : auction.startsAt} style={{ fontSize: 13 }} /></Text>
          <Text style={{ color: theme.brand, fontWeight: '700', fontSize: 15, marginTop: 4 }}>{auction.status === 'live' ? 'Bid now ›' : 'See the auction ›'}</Text>
        </Pressable>
      ) : features?.checkout
        ? <AddToCart listingId={listing.id} available={listing.quantity} />
        : <Text style={[s.muted, { marginTop: 16 }]}>Ordering opens soon in {market.countryName}.</Text>}
      {features?.messaging && listing.sellerId && (
        <Pressable accessibilityRole="link" onPress={() => go(`/messages/new?listing=${listing.id}`)} style={s.message}>
          <Text style={s.messageText}>Message {listing.sellerName}</Text>
        </Pressable>
      )}
      <View style={{ marginTop: 16 }}><SaveButton kind="listing" id={listing.id} name={listing.title} /></View>
      {features?.checkout && <Text style={[s.muted, { marginTop: 8 }]}>You pay the seller directly when you collect or receive it.</Text>}

      <Text style={s.subheading} accessibilityRole="header">About this item</Text>
      <Text style={s.body}>{listing.description}</Text>

      <Pressable
        accessibilityRole={listing.sellerId ? 'link' : undefined}
        accessibilityLabel={`${listing.sellerName}${rating ? `, ${ratingLabel(rating.average!, rating.count)}` : ''}${listing.sellerId ? ', visit shop' : ''}`}
        disabled={!listing.sellerId}
        onPress={() => listing.sellerId && router.push(`/shop/${listing.sellerId}`)}
        style={s.seller}
      >
        <View style={s.avatar}><Text style={s.avatarText}>{listing.sellerName.slice(0, 1)}</Text></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.sellerName}>{listing.sellerName}</Text>
          {rating && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Stars rating={rating.average!} size={13} theme={theme} />
              <Text style={s.ratingText}>{rating.average!.toFixed(1)} <Text style={s.muted}>({rating.count})</Text></Text>
            </View>
          )}
          {listing.sellerId && <Text style={s.link}>Visit shop</Text>}
        </View>
        {listing.sellerId && <Text style={{ color: theme.muted, fontSize: 24 }}>›</Text>}
      </Pressable>
      {features?.support && (
        <Pressable accessibilityRole="link" hitSlop={8} style={{ alignSelf: 'flex-start', marginTop: 16 }}
          onPress={() => go(`/help/new?category=report_listing&subject=${listing.id}&label=${encodeURIComponent(listing.title)}`)}>
          <Text style={s.report}>Report this listing</Text>
        </Pressable>
      )}
    </Screen>
  );
}

const styles = (t: Theme) => StyleSheet.create({
  category: { color: t.brand, fontSize: 14, fontWeight: '600', marginTop: 24 },
  title: { color: t.ink, fontSize: 32, fontWeight: '800', letterSpacing: -1.1, lineHeight: 35, marginTop: 4 },
  price: { color: t.ink, fontSize: 30, fontWeight: '700', fontFamily: rounded, marginTop: 16 },
  muted: { color: t.muted, fontSize: 13 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 24, borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface, overflow: 'hidden' },
  fact: { width: '50%', padding: 16, gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line, marginTop: -StyleSheet.hairlineWidth },
  factValue: { color: t.ink, fontSize: 15, fontWeight: '600', textTransform: 'capitalize' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 24 },
  buy: { flex: 1, height: 52, borderRadius: 12, backgroundColor: t.brand, alignItems: 'center', justifyContent: 'center' },
  buyText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  message: { height: 50, marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' },
  messageText: { color: t.ink, fontSize: 16, fontWeight: '600' },
  subheading: { color: t.ink, fontSize: 19, fontWeight: '700', marginTop: 32 },
  body: { color: t.muted, fontSize: 16, lineHeight: 24, marginTop: 4 },
  seller: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 24, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface },
  avatar: { width: 46, height: 46, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomRightRadius: 16, borderBottomLeftRadius: 23, backgroundColor: t.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  sellerName: { color: t.ink, fontSize: 16, fontWeight: '700' },
  ratingText: { color: t.ink, fontSize: 13, fontWeight: '600', fontFamily: rounded },
  link: { color: t.brand, fontSize: 13, fontWeight: '600' },
  report: { color: t.muted, fontSize: 13, textDecorationLine: 'underline' },
});
