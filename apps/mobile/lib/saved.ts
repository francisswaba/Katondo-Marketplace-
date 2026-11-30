import { useEffect, useState } from 'react';
import { useAuth } from './auth';

type Ids = { listingIds: string[]; sellerIds: string[] };
let cache: Promise<Ids> | null = null;
let cacheToken = '';
const listeners = new Set<() => void>();

/** Whether a listing is saved or a shop is followed, with a toggle. Shared across screens. */
export function useSaved(kind: 'listing' | 'shop', id: string) {
  const { signedIn, api, signIn } = useAuth();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!signedIn) { setOn(false); return; }
    const load = () => {
      if (!cache || cacheToken !== 'in') { cache = api<Ids>('/api/saved/ids').catch(() => ({ listingIds: [], sellerIds: [] })); cacheToken = 'in'; }
      void cache.then((ids) => setOn((kind === 'listing' ? ids.listingIds : ids.sellerIds).includes(id)));
    };
    load();
    listeners.add(load);
    return () => { listeners.delete(load); };
  }, [signedIn, api, kind, id]);

  async function toggle() {
    if (!signedIn) { await signIn(); return; }
    setBusy(true); setError('');
    const path = kind === 'listing' ? `/api/saved/listings/${id}` : `/api/saved/shops/${id}`;
    try {
      await api(path, { method: on ? 'DELETE' : 'PUT' });
      setOn(!on);
      cache = null;
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  return { on, busy, error, toggle };
}

export function forgetSaved() { cache = null; listeners.forEach((listener) => listener()); }
