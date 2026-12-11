import { useContext, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AccountButton from './AccountButton';
import { BrandMark, ThemeSwitch, useTheme } from './kit';
import { SellingTabContext, sellerBand, switchTo } from '../lib/mode';

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** Page frame: back button (or none on tab screens), theme switch and a scrolling body that stays clear of the keyboard. */
export default function Screen({ children, refreshing, onRefresh, tab: tabProp, scroll = true, seller: sellerProp = false }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; tab?: boolean; scroll?: boolean; seller?: boolean }) {
  const inSellingTabs = useContext(SellingTabContext);
  const seller = sellerProp || inSellingTabs;
  const tab = tabProp || inSellingTabs;
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const band = sellerBand(isDark);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.paper }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {seller ? (
        <View style={[styles.bar, { paddingTop: insets.top + 8, backgroundColor: band.band, borderBottomColor: band.line }]}>
          {tab ? null : (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={8} style={[styles.back, { borderColor: band.line }]}>
              <Text style={{ color: band.on, fontSize: 24, lineHeight: 26, marginTop: -2 }}>‹</Text>
            </Pressable>
          )}
          <View style={[styles.brand, { flex: 1, marginLeft: tab ? 0 : 8 }]} accessibilityRole="header">
            <BrandMark size={22} colour={band.on} />
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: band.accent }}>
              <Text style={{ color: band.onAccent, fontSize: 13, fontWeight: '800' }}>Seller centre</Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={() => switchTo('buying')} hitSlop={6}
            style={{ minHeight: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: band.line, justifyContent: 'center' }}>
            <Text style={{ color: band.on, fontSize: 13, fontWeight: '700' }}>Switch to buying</Text>
          </Pressable>
        </View>
      ) : (
      <View style={[styles.bar, { paddingTop: insets.top + 8, backgroundColor: theme.paper, borderBottomColor: theme.line }]}>
        {tab ? <View style={{ width: 44 }} /> : (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={8}
            style={[styles.back, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text style={{ color: theme.ink, fontSize: 24, lineHeight: 26, marginTop: -2 }}>‹</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="link" accessibilityLabel="Katondo home" onPress={() => router.dismissTo('/')} style={styles.brand}>
          <BrandMark size={22} colour={theme.brand} />
          <Text style={{ color: theme.ink, fontSize: 18, fontWeight: '800', letterSpacing: -0.7 }}>katondo</Text>
        </Pressable>
        <View style={styles.actions}>
          <ThemeSwitch theme={theme} isDark={isDark} />
          <AccountButton theme={theme} isDark={isDark} />
        </View>
      </View>
      )}
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: (tab ? 24 : insets.bottom) + 48 }}
          refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={theme.brand} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : <View style={{ flex: 1 }}>{children}</View>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
