'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminFetch, friendly } from './adminKit';

type Event = { id: string; actor_type: string; category: string; event_name: string; subject_type?: string; route?: string; created_at: string };

/** The latest 50 recorded events, loaded when this tab opens and refreshed on request. */
export default function RecentActivityPanel({ token }: { token: string }) {
  const [events, setEvents] = useState<Event[] | null>(null);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    try { setEvents((await adminFetch<{ events: Event[] }>(token, '/api/admin/activity?limit=50')).events); setMessage(''); } catch (error) { setMessage((error as Error).message); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section className="admin-section" aria-labelledby="activity-title">
      <div className="admin-section-title"><div><p className="eyebrow">Accountability</p><h2 id="activity-title">Recent activity</h2></div><span>Latest 50 events <button className="text-button" type="button" onClick={() => void load()}>Refresh</button></span></div>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <div className="event-table">
        {(events ?? []).map((event) => <article key={event.id}><time>{new Date(event.created_at).toLocaleString('en-ZM')}</time><strong>{event.event_name}</strong><span>{friendly(event.actor_type)} · {event.category}</span><small>{event.route || event.subject_type || 'Recorded event'}</small></article>)}
        {events && events.length === 0 && <div className="admin-empty">No activity events have been collected.</div>}
      </div>
    </section>
  );
}
