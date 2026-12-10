'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { Api } from '../lib/dispatch';

const webUrl = (process.env.NEXT_PUBLIC_WEB_URL || 'https://katondo.netlify.app').replace(/\/$/, '');

/** Drivers aren't staff, so like customers they confirm they are 18+ and accept the current notice and terms once per version. */
export function PolicyGate({ api, signOut }: { api: Api; signOut: () => void }) {
  const [version, setVersion] = useState<string | null>(null);
  const [adult, setAdult] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ account: { policiesRequired?: boolean; policyVersion?: string | null } }>('/api/account/settings')
      .then(({ account }) => setVersion(account.policiesRequired && account.policyVersion ? account.policyVersion : null))
      .catch(() => undefined);
  }, [api]);
  if (!version) return null;

  async function accept(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      await api('/api/account/accept-policies', { method: 'POST', body: { confirmAdult: adult, acceptPolicies: accepted, version } });
      window.location.reload();
    } catch (failure) { setError((failure as Error).message); setSaving(false); }
  }

  return (
    <div className="gate" role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <form className="gate-card" onSubmit={(event) => void accept(event)}>
        <h2 id="gate-title">Before you start</h2>
        <p className="muted">Katondo is for people aged 18 and over. Please confirm your age and read how we handle your information and what we expect from everyone on Katondo.</p>
        <label className="check"><input type="checkbox" checked={adult} onChange={(event) => setAdult(event.target.checked)} /><span>I’m 18 or over</span></label>
        <label className="check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /><span>I accept Katondo’s <a href={`${webUrl}/terms`} target="_blank" rel="noreferrer">Terms of use</a> and have read the <a href={`${webUrl}/privacy`} target="_blank" rel="noreferrer">Privacy notice</a></span></label>
        {error && <p className="message" role="alert">{error}</p>}
        <div className="row"><button className="button primary" type="submit" disabled={saving || !adult || !accepted}>{saving ? 'Saving…' : 'Continue'}</button><button className="button" type="button" onClick={signOut}>Sign out</button></div>
      </form>
    </div>
  );
}
