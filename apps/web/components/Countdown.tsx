'use client';

import { useEffect, useState } from 'react';
import { timeLeft } from '../lib/auctions';

/** Time left until `endsAt`, corrected for the difference between this device's clock and the server's. */
export default function Countdown({ endsAt, offsetMs = 0, className }: { endsAt: string; offsetMs?: number; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const left = new Date(endsAt).getTime() - (now + offsetMs);
  return <span className={`${className ?? ''}${left < 120_000 ? ' is-urgent' : ''}`} suppressHydrationWarning>{timeLeft(left)}</span>;
}
