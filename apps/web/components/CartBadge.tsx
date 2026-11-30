'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from '../lib/catalogue';
import { getUserManager, isCurrentUser } from '../lib/oidc';

/** Number of items in the cart, next to the header's Cart link. Updates when the cart changes. */
export default function CartBadge() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let active = true;
    async function check() {
      const user = await getUserManager()?.getUser().catch(() => null);
      if (!user || !isCurrentUser(user)) return;
      const response = await fetch(`${apiUrl}/api/cart/count`, { headers: { Authorization: `Bearer ${user.access_token}` } }).catch(() => null);
      if (!response?.ok || !active) return;
      setCount(((await response.json()) as { count: number }).count);
    }
    void check();
    const onChange = () => { void check(); };
    window.addEventListener('katondo-cart-changed', onChange);
    return () => { active = false; window.removeEventListener('katondo-cart-changed', onChange); };
  }, []);
  if (!count) return null;
  return <span className="unread-badge" aria-label={`${count} in cart`}>{count > 99 ? '99+' : count}</span>;
}
