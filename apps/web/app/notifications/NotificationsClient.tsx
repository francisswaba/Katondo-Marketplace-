'use client';

import { useEffect, useState } from 'react';
import { dateTime } from '../../lib/orders';
import { browserPushState, enableBrowserPush } from '../../lib/push';
import { useSignedInUser } from '../../lib/useSignedInUser';

type Note = { id: string; kind: string; title: string; body: string | null; url: string | null; read: boolean; createdAt: string };

export default function NotificationsClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [push, setPush] = useState<'unsupported' | 'blocked' | 'on' | 'off' | 'disabled' | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!user) return;
    api<{ notifications: Note[] }>('/api/notifications').then((payload) => {
      setNotes(payload.notifications);
      if (payload.notifications.some((note) => !note.read)) {
        void api('/api/notifications/read', { method: 'POST', body: {} }).then(() => window.dispatchEvent(new Event('katondo-notifications-read')));
      }
    }).catch((failure: Error) => setMessage({ tone: 'error', text: failure.message }));
    api<{ push?: boolean }>('/api/features').then((features) => (features.push ? browserPushState().then(setPush) : setPush('disabled'))).catch(() => setPush('disabled'));
  }, [user, api]);

  async function turnOn() {
    if (!user) return;
    setMessage(null);
    try { await enableBrowserPush(user.access_token); setPush('on'); setMessage({ tone: 'success', text: 'Done. This browser will show Katondo notifications.' }); }
    catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); setPush(await browserPushState()); }
  }

  if (checked && !user) return <div className="orders-empty"><h1>Notifications</h1><p>Sign in to see your notifications.</p><button className="button-primary" type="button" onClick={() => signIn('/notifications')}>Sign in</button></div>;

  return (
    <div className="orders-wrap">
      <div className="page-head-row"><h1>Notifications</h1><a className="text-link" href="/account">Notification settings</a></div>
      {push === 'off' && (
        <div className="push-offer">
          <p><strong>Get these as they happen.</strong> New orders, messages, outbid alerts and payments, even when Katondo isn’t open.</p>
          <button type="button" className="button-primary" onClick={() => void turnOn()}>Turn on notifications</button>
        </div>
      )}
      {push === 'blocked' && <p className="summary-small">Notifications are blocked for Katondo in this browser. You can allow them in the browser’s site settings.</p>}
      {message && <p className={`studio-message ${message.tone}`} role="status">{message.text}</p>}
      {!notes && !message && <p className="orders-lede">Loading…</p>}
      {notes && !notes.length && <div className="orders-empty"><p>Nothing yet. We’ll let you know about orders, messages, auctions and payments here.</p></div>}
      <ul className="notification-list">
        {notes?.map((note) => (
          <li key={note.id} className={note.read ? undefined : 'is-unread'}>
            <a href={note.url ?? '#'}>
              <strong>{note.title}</strong>
              {note.body && <span>{note.body}</span>}
              <small>{dateTime(note.createdAt)}</small>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
