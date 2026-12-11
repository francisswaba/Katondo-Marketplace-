import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { focusedTypeIds, productTypes, type CatalogueResponse, type FeatureFlags } from '@katondo/contracts';
import { recordConversion, useVariant } from '../../lib/experiments';
import { sellerBand, switchTo } from '../../lib/mode';
import { useAuth } from '../../lib/auth';
import type { SellerOverview } from '@katondo/contracts';
import AccountButton from '../../components/AccountButton';
import ListingTile from '../../components/ListingTile';
import { go } from '../../components/ui';
import { fetchJson } from '../../components/kit';
import {
  BrandMark, PulseRing, ThemeSwitch, TypeArt, apiUrl, photoAt, formatPrice, rounded, useTheme, type Theme,
} from '../../components/kit';

export default function MarketplaceHome() {
  const { theme, isDark } = useTheme();
  const s = styles(theme);
  const [catalogue, setCatalogue] = useState<CatalogueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  // Experiment home_category_choices (Hick's law): 'focused' shows five types and More.
  const typeChoice = useVariant('home_category_choices', { exposeOnRender: true });
  const shownTypes = typeChoice === 'focused' ? productTypes.filter((type) => (focusedTypeIds as readonly string[]).includes(type.id)) : productTypes;
  useEffect(() => { void fetchJson<FeatureFlags>('/api/features').then(setFeatures); }, []);
  const band = sellerBand(isDark);
  const { signedIn, api } = useAuth();
  const [toConfirm, setToConfirm] = useState(0);
  useEffect(() => { if (signedIn) api<SellerOverview>('/api/seller/overview').then((value) => setToConfirm(value.counts.toConfirm)).catch(() => setToConfirm(0)); }, [signedIn, api]);
  const countryName = catalogue?.market.countryName || process.env.EXPO_PUBLIC_DEPLOYMENT_COUNTRY_NAME || 'Zambia';
  const locale = catalogue?.market.locale || process.env.EXPO_PUBLIC_DEFAULT_LOCALE || 'en-ZM';
  const listings = catalogue?.listings ?? [];
  const quick = listings.filter((listing) => listing.displayStyle === 'compact');
  const rest = listings.filter((listing) => listing.displayStyle !== 'compact');

  useEffect(() => {
    fetch(`${apiUrl}/api/catalogue`)
      .then((response) => response.ok ? response.json() as Promise<CatalogueResponse> : Promise.reject())
      .then(setCatalogue)
      .catch(() => setCatalogue(null))
      .finally(() => setLoading(false));
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: theme.paper }}>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.topRow}>
          <View style={s.brandRow}>
            <BrandMark colour={theme.brand} />
            <Text style={s.brand}>katondo</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={toConfirm ? `Sell: ${toConfirm} order to confirm` : 'Sell'} onPress={() => switchTo('selling')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: band.band }}>
              <Text style={{ color: band.on, fontSize: 13, fontWeight: '700' }}>Sell</Text>
              {toConfirm > 0 && <View style={{ minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: band.accent, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: band.onAccent, fontSize: 11, fontWeight: '800' }}>{toConfirm}</Text></View>}
            </Pressable>
            <ThemeSwitch theme={theme} isDark={isDark} />
            <AccountButton theme={theme} isDark={isDark} />
          </View>
        </View>
        <Text style={s.heading}>Buy and sell anything in {countryName}.</Text>
        <View style={s.search}>
          <TextInput value={query} onChangeText={setQuery} placeholder="What are you looking for?" placeholderTextColor={theme.muted} style={s.searchInput}
            returnKeyType="search" onSubmitEditing={() => go(`/browse?q=${encodeURIComponent(query)}`)} />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 16 }}>
          {shownTypes.map((type) => (
            <Pressable key={type.id} accessibilityRole="link" style={s.typeChip} onPress={() => { recordConversion('category_clicked'); go(`/browse?type=${type.id}`); }}>
              <View style={{ width: 26, height: 26, borderRadius: 13, overflow: 'hidden' }}><TypeArt type={type.id} height={26} radius={13} /></View>
              <Text style={s.typeChipText}>{type.label}</Text>
            </Pressable>
          ))}
          {typeChoice === 'focused' && (
            <Pressable accessibilityRole="link" style={s.typeChip} onPress={() => { recordConversion('category_clicked'); go('/browse'); }}>
              <Text style={s.typeChipText}>More types</Text>
            </Pressable>
          )}
        </ScrollView>

        <Pressable accessibilityRole={features?.live || features?.auctions ? 'link' : undefined} disabled={!features?.live && !features?.auctions} onPress={() => go(features?.live ? '/live' : '/auctions')} style={s.live}>
          <View style={{ width: 9, height: 9, alignItems: 'center', justifyContent: 'center' }}><PulseRing size={9} colour={theme.live} /><View style={s.liveDot} /></View>
          <Text style={[s.liveText, { flex: 1 }]}>{features?.live ? 'Live now: watch sellers and bid as it happens.' : features?.auctions ? 'Live auctions: bid before the clock runs out.' : 'Live auctions are on the way.'}</Text>
          {(features?.live || features?.auctions) && <Text style={{ color: theme.live, fontWeight: '800' }}>›</Text>}
        </Pressable>

        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}><Text style={s.sectionTitle}>Newest listings</Text><Text style={s.link} onPress={() => go('/browse')}>See all</Text></View>
        {loading && (
          <View accessibilityRole="progressbar" accessibilityLabel="Loading listings" style={{ alignItems: 'center', marginVertical: 32 }}>
            <BrandMark size={56} colour={theme.brand} live />
          </View>
        )}
        {!loading && !catalogue && <Text style={s.muted}>Listings couldn’t load. Check your connection and try again.</Text>}
        {!loading && catalogue && !listings.length && <Text style={s.muted}>No listings yet. Be the first to sell something.</Text>}

        <View style={s.grid}>
          {rest.map((listing) => <ListingTile key={listing.id} listing={listing} locale={locale} theme={theme} />)}
        </View>

        {quick.length > 0 && (
          <View style={[s.panel, { marginTop: 16 }]}>
            <Text style={[s.sectionTitle, { marginTop: 0, fontSize: 19 }]}>Everyday buys</Text>
            {quick.map((listing) => (
              <Pressable key={listing.id} accessibilityRole="link" onPress={() => router.push(`/listing/${listing.id}`)} style={s.quickRow}>
                <View style={{ width: 48 }}><TypeArt type={listing.productType} height={48} radius={12} uri={photoAt(listing, 0)} /></View>
                <View style={{ flex: 1 }}><Text style={s.title} numberOfLines={1}>{listing.title}</Text><Text style={s.muted}>{listing.sellerName}</Text></View>
                <Text style={s.price}>{formatPrice(listing.priceMinor, listing.currency, locale)}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <Pressable accessibilityRole="link" style={s.sellBand} onPress={() => go('/sell/studio')}>
          <Text style={s.sellTitle}>Your item, shown your way.</Text>
          <Text style={s.sellText}>Pick what you’re selling and how buyers see it.</Text>
          <Text style={s.sellButton}>Open the listing studio</Text>
        </Pressable>

      </ScrollView>
    </View>
  );
}

const styles = (t: Theme) => StyleSheet.create({
  content: { padding: 16, paddingTop: 64, paddingBottom: 48 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { color: t.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.9 },
  heading: { color: t.ink, fontSize: 40, fontWeight: '800', letterSpacing: -1.6, lineHeight: 42, marginTop: 32 },
  search: { marginTop: 24, borderRadius: 12, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line, paddingHorizontal: 16 },
  searchInput: { height: 52, fontSize: 16, color: t.ink },
  typeChip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4, paddingLeft: 4, paddingRight: 16, borderRadius: 12, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line },
  typeChipText: { color: t.ink, fontSize: 14, fontWeight: '500' },
  live: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16, borderRadius: 12, backgroundColor: t.livePale },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: t.live },
  liveText: { color: t.ink, fontSize: 14, fontWeight: '600' },
  sectionTitle: { color: t.ink, fontSize: 24, fontWeight: '700', letterSpacing: -0.6, marginTop: 32, marginBottom: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 24 },
  wide: { width: '100%' },
  half: { width: '48%' },
  panel: { padding: 16, borderRadius: 12, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line },
  spotlight: { padding: 8, borderRadius: 12, backgroundColor: t.feature },
  kicker: { color: '#8fd3b4', fontSize: 13, fontWeight: '600' },
  spotlightTitle: { color: '#eef6f2', fontSize: 23, fontWeight: '700', letterSpacing: -0.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  darkChip: { color: '#eef6f2', fontSize: 13, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  title: { color: t.ink, fontSize: 15, fontWeight: '600', lineHeight: 19 },
  price: { color: t.ink, fontSize: 16, fontWeight: '700', fontFamily: rounded, marginTop: 4 },
  muted: { color: t.muted, fontSize: 13 },
  specRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: t.line },
  specValue: { color: t.ink, fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  videoOverlay: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  quickRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line },
  sellBand: { marginTop: 32, padding: 24, borderRadius: 28, backgroundColor: t.feature },
  sellTitle: { color: '#eef6f2', fontSize: 30, fontWeight: '800', letterSpacing: -1.2, lineHeight: 32 },
  sellText: { color: '#a9c5b7', fontSize: 15, marginTop: 8 },
  sellButton: { alignSelf: 'flex-start', marginTop: 16, paddingHorizontal: 16, paddingVertical: 16, borderRadius: 12, backgroundColor: '#ffffff', color: '#062a1e', fontWeight: '700', overflow: 'hidden' },
  footerLinks: { flexDirection: 'row', gap: 24, marginTop: 32 },
  link: { color: t.brand, fontSize: 14, fontWeight: '600' },
});
