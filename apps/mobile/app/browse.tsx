import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { productTypes, type CatalogueResponse, type ProductType } from '@katondo/contracts';
import ListingTile from '../components/ListingTile';
import Screen from '../components/Screen';
import { TypeArt, fetchJson, useTheme } from '../components/kit';
import { Empty, H1, Loading, P } from '../components/ui';
import { recordConversion } from '../lib/experiments';

export default function BrowseScreen() {
  const params = useLocalSearchParams<{ q?: string; type?: string; category?: string }>();
  const { theme } = useTheme();
  const [catalogue, setCatalogue] = useState<CatalogueResponse | null | undefined>(undefined);
  const [query, setQuery] = useState(params.q ?? '');
  const [type, setType] = useState<ProductType | null>(productTypes.some((item) => item.id === params.type) ? params.type as ProductType : null);
  const [category, setCategory] = useState<string | null>(params.category ?? null);
  const [refreshing, setRefreshing] = useState(false);

  const load = () => fetchJson<CatalogueResponse>('/api/catalogue').then(setCatalogue);
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (params.q?.trim()) recordConversion('searched'); }, [params.q]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (catalogue?.listings ?? []).filter((listing) => (!type || listing.productType === type)
      && (!category || listing.categoryId === category)
      && (!words || `${listing.title} ${listing.description} ${listing.categoryName} ${listing.sellerName} ${Object.values(listing.attributes).join(' ')}`.toLowerCase().includes(words)));
  }, [catalogue, query, type, category]);

  const chip = (on: boolean) => ({ flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 4, paddingHorizontal: 16, minHeight: 38, borderRadius: 12, borderWidth: 1, borderColor: on ? theme.ink : theme.line, backgroundColor: on ? theme.ink : theme.surface });
  const chipText = (on: boolean) => ({ color: on ? theme.paper : theme.ink, fontSize: 14, fontWeight: '600' as const });

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Browse</H1>
      <View style={{ borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, paddingHorizontal: 16, marginTop: 4 }}>
        <TextInput value={query} onChangeText={setQuery} placeholder="Search cars, phones, chitenge…" placeholderTextColor={theme.muted} accessibilityLabel="Search" returnKeyType="search" onSubmitEditing={() => { if (query.trim()) recordConversion('searched'); }} clearButtonMode="while-editing" style={{ height: 50, fontSize: 16, color: theme.ink }} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 16 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: !type }} style={chip(!type)} onPress={() => setType(null)}><Text style={chipText(!type)}>All</Text></Pressable>
        {productTypes.map((item) => (
          <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: type === item.id }} style={chip(type === item.id)} onPress={() => setType(type === item.id ? null : item.id)}>
            <View style={{ width: 22, height: 22, borderRadius: 11, overflow: 'hidden' }}><TypeArt type={item.id} height={22} radius={11} /></View>
            <Text style={chipText(type === item.id)}>{item.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {catalogue && catalogue.categories.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
          {catalogue.categories.map((item) => (
            <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: category === item.id }} style={chip(category === item.id)} onPress={() => setCategory(category === item.id ? null : item.id)}>
              <Text style={chipText(category === item.id)}>{item.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {catalogue === undefined && <Loading label="Loading listings" />}
      {catalogue === null && <P muted>Listings couldn’t load. Check your connection and pull down to try again.</P>}
      {catalogue && <P muted small style={{ marginBottom: 16 }}>{shown.length} {shown.length === 1 ? 'listing' : 'listings'}</P>}
      {catalogue && !shown.length && <Empty title="Nothing here yet" text={query ? 'Try a shorter search, or another type.' : 'Check another type, or come back soon.'} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 24 }}>
        {shown.map((listing) => <ListingTile key={listing.id} listing={listing} locale={catalogue?.market.locale ?? 'en-ZM'} theme={theme} />)}
      </View>
    </Screen>
  );
}
