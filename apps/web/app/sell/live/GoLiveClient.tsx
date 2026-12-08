'use client';

import type { Listing } from '@katondo/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Auction } from '../../../lib/auctions';
import { useSignedInUser } from '../../../lib/useSignedInUser';
import BrowserBroadcast from './BrowserBroadcast';

type Session = { id: string; title: string; status: 'waiting' | 'live' | 'ended'; streamKey: string | null; server: string | null; secureServer: string | null; endedReason: string | null; auctionId: string | null; browser?: boolean; destinations?: string[] };
type Options = { provider: string; browser: boolean; simulcast: boolean; recording: boolean };
type Destination = { label: string; url: string; streamKey: string };
const blankDestination = (): Destination => ({ label: '', url: '', streamKey: '' });

function Copy({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <span>{label}</span>
      <code>{shown ? value : '•'.repeat(24)}</code>
      {secret && <button type="button" className="text-button" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>}
      <button type="button" className="button-quiet" onClick={() => { void navigator.clipboard.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }); }}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** Seller: open a live session, get the stream details for a streaming app, and end it. */
export default function GoLiveClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [options, setOptions] = useState<Options | null>(null);
  const [destinations, setDestinations] = useState<Destination[]>([blankDestination()]);
  const [listings, setListings] = useState<Array<Listing & { status: string }>>([]);
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [auctionId, setAuctionId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<{ session: Session | null; options?: Options }>('/api/seller/live').then((payload) => { setSession(payload.session); if (payload.options) setOptions(payload.options); }).catch((failure: Error) => { setError(failure.message); setSession(null); }), [api]);
  useEffect(() => {
    if (!user) return undefined;
    void load();
    api<{ listings: Array<Listing & { status: string }> }>('/api/seller/listings').then((payload) => setListings(payload.listings.filter((item) => item.status === 'published'))).catch(() => undefined);
    api<{ auctions: Auction[] }>('/api/seller/auctions').then((payload) => setAuctions(payload.auctions.filter((item) => item.status === 'live' || item.status === 'scheduled'))).catch(() => undefined);
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [user, api, load]);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const sendOn = options?.simulcast ? destinations.filter((item) => item.label || item.url || item.streamKey) : [];
      const created = await api<{ failedDestinations?: string[] }>('/api/seller/live', { method: 'POST', body: { title, listingIds: picked, auctionId: auctionId || undefined, destinations: sendOn } });
      if (created.failedDestinations?.length) setError(`Your live video is ready, but we couldn’t connect to: ${created.failedDestinations.join(', ')}. Check the address and key.`);
      await load();
    }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }
  async function end() {
    if (!session || !window.confirm('End your live video? Viewers will see it has ended.')) return;
    try { await api(`/api/seller/live/${session.id}/end`, { method: 'POST' }); await load(); } catch (failure) { setError((failure as Error).message); }
  }

  if (checked && !user) return <div className="orders-empty"><h1>Go live</h1><p>Sign in to go live.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/live')}>Sign in</button></div>;
  if (session === undefined) return <div className="orders-empty"><h1>Go live</h1><p>Loading…</p></div>;
  const open = session && session.status !== 'ended';

  return (
    <div className="orders-wrap golive">
      <h1>Go live</h1>
      {!open && (
        <>
          <p className="orders-lede">Show your items on camera. People who follow your shop are told when you go live, and you can pin an auction so viewers bid while they watch.</p>
          {session?.status === 'ended' && session.endedReason && <p className="summary-small">Your last live video ended: {session.endedReason}</p>}
          <form onSubmit={start} className="golive-form">
            <label className="checkout-field">Title<input required minLength={3} maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="New stock: Saturday sale" /></label>
            {auctions.length > 0 && (
              <label className="checkout-field">Pin an auction (optional)
                <select value={auctionId} onChange={(event) => setAuctionId(event.target.value)}><option value="">None</option>{auctions.map((auction) => <option key={auction.id} value={auction.id}>{auction.listing.title}</option>)}</select>
              </label>
            )}
            {listings.length > 0 && (
              <fieldset className="golive-items">
                <legend>Items to show beside the video (up to 12)</legend>
                {listings.slice(0, 40).map((listing) => (
                  <label key={listing.id}><input type="checkbox" checked={picked.includes(listing.id)} disabled={!picked.includes(listing.id) && picked.length >= 12} onChange={(event) => setPicked(event.target.checked ? [...picked, listing.id] : picked.filter((id) => id !== listing.id))} /> {listing.title}</label>
                ))}
              </fieldset>
            )}
            {options?.simulcast && (
              <fieldset className="golive-items">
                <legend>Also send your video to YouTube, Facebook or TikTok (optional)</legend>
                <p className="summary-small">Get the server address and stream key from that site’s live page. Viewers there can’t see your pinned auction or bid; they can only watch.</p>
                {destinations.map((item, index) => (
                  <div key={index} className="golive-destination">
                    <label className="checkout-field">Name<input value={item.label} maxLength={40} placeholder="YouTube" onChange={(event) => setDestinations(destinations.map((entry, at) => at === index ? { ...entry, label: event.target.value } : entry))} /></label>
                    <label className="checkout-field">Server address<input value={item.url} maxLength={500} placeholder="rtmps://…" onChange={(event) => setDestinations(destinations.map((entry, at) => at === index ? { ...entry, url: event.target.value } : entry))} /></label>
                    <label className="checkout-field">Stream key<input type="password" autoComplete="off" value={item.streamKey} maxLength={500} onChange={(event) => setDestinations(destinations.map((entry, at) => at === index ? { ...entry, streamKey: event.target.value } : entry))} /></label>
                  </div>
                ))}
                {destinations.length < 3 && <button type="button" className="text-button" onClick={() => setDestinations([...destinations, blankDestination()])}>Add another</button>}
              </fieldset>
            )}
            {error && <p className="studio-message error" role="alert">{error}</p>}
            <button type="submit" className="button-primary" disabled={busy}>{busy ? 'Setting up…' : 'Set up live video'}</button>
          </form>
        </>
      )}
      {open && session && (
        <>
          <div className={`golive-status is-${session.status}`} role="status" aria-live="polite">
            <span className="live-dot" aria-hidden="true" />
            <strong>{session.status === 'live' ? 'You’re live' : 'Waiting for your video'}</strong>
            <span>{session.status === 'live' ? 'Viewers can see you now.' : 'Start streaming from your app; this changes to “live” within a few seconds.'}</span>
            <a className="text-link" href={`/live/${session.id}`} target="_blank" rel="noreferrer">Open the viewer page</a>
          </div>
          {session.browser && (
            <>
              <h2>Go live from this page</h2>
              <p className="summary-small">Use this computer or phone camera, with no app.</p>
              <BrowserBroadcast streamId={session.id} api={api} />
            </>
          )}
          {session.destinations && session.destinations.length > 0 && <p className="summary-small">Also sending to: {session.destinations.join(', ')}.</p>}
          <h2>Stream from your phone</h2>
          <ol className="golive-steps">
            <li>Open the <strong>Katondo app</strong> and go to Sell → Go live. Set up your live video there, or use the one you just made.</li>
            <li>Tap <strong>Start sending video</strong>. Allow the camera and microphone when your phone asks.</li>
            <li>Point the camera at your items. Keep the phone on Wi-Fi or strong data. This page changes to “You’re live” within a few seconds.</li>
          </ol>
          <details className="golive-backup">
            <summary>The app camera isn’t working? Use Larix Broadcaster instead</summary>
            <ol className="golive-steps">
              <li>Install <strong>Larix Broadcaster</strong> (free, Android and iPhone).</li>
              <li>In Larix, open Settings → Connections → New connection, and paste the address below as the URL.</li>
              <li>Point the camera at your items and press the record button.</li>
            </ol>
            {session.server && session.streamKey && <Copy label="Phone URL" value={`${session.server}/${session.streamKey}`} secret />}
          </details>
          <h2>Or from a computer (OBS)</h2>
          {session.secureServer && <Copy label="Server" value={session.secureServer} />}
          {session.streamKey && <Copy label="Stream key" value={session.streamKey} secret />}
          <p className="summary-small">Keep the stream key private: anyone with it can stream as your shop. It stops working when you end this session.</p>
          {error && <p className="studio-message error" role="alert">{error}</p>}
          <button type="button" className="button-primary danger-fill" onClick={() => void end()}>End live video</button>
        </>
      )}
    </div>
  );
}
