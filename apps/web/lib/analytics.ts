'use client';

import { apiUrl } from './catalogue';

/**
 * Behavioural events from the website.
 *
 * Nothing here decides whether anything is recorded. The API checks the collection
 * settings in /admin and drops the event if buyer activity collection is off, which
 * it is by default. Sending an event is a request, not a decision.
 *
 * The session key is a random value that lives in sessionStorage, so it lasts one
 * browsing session and goes when the tab closes. The API turns it into a daily
 * rotating pseudonym; it is never a user id, and it does not follow anyone from one
 * day to the next.
 */

const SESSION_KEY = 'katondo.analytics.session';

export function sessionKey(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    let key = window.sessionStorage.getItem(SESSION_KEY);
    if (!key) {
      key = (window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/-/g, '').slice(0, 32);
      window.sessionStorage.setItem(SESSION_KEY, key);
    }
    return key;
  } catch {
    // Private browsing, or storage turned off. No key means no stitching, which is
    // a worse measurement but a perfectly fine visit.
    return null;
  }
}

type QueuedEvent = {
  name: string;
  listingId?: string;
  sellerId?: string;
  categoryId?: string;
  properties?: Record<string, unknown>;
};

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  const events = queue;
  queue = [];
  if (!events.length) return;
  const body = JSON.stringify({ events, sessionKey: sessionKey(), surface: 'web' });
  try {
    // keepalive so a click that navigates away still sends what it did.
    await fetch(`${apiUrl}/api/analytics/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    });
  } catch {
    // Analytics is never worth a visible failure, and a lost event is only a lost
    // event. Dropped rather than retried, so a flaky connection cannot build a
    // backlog that reports yesterday's browsing as today's.
  }
}

/** Queue an event. Events are sent in small batches a second apart. */
export function track(event: QueuedEvent) {
  if (typeof window === 'undefined') return;
  queue.push(event);
  if (queue.length >= 10) {
    void flush();
    return;
  }
  if (!timer) timer = setTimeout(() => void flush(), 1000);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void flush());
}
