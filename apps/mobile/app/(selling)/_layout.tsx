import { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { Text, View } from 'react-native';
import type { SellerOverview } from '@katondo/contracts';
import { useTheme } from '../../components/kit';
import { useAuth } from '../../lib/auth';
import { SellingTabContext, sellerBand } from '../../lib/mode';
import { SellerOverviewContext } from '../../lib/sellerOverview';

/** Drawn icons in the same style as the buying tabs, so the app needs no icon font. */
function Icon({ name, colour }: { name: 'today' | 'orders' | 'add' | 'listings' | 'you'; colour: string }) {
  const line = { borderColor: colour, borderWidth: 2 };
  if (name === 'today') return <View style={{ width: 22, height: 20, alignItems: 'center' }}><View style={{ width: 14, height: 14, transform: [{ rotate: '45deg' }], borderLeftWidth: 2, borderTopWidth: 2, borderColor: colour, marginTop: 2 }} /><View style={{ position: 'absolute', bottom: 0, width: 16, height: 11, ...line, borderTopWidth: 0, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }} /></View>;
  if (name === 'orders') return <View style={{ width: 18, height: 22, borderRadius: 3, ...line, paddingTop: 4, alignItems: 'center', gap: 3 }}><View style={{ width: 8, height: 2, backgroundColor: colour }} /><View style={{ width: 8, height: 2, backgroundColor: colour }} /></View>;
  if (name === 'add') return <View style={{ width: 40, height: 28, borderRadius: 9, backgroundColor: '#34c48d', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#062a1e', fontSize: 22, fontWeight: '800', lineHeight: 24 }}>+</Text></View>;
  if (name === 'listings') return <View style={{ width: 20, height: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>{[0, 1, 2, 3].map((index) => <View key={index} style={{ width: 9, height: 9, borderRadius: 2, ...line }} />)}</View>;
  return <View style={{ alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, ...line }} /><View style={{ width: 18, height: 8, marginTop: 2, borderTopLeftRadius: 9, borderTopRightRadius: 9, ...line, borderBottomWidth: 0 }} /></View>;
}

/** Selling mode: its own dark green tabs, so it never looks like the shop front. */
export default function SellingLayout() {
  const { isDark } = useTheme();
  const { signedIn, api } = useAuth();
  const band = sellerBand(isDark);
  const [overview, setOverview] = useState<SellerOverview | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!signedIn) { setOverview(null); return; }
    api<SellerOverview>('/api/seller/overview').then(setOverview).catch(() => setOverview(null));
  }, [signedIn, api, tick]);
  const toConfirm = overview?.counts.toConfirm ?? 0;
  return (
    <SellingTabContext.Provider value>
      <SellerOverviewContext.Provider value={{ overview, refresh: () => setTick((value) => value + 1) }}>
        <Tabs screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: '#ffffff',
          tabBarInactiveTintColor: band.muted,
          tabBarStyle: { backgroundColor: band.band, borderTopColor: band.line },
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
          tabBarBadgeStyle: { backgroundColor: band.accent, color: band.onAccent, fontSize: 11, fontWeight: '800' },
        }}>
          <Tabs.Screen name="today" options={{ title: 'Today', tabBarIcon: ({ color }) => <Icon name="today" colour={String(color)} /> }} />
          <Tabs.Screen name="sales" options={{ title: 'Orders', tabBarBadge: toConfirm > 0 ? toConfirm : undefined, tabBarIcon: ({ color }) => <Icon name="orders" colour={String(color)} /> }} />
          <Tabs.Screen name="add-item" options={{ title: 'Add item', tabBarIcon: ({ color }) => <Icon name="add" colour={String(color)} /> }} />
          <Tabs.Screen name="my-listings" options={{ title: 'Listings', tabBarIcon: ({ color }) => <Icon name="listings" colour={String(color)} /> }} />
          <Tabs.Screen name="seller-you" options={{ title: 'You', tabBarIcon: ({ color }) => <Icon name="you" colour={String(color)} /> }} />
        </Tabs>
      </SellerOverviewContext.Provider>
    </SellingTabContext.Provider>
  );
}
