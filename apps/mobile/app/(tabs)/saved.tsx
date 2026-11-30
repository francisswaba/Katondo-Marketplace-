import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { Listing } from '@katondo/contracts';
import ListingTile from '../../components/ListingTile';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Card, Empty, H1, Loading, Notice, P, SignInNeeded, Tabs, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money } from '../../lib/orders';
import { forgetSaved } from '../../lib/saved';

type Saved = {
  listings: Array<{ listing: Listing; available: boolean; savedAt: string; priceWhenSavedMinor: number }>;
  shops: Array<{ sellerId: string; name: string; tagline: string | null; listingCount: number; followedAt: string }>;
};

export default function SavedScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api, refreshCounts } = useAuth();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [tab, setTab] = useState<'items' | 'shops'>('items');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<Saved>('/api/saved').then(setSaved).catch((failure: Error) => setError(failure.message)), [api]);
  useFocusEffect(useCallback(() => { if (signedIn) void load(); }, [signedIn, load]));

  async function unsave(listingId: string) {
    await api(`/api/saved/listings/${listingId}`, { method: 'DELETE' }).catch(() => undefined);
    setSaved((current) => current && { ...current, listings: current.listings.filter((item) => item.listing.id !== listingId) });
    forgetSaved();
  }
  async function moveToCart(listingId: string) {
    setError('');
    try {
      await api(`/api/cart/items/${listingId}`, { method: 'PUT', body: { quantity: 1 } });
      await unsave(listingId);
      refreshCounts();
    } catch (failure) { setError((failure as Error).message); }
  }
  async function unfollow(sellerId: string) {
    await api(`/api/saved/shops/${sellerId}`, { method: 'DELETE' }).catch(() => undefined);
    setSaved((current) => current && { ...current, shops: current.shops.filter((shop) => shop.sellerId !== sellerId) });
    forgetSaved();
  }

  if (ready && !signedIn) return <Screen tab><SignInNeeded title="Saved" text="Sign in to save items for later and follow shops you like. We’ll email you when a saved item gets cheaper or is back in stock." /></Screen>;

  return (
    <Screen tab refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}>
      <H1>Saved</H1>
      {!saved && !error && <Loading />}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {saved && (
        <>
          <Tabs value={tab} onChange={setTab} options={[['items', `Items (${saved.listings.length})`], ['shops', `Shops you follow (${saved.shops.length})`]]} />
          {tab === 'items' && (
            <>
              {!saved.listings.length && <Empty title="Nothing saved yet" text="Tap Save on anything you like to keep it here." action={{ label: 'Browse Katondo', onPress: () => go('/browse') }} />}
              {saved.listings.length > 0 && <P muted small style={{ marginBottom: 12 }}>We’ll email you if a saved item gets cheaper or comes back in stock. You can turn that off in settings.</P>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 26 }}>
                {saved.listings.map(({ listing, available, priceWhenSavedMinor }) => (
                  <View key={listing.id} style={{ width: '48%', opacity: available ? 1 : 0.6 }}>
                    <ListingTile listing={{ ...listing, displayStyle: 'classic' }} locale="en-ZM" theme={theme} full />
                    {!available && <Text style={{ color: theme.muted, fontSize: 13, fontWeight: '700', marginTop: 4 }}>Not available right now</Text>}
                    {available && listing.priceMinor < priceWhenSavedMinor && <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700', marginTop: 4 }}>Now {money(listing.priceMinor, listing.currency)}, was {money(priceWhenSavedMinor, listing.currency)}</Text>}
                    {available && <Button label="Move to cart" kind="quiet" onPress={() => void moveToCart(listing.id)} style={{ marginTop: 8, minHeight: 42 }} />}
                    <Button label="Remove" kind="text" onPress={() => void unsave(listing.id)} style={{ alignSelf: 'center' }} />
                  </View>
                ))}
              </View>
            </>
          )}
          {tab === 'shops' && (
            <>
              {!saved.shops.length && <Empty title="No shops yet" text="Follow a shop from its page to find it here quickly." />}
              {saved.shops.map((shop) => (
                <Card key={shop.sellerId} onPress={() => go(`/shop/${shop.sellerId}`)} accessibilityLabel={`${shop.name}, ${shop.listingCount} listings`}>
                  <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700' }}>{shop.name}</Text>
                  <P muted small>{shop.tagline || `${shop.listingCount} ${shop.listingCount === 1 ? 'listing' : 'listings'}`}</P>
                  <Button label="Unfollow" kind="text" onPress={() => void unfollow(shop.sellerId)} style={{ alignSelf: 'flex-start' }} />
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </Screen>
  );
}
