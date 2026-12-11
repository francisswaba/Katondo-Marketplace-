import { useEffect } from 'react';
import { Tabs, router } from 'expo-router';
import { savedMode } from '../../lib/mode';
import { Text, View } from 'react-native';
import { useAuth } from '../../lib/auth';
import { useTheme } from '../../components/kit';

/** Simple drawn icons, so the app needs no icon font. */
function Icon({ name, colour }: { name: 'home' | 'saved' | 'messages' | 'cart' | 'you'; colour: string }) {
  const line = { borderColor: colour, borderWidth: 2 };
  if (name === 'home') return <View style={{ width: 22, height: 20, alignItems: 'center' }}><View style={{ width: 14, height: 14, transform: [{ rotate: '45deg' }], borderLeftWidth: 2, borderTopWidth: 2, borderColor: colour, marginTop: 2 }} /><View style={{ position: 'absolute', bottom: 0, width: 16, height: 11, ...line, borderTopWidth: 0, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }} /></View>;
  if (name === 'saved') return <Text style={{ color: colour, fontSize: 21, lineHeight: 24 }}>♡</Text>;
  if (name === 'messages') return <View style={{ width: 22, height: 18, borderRadius: 7, ...line }}><View style={{ position: 'absolute', left: 3, bottom: -6, width: 7, height: 7, backgroundColor: colour, transform: [{ rotate: '45deg' }] }} /></View>;
  if (name === 'cart') return <View style={{ width: 22, height: 20, alignItems: 'center' }}><View style={{ width: 18, height: 13, marginTop: 1, ...line, borderTopWidth: 0, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 }} /><View style={{ position: 'absolute', top: 0, width: 22, height: 2, backgroundColor: colour }} /><View style={{ flexDirection: 'row', gap: 4, marginTop: 1 }}><View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colour }} /><View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colour }} /></View></View>;
  return <View style={{ alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, ...line }} /><View style={{ width: 18, height: 8, marginTop: 2, borderTopLeftRadius: 9, borderTopRightRadius: 9, ...line, borderBottomWidth: 0 }} /></View>;
}

let checkedSavedMode = false;

export default function TabsLayout() {
  // A seller who left the app in the Seller centre comes back to it (once per app start).
  useEffect(() => {
    if (checkedSavedMode) return;
    checkedSavedMode = true;
    void savedMode().then((mode) => { if (mode === 'selling') router.replace('/today'); });
  }, []);
  const { theme } = useTheme();
  const { counts } = useAuth();
  const badge = (value: number) => (value > 0 ? (value > 99 ? '99+' : value) : undefined);
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: theme.brand,
      tabBarInactiveTintColor: theme.muted,
      tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.line },
      tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      tabBarBadgeStyle: { backgroundColor: theme.live, color: '#fff', fontSize: 11 },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color }) => <Icon name="home" colour={String(color)} /> }} />
      <Tabs.Screen name="saved" options={{ title: 'Saved', tabBarIcon: ({ color }) => <Icon name="saved" colour={String(color)} /> }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarBadge: badge(counts.unread), tabBarIcon: ({ color }) => <Icon name="messages" colour={String(color)} /> }} />
      <Tabs.Screen name="cart" options={{ title: 'Cart', tabBarBadge: badge(counts.cart), tabBarIcon: ({ color }) => <Icon name="cart" colour={String(color)} /> }} />
      <Tabs.Screen name="you" options={{ title: 'You', tabBarIcon: ({ color }) => <Icon name="you" colour={String(color)} /> }} />
    </Tabs>
  );
}
