'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from '../lib/catalogue';
import { getUserManager, isCurrentUser } from '../lib/oidc';

/** Bell in the header with the number of unread notifications. */
export default function NotificationsBell() {
  const [count, setCount] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    let active = true;
    async function check() {
      const user = await getUserManager()?.getUser().catch(() => null);
      if (!user || !isCurrentUser(user)) return;
      setSignedIn(true);
      const response = await fetch(`${apiUrl}/api/notifications/unread`, { headers: { Authorization: `Bearer ${user.access_token}` } }).catch(() => null);
      if (response?.ok && active) setCount(((await response.json()) as { unread: number }).unread);
    }
    void check();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void check(); }, 60_000);
    const onRead = () => { void check(); };
    window.addEventListener('katondo-notifications-read', onRead);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('katondo-notifications-read', onRead); };
  }, []);
  if (!signedIn) return null;
  return (
    <a href="/notifications" className="header-bell" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}>
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4Zm4 3a2 2 0 0 0 4 0" /></svg>
      {count > 0 && <span className="unread-badge">{count > 99 ? '99+' : count}</span>}
    </a>
  );
}
