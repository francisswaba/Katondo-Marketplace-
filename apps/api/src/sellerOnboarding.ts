import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import express, { type Router } from 'express';
import type { Pool } from 'pg';
import type { AuthenticatedRequest } from './access.js';
import { queueEmail } from './email.js';
import { notifyUser } from './notifications.js';
import { strictLimit } from './traffic.js';
import { findPlatformUserId } from './identity.js';
import { getMarketConfiguration } from './market.js';

/**
 * Groundwork for seller approval. A person still decides every approval; nothing here approves or rejects.
 *
 *  1. The applicant confirms their contact with a 6-digit code that lasts 15 minutes (email today; text
 *     messages need an SMS provider, which Katondo does not have yet).
 *  2. The application is compared with others for the same NRC number, phone number or registration number.
 *     Matches are flagged for staff. They never reject anything.
 *  3. A confirmed application with no matches moves to "in review" by itself, and reviewers are emailed.
 *     One with a match stays "pending" and reviewers are emailed that it needs a look.
 *  4. Reviewers get one email a day (from 08:00 Zambia time) listing applications waiting more than 24 hours.
 *
 * Variables: SELLER_REVIEW_ALERT_EMAILS (optional, comma separated, in addition to staff with the
 * seller_reviewer, administrator or super_administrator role), SELLER_CODE_SECRET (optional; the database
 * address is used as the key if it is not set).
 */

const codeLifetimeMinutes = 15;
const maxWrongGuesses = 5;
const resendCooldownSeconds = 60;
const maxSendsPerHour = 5;
const reviewerRoles = ['seller_reviewer', 'administrator', 'super_administrator'];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const secret = () => process.env.SELLER_CODE_SECRET || process.env.DATABASE_URL || 'katondo-development-secret';
const hashCode = (sellerId: string, code: string) => createHmac('sha256', secret()).update(`seller-contact:${sellerId}:${code}`).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

type Flag = { field: 'nrc_number' | 'contact_phone' | 'business_registration_number'; sellerId: string; shopName: string; status: string };
const flagWords: Record<Flag['field'], string> = { nrc_number: 'NRC number', contact_phone: 'phone number', business_registration_number: 'registration number' };

/** Other sellers' applications that use the same NRC number, phone number or registration number. */
export async function findDuplicates(pool: Pool, sellerId: string): Promise<Flag[]> {
  const result = await pool.query(`
    WITH mine AS (SELECT nrc_number, contact_phone, upper(regexp_replace(business_registration_number, '[^A-Za-z0-9]', '', 'g')) AS registration FROM seller_applications WHERE seller_id = $1)
    SELECT 'nrc_number' AS field, o.seller_id, s.display_name, s.verification_status
      FROM seller_applications o JOIN sellers s ON s.id = o.seller_id, mine
      WHERE o.seller_id <> $1 AND mine.nrc_number IS NOT NULL AND o.nrc_number = mine.nrc_number
    UNION ALL
    SELECT 'contact_phone', o.seller_id, s.display_name, s.verification_status
      FROM seller_applications o JOIN sellers s ON s.id = o.seller_id, mine
      WHERE o.seller_id <> $1 AND mine.contact_phone IS NOT NULL AND o.contact_phone = mine.contact_phone
    UNION ALL
    SELECT 'business_registration_number', o.seller_id, s.display_name, s.verification_status
      FROM seller_applications o JOIN sellers s ON s.id = o.seller_id, mine
      WHERE o.seller_id <> $1 AND mine.registration <> '' AND upper(regexp_replace(o.business_registration_number, '[^A-Za-z0-9]', '', 'g')) = mine.registration
    LIMIT 20
  `, [sellerId]);
  return result.rows.map((row) => ({ field: row.field, sellerId: row.seller_id, shopName: row.display_name, status: row.verification_status }));
}

/** Reviewers who have signed in, so they can be told in the app (and on their phone when push is on). */
async function reviewerUserIds(pool: Pool): Promise<Map<string, string>> {
  const found = await pool.query(`SELECT email, user_id FROM staff_access WHERE status = 'active' AND user_id IS NOT NULL AND roles && $1::text[]`, [reviewerRoles]);
  return new Map(found.rows.map((row) => [String(row.email).toLowerCase(), String(row.user_id)]));
}

/** People who review seller applications. */
export async function reviewerEmails(pool: Pool): Promise<string[]> {
  const found = await pool.query(`SELECT DISTINCT email FROM staff_access WHERE status = 'active' AND roles && $1::text[]`, [reviewerRoles]);
  const extra = (process.env.SELLER_REVIEW_ALERT_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase());
  return [...new Set([...found.rows.map((row) => String(row.email).toLowerCase()), ...extra])].filter((email) => emailPattern.test(email));
}

