'use client';

import { useEffect, useState } from 'react';
import { getUserManager, safeReturnPath } from '../../../lib/oidc';

export default function AuthCallbackPage() {
  const [error, setError] = useState('');
  useEffect(() => {
    const manager = getUserManager();
    if (!manager) { setError('Sign-in isn’t set up for this app yet.'); return; }
    manager.signinRedirectCallback()
      .then((user) => {
        const returnTo = user.state && typeof user.state === 'object' && 'returnTo' in user.state ? (user.state as { returnTo?: unknown }).returnTo : null;
        window.location.replace(safeReturnPath(returnTo));
      })
      .catch(() => setError(new URLSearchParams(window.location.search).get('error') === 'access_denied' ? 'Sign-in was cancelled. Try again when you’re ready.' : 'Sign-in didn’t finish. Go back and try again.'));
  }, []);
  return (
    <main className="center-screen" role="status">
      <h1>{error ? 'Sign-in needs attention' : 'Signing you in'}</h1>
      <p className="muted">{error || 'One moment.'}</p>
      {error && <a className="button primary" href="/">Back to the app</a>}
    </main>
  );
}
