import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AccountButton from './AccountButton';
import { BrandMark, ThemeSwitch, useTheme } from './kit';

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** Page frame: back button (or none on tab screens), theme switch and a scrolling body that stays clear of the keyboard. */
export default function Screen({ children, refreshing, onRefresh, tab, scroll = true }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; tab?: boolean; scroll?: boolean }) {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.paper }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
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
