import { Text, View } from 'react-native';
import { useTheme } from './kit';
import { Button, H1, P, go } from './ui';
import { useAuth } from '../lib/auth';

/** Selling mode on an account that owns no shop: says so plainly, and how to fix it. Same words as the website. */
export default function NoShop({ signedInAs }: { signedInAs: string | null }) {
  const { theme } = useTheme();
  const { signOut, signIn } = useAuth();
  return (
    <View style={{ padding: 20, borderRadius: 12, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, gap: 12 }}>
      <H1>This account doesn’t have a shop</H1>
      <Text style={{ color: theme.ink, fontSize: 16, lineHeight: 23 }}>
        {signedInAs ? <>You’re signed in as <Text style={{ fontWeight: '700' }}>{signedInAs}</Text>. </> : null}A shop belongs to one account, so its orders only show when you sign in with that account.
      </Text>
      <Button label="Sign in with my seller account" onPress={() => void signOut().then(() => signIn())} />
      <Button label="Open a shop on this account" kind="quiet" onPress={() => go('/sell')} />
      <P muted small>Use the same way you signed in when you opened the shop: Google and email with password count as different accounts.</P>
    </View>
  );
}
