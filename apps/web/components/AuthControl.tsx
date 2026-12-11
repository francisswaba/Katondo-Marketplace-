'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { getUserManager } from '../lib/oidc';
import { useSignedInUser } from '../lib/useSignedInUser';

/**
 * Sign in and sign out, always in the header (on phones too).
 * Signed out: a "Sign in" button. Signed in: a round button with the person's initial that opens their menu,
 * with "Sign out" at the bottom. Closes on Escape or an outside click and returns focus to the button.
 */
export default function AuthControl({ support }: { support: boolean }) {
  const { user, checked, signIn, signInAvailable } = useSignedInUser();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [selling, setSelling] = useState(false);
  useEffect(() => { setSelling(window.location.pathname.startsWith('/sell')); }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Keep the space while we check, so the header doesn't jump.
  if (!checked) return <span className="auth-slot" aria-hidden="true" />;
  if (!user) {
    // Without sign-in switched on, the header still points to the account page rather than showing nothing.
    return signInAvailable
      ? <button type="button" className="button-primary auth-signin button-reset" onClick={() => void signIn(`${window.location.pathname}${window.location.search}`)}>Sign in</button>
      : <Link className="button-primary auth-signin" href="/account">Sign in</Link>;
  }

  const name = String(user.profile?.name ?? user.profile?.given_name ?? '').trim();
  const email = String(user.profile?.email ?? '').trim();
  const initial = (name || email || 'K').charAt(0).toUpperCase();
  return (
    <div className="menu auth-menu" ref={root}>
      <button ref={button} type="button" className="auth-avatar" aria-label="Your account" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>{initial}</button>
      <div id={id} className="menu-panel" data-open={open} hidden={!open}>
        <div className="menu-who"><strong>{name || 'Your account'}</strong>{email && <small>{email}</small>}</div>
        <div className="mode-switch" role="group" aria-label="I’m here to">
          <a href="/" aria-current={selling ? undefined : 'true'}>Buying</a>
          <a href="/sell" aria-current={selling ? 'true' : undefined}>Selling</a>
        </div>
        {selling ? <>
          <Link href="/sell/orders">Shop orders</Link>
          <Link href="/sell/listings">Your listings</Link>
        </> : <>
          <Link href="/orders">Your purchases</Link>
          <Link href="/saved">Saved items</Link>
        </>}
        <Link href="/account">Account settings</Link>
        {support && <Link href="/help">Help and complaints</Link>}
        <button type="button" className="menu-signout" onClick={() => void getUserManager()?.signoutRedirect()}>Sign out</button>
      </div>
    </div>
  );
}
