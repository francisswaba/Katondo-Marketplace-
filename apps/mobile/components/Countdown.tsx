import { useEffect, useState } from 'react';
import { Text, type TextStyle } from 'react-native';
import { timeLeft } from '../lib/auctions';
import { useTheme } from './kit';

/** Time left until `endsAt`, corrected for the gap between the phone's clock and the server's. */
export default function Countdown({ endsAt, offsetMs = 0, style }: { endsAt: string; offsetMs?: number; style?: TextStyle }) {
  const { theme } = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const left = new Date(endsAt).getTime() - (now + offsetMs);
  return <Text style={[{ color: left < 120_000 ? theme.live : theme.ink, fontVariant: ['tabular-nums'], fontWeight: '800' }, style]}>{timeLeft(left)}</Text>;
}
