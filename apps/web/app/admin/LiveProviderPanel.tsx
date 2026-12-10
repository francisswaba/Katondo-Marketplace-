'use client';

import { useCallback, useEffect, useState } from 'react';
import { dateTime } from '../../lib/orders';

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
type Provider = { id: string; label: string; summary: string; configured: boolean; features: { rtmp: boolean; browser: boolean; recording: boolean; simulcast: boolean; hls: boolean } };
type Settings = { switchedOn: boolean; provider: string; simulcastEnabled: boolean; openSessions: number; providers: Provider[]; changes: Array<{ what: string; by: string; at: string }> };
type Stream = { id: string; title: string; status: string; sellerName: string; startedAt: string | null; endedAt: string | null; provider: string };

/** Staff: choose which provider runs live video, and stop a live session that breaks the rules. */
export default function LiveProviderPanel({ token, canManage, canStop, canSeeSettings }: { token: string; canManage: boolean; canStop: boolean; canSeeSettings: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [streams, setStreams] = useState<Stream[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const call = useCallback(async <T,>(path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${apiUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const payload = await response?.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response?.ok) throw new Error(payload?.error || 'That didn’t work. Try again.');
    return payload as T;
  }, [token]);
  const load = useCallback(async () => {
    try {
      if (canSeeSettings) setSettings(await call<Settings>('/api/admin/settings/live'));
      setStreams((await call<{ streams: Stream[] }>('/api/admin/live').catch(() => ({ streams: [] }))).streams);
    } catch (error) { setMessage((error as Error).message); }
  }, [call, canSeeSettings]);
  useEffect(() => { void load(); }, [load]);

  async function save(change: { provider?: string; simulcastEnabled?: boolean }) {
    setBusy(true); setMessage('');
    try { setSettings(await call<Settings>('/api/admin/settings/live', 'PUT', change)); setMessage('Saved. New live sessions use this from now on; open sessions carry on as they are.'); }
    catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }
  async function stop(stream: Stream) {
    const reason = window.prompt(`Why are you stopping “${stream.title}” by ${stream.sellerName}? The seller sees this.`);
    if (!reason) return;
    try { await call(`/api/admin/live/${stream.id}/stop`, 'POST', { reason }); setMessage('Live session stopped.'); await load(); } catch (error) { setMessage((error as Error).message); }
  }

  const label = (id: string) => settings?.providers.find((provider) => provider.id === id)?.label ?? id;
  const canSimulcast = settings?.providers.find((provider) => provider.id === settings.provider)?.features.simulcast;
  return (
    <section className="admin-section" aria-labelledby="live-title">
      <div className="admin-section-title"><div><p className="eyebrow">Marketplace</p><h2 id="live-title">Live video</h2></div><span>{settings?.switchedOn === false ? 'Switched off on the server' : `${settings?.openSessions ?? 0} open now`}</span></div>
      {message && <p className="admin-flash" role="status">{message}</p>}
      {settings && (
        <>
          <p className="section-copy">Choose who runs live video. Keys stay on the server; a provider can be chosen once its keys are added. Switching never interrupts a session that is already open, and recordings stay watchable with the provider that made them.</p>
          <ul className="staff-access-list" aria-label="Live video providers">
            {settings.providers.map((provider) => (
              <li key={provider.id}>
                <div>
                  <strong>{provider.label}{settings.provider === provider.id ? ' · in use' : ''}</strong>
                  <p>{provider.summary}</p>
                  <small>{provider.configured ? 'Keys added' : 'Keys not added yet'} · {[provider.features.rtmp && 'phone app and OBS', provider.features.browser && 'web page', provider.features.recording ? 'recordings' : 'no recordings', provider.features.simulcast && 'send on to other sites'].filter(Boolean).join(', ')}</small>
                </div>
                {canManage && settings.provider !== provider.id && <div className="staff-actions"><button type="button" disabled={busy || !provider.configured} onClick={() => void save({ provider: provider.id })}>Use {provider.label}</button></div>}
              </li>
            ))}
          </ul>
          <form className="settings-form" onSubmit={(event) => event.preventDefault()} style={{ marginTop: 16 }}>
            <label className="setting-row">
              <span><strong>Let sellers also send their video to YouTube, Facebook or TikTok</strong><small>Viewers there can’t see pinned auctions or bid. {canSimulcast ? 'Mux and Cloudflare bill extra per minute for each place; check their price lists first.' : 'The chosen provider can’t do this.'}</small></span>
              <input type="checkbox" checked={settings.simulcastEnabled} disabled={!canManage || busy} onChange={(event) => void save({ simulcastEnabled: event.target.checked })} />
            </label>
          </form>
          {settings.changes.length > 0 && <p className="section-copy" style={{ marginTop: 16 }}>Recent changes: {settings.changes.map((change) => `${change.what} by ${change.by}, ${dateTime(change.at)}`).join('. ')}.</p>}
        </>
      )}
      <h3 style={{ marginTop: 32 }}>This week’s live sessions</h3>
      <ul className="staff-access-list">
        {streams.map((stream) => (
          <li key={stream.id}>
            <div><strong>{stream.title}</strong><p>{stream.sellerName} · {stream.status === 'live' ? 'On air' : stream.status === 'waiting' ? 'Waiting for video' : 'Ended'} · {label(stream.provider)}</p><small>{stream.startedAt ? `Started ${dateTime(stream.startedAt)}` : 'Not started'}</small></div>
            {canStop && stream.status !== 'ended' && <div className="staff-actions"><button type="button" className="danger-button" onClick={() => void stop(stream)}>Stop</button></div>}
          </li>
        ))}
        {!streams.length && <li className="admin-empty">No live sessions this week.</li>}
      </ul>
    </section>
  );
}