async function alertReviewers(pool: Pool, sellerId: string, outcome: 'moved' | 'needs_look', notes: string) {
  const row = (await pool.query(`
    SELECT s.display_name, s.seller_type, a.city FROM sellers s JOIN seller_applications a ON a.seller_id = s.id WHERE s.id = $1
  `, [sellerId])).rows[0];
  if (!row) return;
  const userIds = await reviewerUserIds(pool);
  for (const email of await reviewerEmails(pool)) {
    await queueEmail(pool, {
      to: email, userId: userIds.get(email) ?? null, template: 'seller_review_ready',
      params: { shopName: row.display_name, sellerType: row.seller_type === 'business' ? 'business' : 'individual', city: row.city, outcome, notes },
      dedupe: { key: `seller-ready:${sellerId}:${email}:${outcome}`, minutes: 60 * 24 },
    });
  }
  await pool.query(`UPDATE seller_applications SET reviewers_alerted_at = NOW() WHERE seller_id = $1`, [sellerId]);
}

/**
 * Runs the automatic checks. Moves a confirmed, unmatched application to review and tells reviewers.
 * Safe to run again: it only ever moves "pending" to "in_review", and alerts once.
 */
export async function runChecks(pool: Pool, sellerId: string): Promise<'moved' | 'needs_look' | 'waiting'> {
  const flags = await findDuplicates(pool, sellerId);
  await pool.query(`UPDATE seller_applications SET duplicate_flags = $2::jsonb, checks_ran_at = NOW() WHERE seller_id = $1`, [sellerId, JSON.stringify(flags)]);
  const current = (await pool.query(`
    SELECT s.verification_status, a.contact_confirmed_at, a.reviewers_alerted_at FROM sellers s JOIN seller_applications a ON a.seller_id = s.id WHERE s.id = $1
  `, [sellerId])).rows[0];
  if (!current || current.verification_status !== 'pending') return 'waiting';
  if (flags.length) {
    if (!current.reviewers_alerted_at) {
      const notes = flags.map((flag) => `Same ${flagWords[flag.field]} as “${flag.shopName}” (${flag.status.replace('_', ' ')}).`).join(' ');
      await alertReviewers(pool, sellerId, 'needs_look', notes);
    }
    return 'needs_look';
  }
  if (!current.contact_confirmed_at) return 'waiting';

  const client = await pool.connect();
  let moved = false;
  try {
    await client.query('BEGIN');
    const updated = await client.query(`UPDATE sellers SET verification_status = 'in_review' WHERE id = $1 AND verification_status = 'pending' RETURNING id`, [sellerId]);
    if (updated.rowCount) {
      moved = true;
      await client.query(`UPDATE seller_applications SET auto_reviewed_at = NOW() WHERE seller_id = $1`, [sellerId]);
      await client.query(`INSERT INTO seller_verification_events (seller_id, new_status, reason, actor_user_id) VALUES ($1, 'in_review', $2, NULL)`, [sellerId, 'Automatic: contact confirmed and no matching NRC number, phone number or registration number found']);
      await client.query(`INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id, details) VALUES (NULL, 'seller.application_auto_reviewed', 'seller', $1, '{}'::jsonb)`, [sellerId]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (moved) {
    await alertReviewers(pool, sellerId, 'moved', '');
    const owner = (await pool.query(`SELECT user_id FROM sellers WHERE id = $1`, [sellerId])).rows[0];
    if (owner?.user_id) await notifyUser(pool, { userId: owner.user_id, kind: 'seller_in_review', title: 'Your application is in review', body: 'Your email is confirmed. A member of our team will review your application next.', url: '/sell' });
  }
  return moved ? 'moved' : 'waiting';
}

type Sent = { sent: true; expiresAt: Date } | { sent: false; reason: 'cooldown' | 'limit' | 'no_email' | 'confirmed'; retryInSeconds?: number };

/** Makes a new 6-digit code and emails it. A new code replaces the old one and starts a fresh 15 minutes. */
export async function sendContactCode(pool: Pool, sellerId: string, to: string | null | undefined, userId: string, name: string): Promise<Sent> {
  if (!to || !emailPattern.test(to)) return { sent: false, reason: 'no_email' };
  const row = (await pool.query(`
    SELECT contact_confirmed_at, contact_code_last_sent_at, contact_code_send_window_started_at, contact_code_sends FROM seller_applications WHERE seller_id = $1
  `, [sellerId])).rows[0];
  if (!row) return { sent: false, reason: 'no_email' };
  if (row.contact_confirmed_at) return { sent: false, reason: 'confirmed' };
  const now = Date.now();
  if (row.contact_code_last_sent_at) {
    const wait = resendCooldownSeconds - Math.floor((now - new Date(row.contact_code_last_sent_at).getTime()) / 1000);
    if (wait > 0) return { sent: false, reason: 'cooldown', retryInSeconds: wait };
  }
  const windowStart = row.contact_code_send_window_started_at ? new Date(row.contact_code_send_window_started_at).getTime() : 0;
  const inWindow = now - windowStart < 3_600_000;
  const sends = inWindow ? Number(row.contact_code_sends) : 0;
  if (sends >= maxSendsPerHour) return { sent: false, reason: 'limit', retryInSeconds: Math.ceil((windowStart + 3_600_000 - now) / 1000) };
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now + codeLifetimeMinutes * 60_000);
  await pool.query(`
    UPDATE seller_applications SET contact_code_hash = $2, contact_code_expires_at = $3, contact_code_attempts = 0,
      contact_code_last_sent_at = NOW(), contact_code_send_window_started_at = $4, contact_code_sends = $5
    WHERE seller_id = $1
  `, [sellerId, hashCode(sellerId, code), expiresAt, inWindow ? new Date(windowStart) : new Date(now), sends + 1]);
  await queueEmail(pool, { to, userId, template: 'seller_contact_code', params: { name, code } });
  return { sent: true, expiresAt };
}

export function createSellerOnboardingRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const market = getMarketConfiguration();

  async function applicationFor(request: AuthenticatedRequest) {
    const userId = await findPlatformUserId(pool, request.user!);
    if (!userId) return null;
    const row = (await pool.query(`
      SELECT s.id, s.verification_status, a.legal_name, a.contact_confirmed_at, a.contact_code_hash, a.contact_code_expires_at, a.contact_code_attempts, u.email
      FROM sellers s JOIN seller_applications a ON a.seller_id = s.id JOIN users u ON u.id = s.user_id
      WHERE s.user_id = $1 AND a.country_code = $2
    `, [userId, market.countryCode])).rows[0];
    return row ? { userId, ...row } : null;
  }

  router.post('/api/seller/onboarding/code', strictLimit('seller-code', 20, 600_000), authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const application = await applicationFor(request);
      if (!application) return void response.status(404).json({ error: 'Start your seller application first.' });
      if (application.contact_confirmed_at) return void response.json({ confirmed: true });
      const to = request.user!.emailVerified ? request.user!.email : application.email;
      const result = await sendContactCode(pool, application.id, to, application.userId, application.legal_name);
      if (result.sent) return void response.json({ sent: true, expiresAt: result.expiresAt.toISOString() });
      if (result.reason === 'cooldown') return void response.status(429).json({ error: `Wait ${result.retryInSeconds} seconds before asking for another code.`, retryInSeconds: result.retryInSeconds });
      if (result.reason === 'limit') return void response.status(429).json({ error: 'Too many codes were sent. Try again in an hour, or contact Katondo support.', retryInSeconds: result.retryInSeconds });
      if (result.reason === 'confirmed') return void response.json({ confirmed: true });
      response.status(400).json({ error: 'We have no verified email address to send the code to. Katondo staff will check your application by hand.' });
    } catch (error) {
      console.error('Seller contact code failed', (error as Error).message);
      response.status(503).json({ error: 'The code could not be sent. Try again in a moment.' });
    }
  });

  router.post('/api/seller/onboarding/confirm', strictLimit('seller-confirm', 30, 600_000), authenticate, async (request: AuthenticatedRequest, response) => {
    const code = typeof request.body?.code === 'string' ? request.body.code.replace(/\s/g, '') : '';
    if (!/^[0-9]{6}$/.test(code)) return void response.status(400).json({ error: 'Enter the 6-digit code from your email.' });
    try {
      const application = await applicationFor(request);
      if (!application) return void response.status(404).json({ error: 'Start your seller application first.' });
      if (application.contact_confirmed_at) return void response.json({ confirmed: true });
      if (!application.contact_code_hash || !application.contact_code_expires_at || new Date(application.contact_code_expires_at).getTime() < Date.now()) {
        return void response.status(410).json({ error: 'That code has expired. Ask for a new one.', expired: true });
      }
      if (Number(application.contact_code_attempts) >= maxWrongGuesses) {
        await pool.query(`UPDATE seller_applications SET contact_code_hash = NULL, contact_code_expires_at = NULL WHERE seller_id = $1`, [application.id]);
        return void response.status(429).json({ error: 'Too many wrong codes. Ask for a new one.', expired: true });
      }
      if (!sameHash(hashCode(application.id, code), application.contact_code_hash)) {
        const left = maxWrongGuesses - (Number(application.contact_code_attempts) + 1);
        await pool.query(`UPDATE seller_applications SET contact_code_attempts = contact_code_attempts + 1 WHERE seller_id = $1`, [application.id]);
        return void response.status(400).json({ error: left > 0 ? `That code is not right. You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right. Ask for a new one.' });
      }
      await pool.query(`
        UPDATE seller_applications SET contact_confirmed_at = NOW(), contact_confirmed_via = 'email', contact_code_hash = NULL, contact_code_expires_at = NULL WHERE seller_id = $1
      `, [application.id]);
      await pool.query(`INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id) VALUES ($1, 'seller.contact_confirmed', 'seller', $2)`, [application.userId, application.id]);
      const outcome = await runChecks(pool, application.id).catch((error) => { console.error('Seller checks failed', (error as Error).message); return 'waiting' as const; });
      response.json({ confirmed: true, movedToReview: outcome === 'moved' });
    } catch (error) {
      console.error('Seller contact confirmation failed', (error as Error).message);
      response.status(503).json({ error: 'The code could not be checked. Try again in a moment.' });
    }
  });

  return router;
}

/** Called right after an application is saved: compares it with others and emails the first code. */
export async function startContactConfirmation(pool: Pool, sellerId: string, userId: string, to: string | null | undefined, name: string) {
  const sent = await sendContactCode(pool, sellerId, to, userId, name);
  // Matches are looked for straight away so staff see them even if the applicant never confirms.
  const outcome = await runChecks(pool, sellerId);
  if (!sent.sent && sent.reason === 'no_email' && outcome !== 'needs_look') {
    await alertReviewers(pool, sellerId, 'needs_look', 'The applicant has no verified email address, so the confirmation code could not be sent. Check the contact details by hand.');
  }
  return sent;
}

/** Once a day, from 08:00 Zambia time, tells reviewers about applications waiting more than 24 hours. */
export async function sendReviewDigest(pool: Pool, now = new Date()) {
  const market = getMarketConfiguration();
  const waiting = await pool.query(`
    SELECT s.display_name, s.seller_type, s.verification_status, a.city, a.contact_confirmed_at, a.duplicate_flags,
           FLOOR(EXTRACT(EPOCH FROM (NOW() - a.accepted_at)) / 3600)::int AS hours
    FROM sellers s JOIN seller_applications a ON a.seller_id = s.id
    WHERE s.verification_status IN ('pending', 'in_review') AND a.country_code = $1 AND a.accepted_at < NOW() - INTERVAL '24 hours'
    ORDER BY a.accepted_at LIMIT 50
  `, [market.countryCode]);
  if (!waiting.rowCount) return 0;
  const lines = waiting.rows.map((row) => {
    const bits = [`${row.display_name} (${row.seller_type === 'business' ? 'business' : 'individual'}, ${row.city})`, `${String(row.verification_status).replace('_', ' ')}, waiting ${row.hours} hours`];
    if (Array.isArray(row.duplicate_flags) && row.duplicate_flags.length) bits.push('possible duplicate');
    if (!row.contact_confirmed_at) bits.push('contact not confirmed');
    return `• ${bits.join(' — ')}`;
  }).join('\n');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lusaka' }).format(now);
  let count = 0;
  const userIds = await reviewerUserIds(pool);
  for (const email of await reviewerEmails(pool)) {
    if (await queueEmail(pool, { to: email, userId: userIds.get(email) ?? null, template: 'seller_review_digest', params: { count: waiting.rowCount ?? 0, lines }, dedupe: { key: `seller-digest:${day}:${email}`, minutes: 20 * 60 } })) count += 1;
  }
  return count;
}

export function startSellerOnboardingJobs(pool: Pool) {
  let running = false;
  setInterval(() => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lusaka', hour: '2-digit', hour12: false }).format(new Date()));
    if (running || hour < 8) return;
    running = true;
    (async () => {
      const lock = await pool.connect();
      try {
        if (!(await lock.query(`SELECT pg_try_advisory_lock(727002) AS ok`)).rows[0].ok) return;
        await sendReviewDigest(pool);
      } finally {
        await lock.query(`SELECT pg_advisory_unlock(727002)`).catch(() => undefined);
        lock.release();
      }
    })().catch((error) => console.error('Seller review digest failed', (error as Error).message)).finally(() => { running = false; });
  }, 15 * 60_000).unref();
}
