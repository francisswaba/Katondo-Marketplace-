import type { ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useAuth } from '../lib/auth';
import { BrandMark, rounded, useTheme, webUrl, type Theme } from './kit';

/** Opens a website page (policies, staff tools) inside the app. */
export function openWeb(path: string) {
  void WebBrowser.openBrowserAsync(path.startsWith('http') ? path : `${webUrl}${path}`);
}

export function go(href: string) { router.push(href as Href); }

export function H1({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 32, fontWeight: '800', letterSpacing: -1.1, lineHeight: 35, marginBottom: 6 }}>{children}</Text>;
}
export function H2({ children, style }: { children: ReactNode; style?: object }) {
  const { theme } = useTheme();
  return <Text accessibilityRole="header" style={[{ color: theme.ink, fontSize: 19, fontWeight: '700', marginTop: 24, marginBottom: 10 }, style]}>{children}</Text>;
}
export function P({ children, muted, small, style }: { children: ReactNode; muted?: boolean; small?: boolean; style?: object }) {
  const { theme } = useTheme();
  return <Text style={[{ color: muted ? theme.muted : theme.ink, fontSize: small ? 13 : 15, lineHeight: small ? 18 : 22 }, style]}>{children}</Text>;
}

export function Button({ label, onPress, kind = 'primary', disabled, busy, style, accessibilityLabel }: {
  label: string; onPress: () => void; kind?: 'primary' | 'quiet' | 'danger' | 'text' | 'dangerText'; disabled?: boolean; busy?: boolean; style?: ViewStyle; accessibilityLabel?: string;
}) {
  const { theme, isDark } = useTheme();
  const off = disabled || busy;
  if (kind === 'text' || kind === 'dangerText') {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: off }} disabled={off} onPress={onPress} hitSlop={10} style={[{ paddingVertical: 8, opacity: off ? 0.45 : 1 }, style]}>
        <Text style={{ color: kind === 'dangerText' ? theme.danger : theme.brand, fontSize: 15, fontWeight: '600' }}>{label}</Text>
      </Pressable>
    );
  }
  const fill = kind === 'primary' ? theme.brand : kind === 'danger' ? '#b42318' : theme.surface;
  const onFill = kind === 'quiet' ? theme.ink : kind === 'primary' && isDark ? '#08130e' : '#fff';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: off, busy }} disabled={off} onPress={onPress}
      style={({ pressed }) => [{ minHeight: 50, paddingHorizontal: 20, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: fill, borderWidth: kind === 'quiet' ? 1 : 0, borderColor: theme.line, opacity: off ? 0.5 : pressed ? 0.85 : 1, flexDirection: 'row', gap: 8 }, style]}>
      {busy && <ActivityIndicator color={onFill} />}
      <Text style={{ color: onFill, fontSize: 16, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, style, ...input }: TextInputProps & { label: string; hint?: string; style?: object }) {
  const { theme } = useTheme();
  return (
    <View style={[{ marginTop: 14 }, style]}>
      <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginBottom: 6 }}>{label}</Text>
      <TextInput placeholderTextColor={theme.muted} accessibilityLabel={label} {...input}
        style={{ minHeight: input.multiline ? 110 : 50, borderRadius: 12, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink, fontSize: 16, paddingHorizontal: 14, paddingTop: input.multiline ? 12 : 0, textAlignVertical: input.multiline ? 'top' : 'center' }} />
      {hint && <Text style={{ color: theme.muted, fontSize: 12, marginTop: 4 }}>{hint}</Text>}
    </View>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 10 }}>
      <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: checked ? theme.brand : theme.muted, backgroundColor: checked ? theme.brand : 'transparent', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        {checked && <Text style={{ color: '#fff', fontSize: 15, fontWeight: '800', lineHeight: 17 }}>✓</Text>}
      </View>
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <Text style={{ color: theme.ink, fontSize: 15, lineHeight: 21 }}>{children}</Text> : children}</View>
    </Pressable>
  );
}

export function Toggle({ label, detail, value, onChange }: { label: string; detail?: string; value: boolean; onChange: (value: boolean) => void }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label} onPress={() => onChange(!value)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line }}>
      <View style={{ flex: 1, gap: 2 }}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: '600' }}>{label}</Text>{detail && <Text style={{ color: theme.muted, fontSize: 13 }}>{detail}</Text>}</View>
      <View style={{ width: 50, height: 30, borderRadius: 15, padding: 3, backgroundColor: value ? theme.brand : theme.line, alignItems: value ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff' }} />
      </View>
    </Pressable>
  );
}

