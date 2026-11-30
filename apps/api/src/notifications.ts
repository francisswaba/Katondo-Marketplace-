import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { generateVAPIDKeys, sendNotification, type WebPushError } from 'web-push';
import type { AuthenticatedRequest } from './access.js';
import { findPlatformUserId } from './identity.js';

/**
 * Notifications: what a person is told about.
 *
 * Every alert is stored in `notifications` (the app's notification list). While PUSH_ENABLED=true a
 * worker also sends it to the person's phones (Expo push) and browsers (web push), unless they turned
 * phone notifications off. Most alerts come from queueEmail(), so an email and its notification
 * always say the same thing.
 *
 * Variables: PUSH_ENABLED=true; EXPO_ACCESS_TOKEN (optional, secret; only if "enhanced push security"
 * is on in the Expo project); VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (optional: if unset, the server makes
 * a key pair once and keeps it in server_keys); VAPID_SUBJECT (mailto: address, defaults to EMAIL_REPLY_TO).
 */

type Database = Pool | PoolClient;
export const pushEnabled = () => process.env.PUSH_ENABLED === 'true';

/** Push services browsers use. Subscriptions anywhere else are refused, so the server never posts to arbitrary hosts. */
const pushHosts = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
const expoToken = /^Expo(nent)?PushToken\[[A-Za-z0-9_\-]{10,200}\]$/;

function clip(value: string | null | undefined, max: number) {
  if (!value) return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Store a notification. Never throws. */
export async function notifyUser(database: Database, input: { userId: string; kind: string; title: string; body?: string | null; url?: string | null; dedupeMinutes?: number }) {
  try {
    const url = input.url && input.url.startsWith('/') && !input.url.startsWith('//') ? input.url.slice(0, 500) : null;
    if (input.dedupeMinutes) {
      const recent = await database.query(
        `SELECT 1 FROM notifications WHERE user_id = $1 AND kind = $2 AND url IS NOT DISTINCT FROM $3 AND created_at > NOW() - make_interval(mins => $4) LIMIT 1`,
        [input.userId, input.kind, url, input.dedupeMinutes],
      );
      if (recent.rowCount) return false;
    }
    await database.query(`
      INSERT INTO notifications (user_id, kind, title, body, url, push_state)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN COALESCE((SELECT push_notifications FROM user_preferences WHERE user_id = $1), TRUE) THEN 'pending' ELSE 'skipped' END)
    `, [input.userId, input.kind.slice(0, 60), clip(input.title, 200) ?? 'Katondo', clip(input.body, 400), url]);
    return true;
  } catch (error) {
    console.error('Notification could not be stored', (error as Error).message);
    return false;
  }
}

/* ---------- Sending ---------- */

let vapid: { publicKey: string; privateKey: string } | null = null;

export async function vapidKeys(pool: Pool) {
  if (vapid) return vapid;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
    return vapid;
  }
  const made = generateVAPIDKeys();
  await pool.query(`INSERT INTO server_keys (name, value) VALUES ('vapid', $1) ON CONFLICT (name) DO NOTHING`, [JSON.stringify(made)]);
  const stored = await pool.query(`SELECT value FROM server_keys WHERE name = 'vapid'`);
  vapid = stored.rows[0].value as { publicKey: string; privateKey: string };
  return vapid;
}

type Pending = { id: string; user_id: string; title: string; body: string | null; url: string | null; push_attempts: number };
type Subscription = { id: string; user_id: string; kind: 'web' | 'expo'; endpoint: string; keys: { p256dh: string; auth: string } | null };

async function sendExpo(pool: Pool, messages: Array<{ subscription: Subscription; note: Pending; unread: number }>) {
  const failed = new Set<string>();
  for (let index = 0; index < messages.length; index += 100) {
    const batch = messages.slice(index, index + 100);
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(batch.map(({ subscription, note, unread }) => ({
        to: subscription.endpoint, title: note.title, body: note.body ?? undefined, sound: 'default', channelId: 'default',
        badge: unread, data: { url: note.url, notificationId: note.id },
      }))),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => null) as { data?: Array<{ status: string; details?: { error?: string } }> } | null;
    if (!response.ok || !payload?.data) { batch.forEach(({ note }) => failed.add(note.id)); continue; }
    payload.data.forEach((ticket, position) => {
      if (ticket.status === 'ok') return;
      if (ticket.details?.error === 'DeviceNotRegistered') void pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [batch[position].subscription.id]);
      else failed.add(batch[position].note.id);
    });
  }
  return failed;
}

