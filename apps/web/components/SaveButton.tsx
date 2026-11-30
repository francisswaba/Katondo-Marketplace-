'use client';

import { useEffect, useState } from 'react';
import { useSignedInUser } from '../lib/useSignedInUser';

let savedIds: Promise<{ listingIds: string[]; sellerIds: string[] }> | null = null;

/** Heart for saving an item, or "Follow" for a shop. Signing in comes first. */
export default function SaveButton({ kind, id, returnTo }: { kind: 'listing' | 'shop'; id: string; returnTo: string }) {
  const { user, checked, api, signIn } = useSignedInUser();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    savedIds ??= api<{ listingIds: string[]; sellerIds: string[] }>('/api/saved/ids').catch(() => ({ listingIds: [], sellerIds: [] }));
    void savedIds.then((ids) => setOn((kind === 'listing' ? ids.listingIds : ids.sellerIds).includes(id)));
  }, [user, api, kind, id]);

  async function toggle() {
    if (!user) { await signIn(returnTo); return; }
    setBusy(true); setError('');
    try {
      const path = kind === 'listing' ? `/api/saved/listings/${id}` : `/api/saved/shops/${id}`;
      await api(path, { method: on ? 'DELETE' : 'PUT' });
      setOn(!on);
      savedIds = null;
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  const label = kind === 'listing' ? (on ? 'Saved' : 'Save') : (on ? 'Following' : 'Follow shop');
  return (
    <>
      <button type="button" className={`save-button${on ? ' is-on' : ''}`} aria-pressed={on} disabled={busy || !checked} onClick={toggle}>
        {kind === 'listing' && <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" /></svg>}
        {label}
      </button>
      {error && <span className="save-error" role="alert">{error}</span>}
    </>
  );
}