export function Choice({ selected, title, detail, onPress }: { selected: boolean; title: string; detail?: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress}
      style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: selected ? theme.brand : theme.line, backgroundColor: theme.surface, marginTop: 8 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? theme.brand : theme.muted, alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        {selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.brand }} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: '700' }}>{title}</Text>{detail && <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>{detail}</Text>}</View>
    </Pressable>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'success' | 'error'; children: ReactNode }) {
  const { theme, isDark } = useTheme();
  const bg = tone === 'success' ? theme.brandPale : tone === 'error' ? (isDark ? '#3a1414' : '#fdecea') : theme.surface;
  const fg = tone === 'error' ? (isDark ? '#ffb4a9' : '#8a1c12') : theme.ink;
  return (
    <View accessibilityRole={tone === 'error' ? 'alert' : undefined} accessibilityLiveRegion="polite" style={{ padding: 14, borderRadius: 12, backgroundColor: bg, borderWidth: tone === 'info' ? 1 : 0, borderColor: theme.line, marginTop: 12 }}>
      {typeof children === 'string' ? <Text style={{ color: fg, fontSize: 14, lineHeight: 20 }}>{children}</Text> : children}
    </View>
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: ReactNode; style?: ViewStyle; onPress?: () => void; accessibilityLabel?: string }) {
  const { theme } = useTheme();
  const base: ViewStyle = { padding: 14, borderRadius: 12, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, marginTop: 10 };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return <Pressable accessibilityRole="link" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [base, style, pressed && { opacity: 0.8 }]}>{children}</Pressable>;
}

export function Row({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>{children}</View>;
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  const { theme } = useTheme();
  return <View style={{ alignItems: 'center', marginTop: 60 }} accessibilityLabel={label}><BrandMark size={52} colour={theme.brand} live /></View>;
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={{ marginTop: 30, gap: 8 }}>
      <Text style={{ fontSize: 22, fontWeight: '800', letterSpacing: -0.6, color: useTheme().theme.ink }}>{title}</Text>
      {text && <P muted>{text}</P>}
      {action && <Button label={action.label} onPress={action.onPress} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
    </View>
  );
}

/** Shown on screens that need an account. */
export function SignInNeeded({ title, text }: { title: string; text: string }) {
  const { signIn, error } = useAuth();
  return (
    <View>
      <H1>{title}</H1>
      <P muted>{text}</P>
      <Button label="Sign in" onPress={() => void signIn()} style={{ marginTop: 18, alignSelf: 'flex-start' }} />
      {error ? <Notice tone="error">{error}</Notice> : null}
    </View>
  );
}

export function Pill({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'good' | 'warn' | 'bad' }) {
  const { theme, isDark } = useTheme();
  const colours = {
    neutral: [theme.line, theme.ink], good: [theme.brandPale, theme.brand],
    warn: [isDark ? '#3a2a0c' : '#fff4d6', isDark ? '#ffd27a' : '#7a5200'], bad: [isDark ? '#3a1414' : '#fdecea', isDark ? '#ffb4a9' : '#8a1c12'],
  }[tone];
  return <Text style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, overflow: 'hidden', backgroundColor: colours[0], color: colours[1], fontSize: 12, fontWeight: '700' }}>{text}</Text>;
}

export function statusTone(status: string): 'neutral' | 'good' | 'warn' | 'bad' {
  return status === 'completed' ? 'good' : status === 'cancelled' || status === 'refunded' ? 'bad' : status === 'pending' ? 'warn' : 'neutral';
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 12 }}>
      {options.map(([key, label]) => {
        const on = key === value;
        return (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(key)}
            style={{ paddingHorizontal: 16, minHeight: 40, justifyContent: 'center', borderRadius: 12, backgroundColor: on ? theme.ink : theme.surface, borderWidth: 1, borderColor: on ? theme.ink : theme.line }}>
            <Text style={{ color: on ? theme.paper : theme.muted, fontWeight: '700', fontSize: 14 }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Stat({ value, label }: { value: string; label: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 140, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, gap: 3 }}>
      <Text style={{ color: theme.ink, fontSize: 20, fontWeight: '800', fontFamily: rounded, letterSpacing: -0.4 }}>{value}</Text>
      <Text style={{ color: theme.muted, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

export function Thumb({ uri, letter, size = 56, theme }: { uri?: string | null; letter: string; size?: number; theme: Theme }) {
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: 12, backgroundColor: theme.line }} accessibilityIgnoresInvertColors />;
  return <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: theme.brandPale, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: theme.brand, fontSize: 20, fontWeight: '800' }}>{letter.slice(0, 1).toUpperCase()}</Text></View>;
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: useTheme().theme.line, marginVertical: 14 }} />;
}

/** A menu row on the "You" screen and elsewhere. */
export function LinkRow({ label, detail, onPress, badge }: { label: string; detail?: string; onPress: () => void; badge?: number }) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={badge ? `${label}, ${badge} new` : label} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flex: 1, gap: 2 }}><Text style={{ color: theme.ink, fontSize: 16, fontWeight: '600' }}>{label}</Text>{detail && <Text style={{ color: theme.muted, fontSize: 13 }}>{detail}</Text>}</View>
      {badge ? <Text style={{ minWidth: 22, paddingHorizontal: 6, height: 22, borderRadius: 11, overflow: 'hidden', backgroundColor: theme.live, color: '#fff', fontSize: 12, fontWeight: '800', textAlign: 'center', lineHeight: 22 }}>{badge}</Text> : null}
      <Text style={{ color: theme.muted, fontSize: 22 }}>›</Text>
    </Pressable>
  );
}
