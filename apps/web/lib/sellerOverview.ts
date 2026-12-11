'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SellerOverview } from '@katondo/contracts';
import { useSignedInUser } from './useSignedInUser';

/**
 * The signed-in person's shop at a glance (GET /api/seller/overview), shared by the header button,
 * the Seller centre bar and the Today page so a page asks once. `refresh()` after confirming an order.
 */
let cache: { token: string; at: number; value: Promise<SellerOverview | null> } | null = null;
const listeners = new Set<() => void>();

export function forgetSellerOverview() {
  cache = null;
  listeners.forEach((listener) => listener());
}

export function useSellerOverview() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [overview, setOverview] = useState<SellerOverview | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  useEffect(() => {
    if (!checked) return;
    if (!user?.access_token) { setOverview(null); return; }
    if (!cache || cache.token !== user.access_token || Date.now() - cache.at > 30_000) {
      cache = { token: user.access_token, at: Date.now(), value: api<SellerOverview>('/api/seller/overview').catch((failure: Error) => { setError(failure.message); return null; }) };
    }
    let active = true;
    void cache.value.then((value) => { if (active) setOverview(value); });
    return () => { active = false; };
  }, [checked, user, api, tick]);

  const refresh = useCallback(() => forgetSellerOverview(), []);
  return { overview, error, user, checked, api, signIn, refresh };
}
