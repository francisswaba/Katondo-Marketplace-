import { Pressable, Text, View } from 'react-native';
import { useSaved } from '../lib/saved';
import { useTheme } from './kit';

export default function SaveButton({ kind, id, name }: { kind: 'listing' | 'shop'; id: string; name: string }) {
  const { theme } = useTheme();
  const { on, busy, error, toggle } = useSaved(kind, id);
  const label = kind === 'listing' ? (on ? 'Saved' : 'Save') : (on ? 'Following' : 'Follow shop');
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: on, busy }} accessibilityLabel={kind === 'listing' ? `${on ? 'Remove' : 'Save'} ${name}` : `${on ? 'Unfollow' : 'Follow'} ${name}`}
        disabled={busy} onPress={() => void toggle()}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: on ? theme.brand : theme.line, backgroundColor: theme.surface, alignSelf: 'flex-start', opacity: busy ? 0.6 : 1 }}>
        <Text style={{ color: on ? theme.brand : theme.ink, fontSize: 18, lineHeight: 20 }}>{kind === 'listing' ? (on ? '♥' : '♡') : (on ? '✓' : '+')}</Text>
        <Text style={{ color: on ? theme.brand : theme.ink, fontSize: 15, fontWeight: '700' }}>{label}</Text>
      </Pressable>
      {error ? <Text style={{ color: theme.danger, fontSize: 13, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}