/** Sends pending notifications to every device the person has. Runs every few seconds. */
export async function sendPendingPushes(pool: Pool) {
  if (!pushEnabled()) return 0;
  const client = await pool.connect();
  let pending: Pending[] = [];
  try {
    await client.query('BEGIN');
    pending = (await client.query(`
      SELECT id, user_id, title, body, url, push_attempts FROM notifications
      WHERE push_state = 'pending' AND created_at > NOW() - INTERVAL '1 day'
      ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED
    `)).rows;
    if (pending.length) await client.query(`UPDATE notifications SET push_attempts = push_attempts + 1 WHERE id = ANY($1::uuid[])`, [pending.map((note) => note.id)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!pending.length) return 0;

  const userIds = [...new Set(pending.map((note) => note.user_id))];
  const subscriptions = (await pool.query(`SELECT id, user_id, kind, endpoint, keys FROM push_subscriptions WHERE user_id = ANY($1::uuid[])`, [userIds])).rows as Subscription[];
  const unread = new Map((await pool.query(`SELECT user_id, count(*)::int AS n FROM notifications WHERE user_id = ANY($1::uuid[]) AND read_at IS NULL GROUP BY user_id`, [userIds])).rows.map((row) => [row.user_id as string, row.n as number]));
  const failed = new Set<string>();
  const keys = await vapidKeys(pool);
  const subject = process.env.VAPID_SUBJECT || `mailto:${process.env.EMAIL_REPLY_TO || 'support@katondo.zm'}`;
  const expoMessages: Array<{ subscription: Subscription; note: Pending; unread: number }> = [];

  for (const note of pending) {
    for (const subscription of subscriptions.filter((item) => item.user_id === note.user_id)) {
      if (subscription.kind === 'expo') { expoMessages.push({ subscription, note, unread: unread.get(note.user_id) ?? 0 }); continue; }
      try {
        await sendNotification(
          { endpoint: subscription.endpoint, keys: subscription.keys! },
          JSON.stringify({ title: note.title, body: note.body, url: note.url, id: note.id }),
          { vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 86_400, urgency: 'normal' },
        );
      } catch (error) {
        const status = (error as WebPushError).statusCode;
        if (status === 404 || status === 410) await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [subscription.id]);
        else failed.add(note.id);
      }
    }
  }
  if (expoMessages.length) (await sendExpo(pool, expoMessages).catch(() => new Set(expoMessages.map((message) => message.note.id)))).forEach((id) => failed.add(id));

  const sent = pending.filter((note) => !failed.has(note.id)).map((note) => note.id);
  if (sent.length) await pool.query(`UPDATE notifications SET push_state = 'sent' WHERE id = ANY($1::uuid[])`, [sent]);
  for (const note of pending.filter((item) => failed.has(item.id))) {
    await pool.query(`UPDATE notifications SET push_state = $2 WHERE id = $1`, [note.id, note.push_attempts + 1 >= 3 ? 'failed' : 'pending']);
  }
  if (subscriptions.length) await pool.query(`UPDATE push_subscriptions SET last_used_at = NOW() WHERE id = ANY($1::uuid[])`, [subscriptions.map((item) => item.id)]);
  return sent.length;
}

export function startPushWorker(pool: Pool) {
  let running = false;
  setInterval(() => {
    if (running || !pushEnabled()) return;
    running = true;
    sendPendingPushes(pool).catch((error) => console.error('Push sending failed', (error as Error).message)).finally(() => { running = false; });
  }, Number(process.env.PUSH_WORKER_INTERVAL_MS || 3000)).unref();
  // Old notifications are kept for 90 days.
  setInterval(() => { void pool.query(`DELETE FROM notifications WHERE created_at < NOW() - INTERVAL '90 days'`).catch(() => undefined); }, 86_400_000).unref();
}

/* ---------- Routes ---------- */

export function createNotificationsRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();

  async function userFor(request: AuthenticatedRequest) {
    return findPlatformUserId(pool, request.user!);
  }

  router.get('/api/notifications', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await userFor(request);
      if (!userId) return void response.json({ notifications: [], unread: 0 });
      const rows = await pool.query(`SELECT id, kind, title, body, url, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60`, [userId]);
      const unread = await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]);
      response.json({
        unread: unread.rows[0].n,
        notifications: rows.rows.map((row) => ({ id: row.id, kind: row.kind, title: row.title, body: row.body, url: row.url, read: Boolean(row.read_at), createdAt: row.created_at })),
      });
    } catch (error) {
      console.error('Notifications read failed', error);
      response.status(503).json({ error: 'Notifications are temporarily unavailable.' });
    }
  });

  router.get('/api/notifications/unread', authenticate, async (request: AuthenticatedRequest, response) => {
    const userId = await userFor(request).catch(() => null);
    if (!userId) return void response.json({ unread: 0 });
    const unread = await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]).catch(() => null);
    response.json({ unread: unread?.rows[0].n ?? 0 });
  });

  router.post('/api/notifications/read', authenticate, async (request: AuthenticatedRequest, response) => {
    const userId = await userFor(request).catch(() => null);
    if (!userId) return void response.json({ ok: true });
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.filter((id: unknown) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100) : null;
    await pool.query(`UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL ${ids ? 'AND id = ANY($2::uuid[])' : ''}`, ids ? [userId, ids] : [userId]);
    response.json({ ok: true });
  });

  router.get('/api/push/web-key', async (_request, response) => {
    if (!pushEnabled()) return void response.json({ enabled: false, publicKey: null });
    try { response.json({ enabled: true, publicKey: (await vapidKeys(pool)).publicKey }); }
    catch { response.status(503).json({ error: 'Notifications are temporarily unavailable.' }); }
  });

  router.post('/api/push/subscriptions', authenticate, async (request: AuthenticatedRequest, response) => {
    if (!pushEnabled()) return void response.status(503).json({ error: 'Notifications aren’t switched on yet.', code: 'push_disabled' });
    const kind = request.body?.kind === 'expo' ? 'expo' : request.body?.kind === 'web' ? 'web' : null;
    const endpoint = typeof request.body?.endpoint === 'string' ? request.body.endpoint.trim() : '';
    const label = typeof request.body?.deviceLabel === 'string' ? clip(request.body.deviceLabel, 100) : null;
    let keys: { p256dh: string; auth: string } | null = null;
    if (kind === 'expo' && !expoToken.test(endpoint)) return void response.status(400).json({ error: 'That isn’t a phone notification token.' });
    if (kind === 'web') {
      let host = '';
      try { const url = new URL(endpoint); host = url.protocol === 'https:' ? url.hostname : ''; } catch { host = ''; }
      const p256dh = request.body?.keys?.p256dh; const auth = request.body?.keys?.auth;
      if (!host || !pushHosts.some((pattern) => pattern.test(host)) || typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
        return void response.status(400).json({ error: 'This browser’s notification service isn’t supported.' });
      }
      keys = { p256dh, auth };
    }
    if (!kind) return void response.status(400).json({ error: 'Say which kind of device this is.' });
    try {
      const userId = await userFor(request);
      if (!userId) return void response.status(403).json({ error: 'Your account isn’t ready yet. Try again in a moment.' });
      const count = await pool.query(`SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1`, [userId]);
      if (count.rows[0].n >= 20) await pool.query(`DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY COALESCE(last_used_at, created_at) LIMIT 1)`, [userId]);
      await pool.query(`
        INSERT INTO push_subscriptions (user_id, kind, endpoint, keys, device_label) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, keys = EXCLUDED.keys, device_label = EXCLUDED.device_label, last_used_at = NOW()
      `, [userId, kind, endpoint, keys ? JSON.stringify(keys) : null, label]);
      response.status(201).json({ ok: true });
    } catch (error) {
      console.error('Push subscription failed', error);
      response.status(503).json({ error: 'Notifications couldn’t be switched on. Try again.' });
    }
  });

  router.delete('/api/push/subscriptions', authenticate, async (request: AuthenticatedRequest, response) => {
    const endpoint = typeof request.body?.endpoint === 'string' ? request.body.endpoint : '';
    const userId = await userFor(request).catch(() => null);
    if (userId && endpoint) await pool.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [userId, endpoint]).catch(() => undefined);
    response.json({ ok: true });
  });

  return router;
}
