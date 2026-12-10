import { createHmac, randomInt } from 'node:crypto';
import express, { type NextFunction, type Response, type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import sharp from 'sharp';
import { requireAnyRole, type AuthenticatedRequest, type UserRole } from './access.js';
import { ensurePlatformUser, findPlatformUserId } from './identity.js';
import { mediaEnabled, privateObjectUrl, putPrivateObject } from './media.js';
import { notifyUser } from './notifications.js';
import { sellerHandoverFeeMinor, sellerHandoverOffered } from './platformDelivery.js';
import { strictLimit } from './traffic.js';

/**
 * Delivery partners (DELIVERY_ENABLED=true).
 *
 * A separate delivery system that plugs into orders. The marketplace hands over an order (a "job");
 * dispatch staff or drivers take it; the driver picks up, then delivers with the buyer's 6-digit
 * delivery code and a photo. Status flows back to the order: picked up → "dispatched", delivered →
 * "completed". Cash-on-delivery money and driver pay are tracked per driver.
 *
 * Drivers are added by email by dispatch staff and sign in with that email (no new sign-in role).
 * The delivery code is never stored: it is worked out from the job id with DELIVERY_CODE_SECRET.
 * Orders with fulfilment "platform_delivery" get a job automatically once the seller confirms them;
 * staff can also create a job for any open order by hand.
 *
 * Variables: DELIVERY_ENABLED, DELIVERY_CODE_SECRET (optional), DELIVERY_DRIVER_SHARE_PERCENT (default 80),
 * DELIVERY_PHOTO_REQUIRED (default true), DELIVERY_AUTO_JOBS (default true).
 */

type Database = Pool | PoolClient;
export const deliveryEnabled = () => process.env.DELIVERY_ENABLED === 'true';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dispatchRoles: UserRole[] = ['super_administrator', 'administrator', 'fulfilment_operator', 'platform_operator'];
const viewRoles: UserRole[] = [...dispatchRoles, 'customer_support', 'finance_operator', 'auditor'];
const moneyRoles: UserRole[] = ['super_administrator', 'administrator', 'finance_operator'];
const vehicles = ['motorbike', 'car', 'van', 'bicycle', 'on_foot'];
const openJobStatuses = ['unassigned', 'assigned', 'accepted', 'picked_up'];
const maxActiveJobs = 3;
const maxWrongCodes = 5;

const secret = () => process.env.DELIVERY_CODE_SECRET || process.env.SELLER_CODE_SECRET || process.env.DATABASE_URL || 'katondo-development-secret';
const photoRequired = () => process.env.DELIVERY_PHOTO_REQUIRED !== 'false';
const driverShare = () => Math.min(100, Math.max(0, Number(process.env.DELIVERY_DRIVER_SHARE_PERCENT ?? 80) || 0));

/** The buyer's delivery code for a job. Worked out, not stored. */
export function deliveryCode(jobId: string) {
  const digest = createHmac('sha256', secret()).update(`delivery:${jobId}`).digest('hex');
  return String(Number.parseInt(digest.slice(0, 10), 16) % 1_000_000).padStart(6, '0');
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function zambianPhone(value: unknown) {
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\s\-().]/g, '').match(/^(?:\+?260|0)?([79][0-9]{8})$/);
  return match ? `+260${match[1]}` : null;
}

function newReference() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `DL-${part()}-${part()}`;
}

async function addEvent(database: Database, jobId: string, status: string, actor: 'driver' | 'staff' | 'system', userId: string | null, note?: string | null) {
  await database.query(`INSERT INTO delivery_events (job_id, status, actor, actor_user_id, note) VALUES ($1, $2, $3, $4, $5)`, [jobId, status, actor, userId, note ?? null]);
}

type Overrides = { feeMinor?: number | null; sellerFeeMinor?: number; handedOverBySeller?: boolean; pickupName?: string | null; pickupAddress?: string | null; pickupPhone?: string | null; dropoffAddress?: string | null; dropoffPhone?: string | null; driverPayMinor?: number | null };
export class DeliveryError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

/** Creates the delivery job for an order. Used by dispatch staff and by the automatic hand-over. */
export async function createJobForOrder(database: Database, orderId: string, overrides: Overrides, createdBy: string | null) {
  const order = (await database.query(`
    SELECT o.id, o.status, o.fulfilment, o.listing_title, o.total_minor, o.delivery_fee_minor, o.currency, o.delivery_address, o.delivery_line,
           o.delivery_place_id, o.delivery_lat, o.delivery_lng, o.delivery_landmark, o.contact_phone, o.buyer_display_name, o.payment_method, o.payment_status,
           s.display_name AS seller_name, s.pickup_address, s.pickup_phone, s.pickup_lat, s.pickup_lng, s.pickup_landmark
    FROM orders o JOIN sellers s ON s.id = o.seller_id WHERE o.id = $1
  `, [orderId])).rows[0];
  if (!order) throw new DeliveryError('Order not found.', 404);
  if (!['confirmed', 'ready_for_collection'].includes(order.status)) throw new DeliveryError('This order isn’t at the stage where a driver can take it. The seller must confirm it first.', 409);
  const pickupAddress = overrides.pickupAddress ?? order.pickup_address;
  const dropoffAddress = overrides.dropoffAddress ?? order.delivery_line ?? order.delivery_address;
  if (!pickupAddress && order.pickup_lat === null) throw new DeliveryError('Add the seller’s pickup address so the driver knows where to collect.');
  if (!dropoffAddress && order.delivery_lat === null) throw new DeliveryError('This order has no delivery address. Add the buyer’s address.');
  const fee = overrides.feeMinor ?? Number(order.delivery_fee_minor);
  const pay = overrides.driverPayMinor ?? Math.round(fee * driverShare() / 100);
  const cod = order.payment_method === 'katondo' && order.payment_status === 'paid' ? 0 : Number(order.total_minor);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = (await database.query(`
        INSERT INTO delivery_jobs (order_id, reference, pickup_name, pickup_address, pickup_phone, dropoff_name, dropoff_address, dropoff_phone, dropoff_place_id,
                                   item_summary, currency, delivery_fee_minor, driver_pay_minor, cod_amount_minor, created_by,
                                   pickup_lat, pickup_lng, pickup_landmark, dropoff_lat, dropoff_lng, dropoff_landmark, seller_fee_minor, handed_over_by_seller)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
        ON CONFLICT (order_id) DO NOTHING RETURNING id
      `, [orderId, newReference(), overrides.pickupName ?? order.seller_name, pickupAddress, overrides.pickupPhone ?? order.pickup_phone, order.buyer_display_name,
        dropoffAddress, overrides.dropoffPhone ?? order.contact_phone, order.delivery_place_id, String(order.listing_title).slice(0, 300), String(order.currency).trim(), fee, pay, cod, createdBy,
        order.pickup_lat, order.pickup_lng, order.pickup_landmark, order.delivery_lat, order.delivery_lng, order.delivery_landmark, overrides.sellerFeeMinor ?? 0, overrides.handedOverBySeller ?? false])).rows[0];
      if (!created) throw new DeliveryError('This order already has a delivery job.', 409);
      await addEvent(database, created.id, 'unassigned', createdBy ? 'staff' : 'system', createdBy, createdBy ? 'Job created by dispatch.' : 'Handed over by the marketplace.');
      return created.id as string;
    } catch (error) {
      if ((error as { code?: string }).code !== '23505' || !String((error as { constraint?: string }).constraint).includes('reference')) throw error;
    }
  }
  throw new Error('Could not make a job reference.');
}

const jobSelect = `
  SELECT j.*, o.reference AS order_reference, o.buyer_user_id, o.status AS order_status, d.full_name AS driver_name, d.phone AS driver_phone, pl.district AS dropoff_area
  FROM delivery_jobs j JOIN orders o ON o.id = j.order_id
  LEFT JOIN drivers d ON d.id = j.driver_id LEFT JOIN analytics.places pl ON pl.id = j.dropoff_place_id
`;

type JobRow = Record<string, any>;
const iso = (value: Date | null) => (value ? value.toISOString() : null);

function baseJob(row: JobRow) {
  return {
    id: row.id, reference: row.reference, orderReference: row.order_reference, status: row.status, itemSummary: row.item_summary, currency: String(row.currency).trim(),
    sellerFeeMinor: Number(row.seller_fee_minor ?? 0), handedOverBySeller: Boolean(row.handed_over_by_seller), deliveryFeeMinor: Number(row.delivery_fee_minor), driverPayMinor: Number(row.driver_pay_minor), cashToCollectMinor: Number(row.cod_amount_minor), cashCollectedMinor: Number(row.cod_collected_minor),
    createdAt: iso(row.created_at), assignedAt: iso(row.assigned_at), acceptedAt: iso(row.accepted_at), pickedUpAt: iso(row.picked_up_at), deliveredAt: iso(row.delivered_at), failedAt: iso(row.failed_at), failureReason: row.failure_reason,
  };
}

function place(row: JobRow, side: 'pickup' | 'dropoff') {
  const lat = row[`${side}_lat`];
  return { name: row[`${side}_name`], address: row[`${side}_address`], phone: row[`${side}_phone`], landmark: row[`${side}_landmark`] ?? null, pin: lat === null || lat === undefined ? null : { lat, lng: row[`${side}_lng`] } };
}

/** What a driver sees. Addresses and phone numbers appear only once the job is theirs. */
function driverJob(row: JobRow, mine: boolean) {
  return {
    ...baseJob(row),
    dropoffArea: row.dropoff_area ?? null,
    ...(mine ? {
      pickup: place(row, 'pickup'), dropoff: place(row, 'dropoff'),
      hasProof: Boolean(row.proof_key), codeLocked: Boolean(row.code_locked_at),
    } : {}),
  };
}

function staffJob(row: JobRow) {
  const late = (row.status === 'unassigned' && Date.now() - row.created_at.getTime() > 30 * 60_000)
    || (row.status === 'assigned' && row.assigned_at && Date.now() - row.assigned_at.getTime() > 30 * 60_000)
    || (row.status === 'picked_up' && row.picked_up_at && Date.now() - row.picked_up_at.getTime() > 4 * 3_600_000);
  return {
    ...baseJob(row), orderId: row.order_id, driverId: row.driver_id, driverName: row.driver_name, driverPhone: row.driver_phone, late: Boolean(late),
    pickup: place(row, 'pickup'), dropoff: place(row, 'dropoff'), dropoffArea: row.dropoff_area ?? null,
    hasProof: Boolean(row.proof_key), codeLocked: Boolean(row.code_locked_at), codeAttempts: row.code_attempts,
  };
}

async function balances(database: Database, driverId: string) {
  const row = (await database.query(`
    SELECT
      COALESCE((SELECT SUM(driver_pay_minor) FROM delivery_jobs WHERE driver_id = $1 AND status = 'delivered'), 0)::bigint AS earned,
      COALESCE((SELECT SUM(amount_minor) FROM delivery_driver_payments WHERE driver_id = $1), 0)::bigint AS paid,
      COALESCE((SELECT SUM(cod_collected_minor) FROM delivery_jobs WHERE driver_id = $1 AND status = 'delivered'), 0)::bigint AS collected,
      COALESCE((SELECT SUM(amount_minor) FROM delivery_cash_handovers WHERE driver_id = $1), 0)::bigint AS handed,
      (SELECT COUNT(*) FROM delivery_jobs WHERE driver_id = $1 AND status = 'delivered')::int AS deliveries
  `, [driverId])).rows[0];
  const earned = Number(row.earned); const paid = Number(row.paid); const collected = Number(row.collected); const handed = Number(row.handed);
  return { earnedMinor: earned, paidMinor: paid, owedToDriverMinor: earned - paid, cashCollectedMinor: collected, cashHandedInMinor: handed, cashHeldMinor: collected - handed, deliveries: Number(row.deliveries) };
}

/** Balances for many drivers in one query, so a page of drivers costs one round trip, not one each. */
async function balancesFor(database: Database, driverIds: string[]) {
  const result = new Map<string, Awaited<ReturnType<typeof balances>>>();
  const zero = { earnedMinor: 0, paidMinor: 0, owedToDriverMinor: 0, cashCollectedMinor: 0, cashHandedInMinor: 0, cashHeldMinor: 0, deliveries: 0 };
  for (const id of driverIds) result.set(id, { ...zero });
  if (driverIds.length === 0) return result;
  const rows = (await database.query(`
    SELECT d.id,
      COALESCE(j.earned, 0)::bigint AS earned, COALESCE(j.collected, 0)::bigint AS collected, COALESCE(j.deliveries, 0)::int AS deliveries,
      COALESCE((SELECT SUM(amount_minor) FROM delivery_driver_payments WHERE driver_id = d.id), 0)::bigint AS paid,
      COALESCE((SELECT SUM(amount_minor) FROM delivery_cash_handovers WHERE driver_id = d.id), 0)::bigint AS handed
    FROM drivers d
    LEFT JOIN (SELECT driver_id, SUM(driver_pay_minor) AS earned, SUM(cod_collected_minor) AS collected, COUNT(*) AS deliveries
               FROM delivery_jobs WHERE status = 'delivered' AND driver_id = ANY($1::uuid[]) GROUP BY driver_id) j ON j.driver_id = d.id
    WHERE d.id = ANY($1::uuid[])
  `, [driverIds])).rows;
  for (const row of rows) {
    const earned = Number(row.earned); const paid = Number(row.paid); const collected = Number(row.collected); const handed = Number(row.handed);
    result.set(row.id, { earnedMinor: earned, paidMinor: paid, owedToDriverMinor: earned - paid, cashCollectedMinor: collected, cashHandedInMinor: handed, cashHeldMinor: collected - handed, deliveries: Number(row.deliveries) });
  }
  return result;
}

const pageNumber = (value: unknown, fallback: number, max: number) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 1 ? Math.min(number, max) : fallback;
};
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

export function createDeliveryRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const requireDelivery = (_request: express.Request, response: Response, next: NextFunction) => {
    if (!deliveryEnabled()) return void response.status(404).json({ error: 'Delivery isn’t switched on yet.' });
    next();
  };

  /* ---------------- Driver ---------------- */

  type DriverRow = { id: string; user_id: string; full_name: string; phone: string; vehicle_type: string; plate: string | null; status: string; on_duty: boolean };

  async function driverFor(request: AuthenticatedRequest): Promise<DriverRow | null> {
    const userId = await ensurePlatformUser(pool, request.user!);
    const found = (await pool.query(`SELECT * FROM drivers WHERE user_id = $1 AND status <> 'removed'`, [userId])).rows[0];
    if (found) return found;
    const email = request.user!.emailVerified ? request.user!.email?.toLowerCase() : null;
    if (!email) return null;
    return (await pool.query(`UPDATE drivers SET user_id = $1, updated_at = NOW() WHERE user_id IS NULL AND email = $2 AND status <> 'removed' RETURNING *`, [userId, email])).rows[0] ?? null;
  }

  const requireDriver = async (request: AuthenticatedRequest, response: Response, next: NextFunction) => {
    try {
      const driver = await driverFor(request);
      if (!driver) return void response.status(403).json({ error: 'This account isn’t set up as a delivery driver. Ask dispatch to add your email.' });
      if (driver.status !== 'active') return void response.status(403).json({ error: 'Your driver account is paused. Contact dispatch.' });
      (request as AuthenticatedRequest & { driver?: DriverRow }).driver = driver;
      next();
    } catch (error) {
      console.error('Driver check failed', (error as Error).message);
      response.status(503).json({ error: 'Couldn’t check your driver account. Try again.' });
    }
  };
  const me = (request: AuthenticatedRequest) => (request as AuthenticatedRequest & { driver: DriverRow }).driver;

  router.get('/api/driver/me', authenticate, requireDelivery, requireDriver, async (request: AuthenticatedRequest, response) => {
    const driver = me(request);
    response.json({ driver: { id: driver.id, name: driver.full_name, phone: driver.phone, vehicle: driver.vehicle_type, plate: driver.plate, onDuty: driver.on_duty }, balances: await balances(pool, driver.id), photoRequired: photoRequired() });
  });

  router.put('/api/driver/duty', authenticate, requireDelivery, requireDriver, async (request: AuthenticatedRequest, response) => {
    const onDuty = request.body?.onDuty === true;
    await pool.query(`UPDATE drivers SET on_duty = $2, updated_at = NOW() WHERE id = $1`, [me(request).id, onDuty]);
    response.json({ onDuty });
  });

  router.get('/api/driver/jobs', authenticate, requireDelivery, requireDriver, async (request: AuthenticatedRequest, response) => {
    const driver = me(request);
    const mine = (await pool.query(`${jobSelect} WHERE j.driver_id = $1 AND j.status IN ('assigned', 'accepted', 'picked_up') ORDER BY j.created_at`, [driver.id])).rows;
    const available = driver.on_duty && mine.length < maxActiveJobs
      ? (await pool.query(`${jobSelect} WHERE j.status = 'unassigned' ORDER BY j.created_at LIMIT 30`)).rows : [];
    const recent = (await pool.query(`${jobSelect} WHERE j.driver_id = $1 AND j.status IN ('delivered', 'failed') ORDER BY COALESCE(j.delivered_at, j.failed_at) DESC LIMIT 15`, [driver.id])).rows;
    response.json({ onDuty: driver.on_duty, mine: mine.map((row) => driverJob(row, true)), available: available.map((row) => driverJob(row, false)), recent: recent.map((row) => driverJob(row, false)) });
  });

  router.get('/api/driver/earnings', authenticate, requireDelivery, requireDriver, async (request: AuthenticatedRequest, response) => {
    const driver = me(request);
    const [cash, pay] = await Promise.all([
      pool.query(`SELECT amount_minor, note, created_at FROM delivery_cash_handovers WHERE driver_id = $1 ORDER BY created_at DESC LIMIT 20`, [driver.id]),
      pool.query(`SELECT amount_minor, note, created_at FROM delivery_driver_payments WHERE driver_id = $1 ORDER BY created_at DESC LIMIT 20`, [driver.id]),
    ]);
    const delivered = (await pool.query(`${jobSelect} WHERE j.driver_id = $1 AND j.status = 'delivered' ORDER BY j.delivered_at DESC LIMIT 30`, [driver.id])).rows;
    response.json({
      balances: await balances(pool, driver.id), delivered: delivered.map((row) => driverJob(row, false)),
      handovers: cash.rows.map((row) => ({ amountMinor: Number(row.amount_minor), note: row.note, at: iso(row.created_at) })),
      payments: pay.rows.map((row) => ({ amountMinor: Number(row.amount_minor), note: row.note, at: iso(row.created_at) })),
    });
  });

  /** Moves one job a step. Every step checks the job is this driver's and in the right state, with the row locked. */
  async function step(request: AuthenticatedRequest, response: Response, action: 'claim' | 'accept' | 'decline' | 'pickup' | 'fail') {
    const driver = me(request);
    const jobId = String(request.params.jobId);
    if (!uuidPattern.test(jobId)) return void response.status(404).json({ error: 'Job not found.' });
    const reason = cleanText(request.body?.reason, 300);
    if (action === 'fail' && (!reason || reason.length < 3)) return void response.status(400).json({ error: 'Say briefly why you couldn’t deliver, like “Buyer not answering”.' });
    const client = await pool.connect();
    let notice: { userId: string; kind: string; title: string; body: string; url: string } | null = null;
    try {
      const userId = await ensurePlatformUser(client, request.user!);
      await client.query('BEGIN');
      const job = (await client.query(`SELECT j.*, o.buyer_user_id, o.reference AS order_reference, o.status AS order_status FROM delivery_jobs j JOIN orders o ON o.id = j.order_id WHERE j.id = $1 FOR UPDATE OF j`, [jobId])).rows[0];
      const own = job?.driver_id === driver.id;
      const wrongState = async (message: string) => { await client.query('ROLLBACK'); return void response.status(409).json({ error: message }); };
      if (!job || (action !== 'claim' && !own)) { await client.query('ROLLBACK'); return void response.status(404).json({ error: 'Job not found.' }); }

      if (action === 'claim') {
        if (job.status !== 'unassigned') return await wrongState('Another driver has already taken this job.');
        if (!driver.on_duty) return await wrongState('Go on duty to take jobs.');
        const active = (await client.query(`SELECT COUNT(*)::int AS count FROM delivery_jobs WHERE driver_id = $1 AND status IN ('assigned', 'accepted', 'picked_up')`, [driver.id])).rows[0].count;
        if (active >= maxActiveJobs) return await wrongState(`You already have ${maxActiveJobs} jobs. Finish one first.`);
        await client.query(`UPDATE delivery_jobs SET driver_id = $2, status = 'accepted', assigned_at = NOW(), accepted_at = NOW(), updated_at = NOW() WHERE id = $1`, [jobId, driver.id]);
        await addEvent(client, jobId, 'accepted', 'driver', userId, 'Taken from the open jobs.');
      } else if (action === 'accept') {
        if (job.status !== 'assigned') return await wrongState('This job has moved on. Reload to see where it is.');
        await client.query(`UPDATE delivery_jobs SET status = 'accepted', accepted_at = NOW(), updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'accepted', 'driver', userId);
      } else if (action === 'decline') {
        if (job.status !== 'assigned') return await wrongState('This job has moved on. Reload to see where it is.');
        await client.query(`UPDATE delivery_jobs SET status = 'unassigned', driver_id = NULL, assigned_at = NULL, updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'unassigned', 'driver', userId, reason ?? 'Driver declined.');
      } else if (action === 'pickup') {
        if (job.status !== 'accepted') return await wrongState('Accept the job before picking up.');
        await client.query(`UPDATE delivery_jobs SET status = 'picked_up', picked_up_at = NOW(), updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'picked_up', 'driver', userId);
        if (['confirmed', 'ready_for_collection'].includes(job.order_status)) {
          await client.query(`UPDATE orders SET status = 'dispatched', dispatched_at = NOW(), updated_at = NOW() WHERE id = $1`, [job.order_id]);
          await client.query(`INSERT INTO order_events (order_id, status, actor, actor_user_id, note) VALUES ($1, 'dispatched', 'system', $2, 'Picked up by a delivery driver.')`, [job.order_id, userId]);
        }
        notice = { userId: job.buyer_user_id, kind: 'delivery_on_the_way', title: 'Your order is on its way', body: `${driver.full_name} has picked up order ${job.order_reference}. Have your delivery code ready.`, url: `/orders/${job.order_id}` };
      } else {
        if (!['accepted', 'picked_up'].includes(job.status)) return await wrongState('This job has moved on. Reload to see where it is.');
        await client.query(`UPDATE delivery_jobs SET status = 'failed', failed_at = NOW(), failure_reason = $2, updated_at = NOW() WHERE id = $1`, [jobId, reason]);
        await addEvent(client, jobId, 'failed', 'driver', userId, reason);
        notice = { userId: job.buyer_user_id, kind: 'delivery_problem', title: 'We couldn’t deliver your order', body: `Order ${job.order_reference}: ${reason}. Delivery support will be in touch.`, url: `/orders/${job.order_id}` };
      }
      await client.query('COMMIT');
      response.json({ ok: true });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Delivery step failed', (error as Error).message);
      if (!response.headersSent) response.status(503).json({ error: 'That didn’t save. Try again in a moment.' });
    } finally {
      client.release();
    }
    if (notice) void notifyUser(pool, notice);
  }

  for (const action of ['claim', 'accept', 'decline', 'pickup', 'fail'] as const) {
    router.post(`/api/driver/jobs/:jobId/${action}`, authenticate, requireDelivery, requireDriver, (request: AuthenticatedRequest, response) => void step(request, response, action));
  }

  /** The drop-off photo. Re-encoded and stripped of hidden details (such as GPS), kept private. */
  router.post('/api/driver/jobs/:jobId/proof', authenticate, requireDelivery, requireDriver, express.raw({ type: () => true, limit: 10 * 1024 * 1024 }), async (request: AuthenticatedRequest, response) => {
    const jobId = String(request.params.jobId);
    const body = request.body as Buffer;
    if (!uuidPattern.test(jobId) || !Buffer.isBuffer(body) || !body.length) return void response.status(400).json({ error: 'Take a photo of the delivered item.' });
    if (!mediaEnabled()) return void response.status(503).json({ error: 'Photo uploads aren’t switched on yet.' });
    const job = (await pool.query(`SELECT status, driver_id FROM delivery_jobs WHERE id = $1`, [jobId])).rows[0];
    if (!job || job.driver_id !== me(request).id) return void response.status(404).json({ error: 'Job not found.' });
    if (job.status !== 'picked_up') return void response.status(409).json({ error: 'Pick the item up before adding the delivery photo.' });
    let data: Buffer;
    try {
      data = await sharp(body, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate().resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    } catch {
      return void response.status(415).json({ error: 'That file isn’t a photo we can read. Take the photo again.' });
    }
    try {
      const key = `delivery/${jobId}/proof.webp`;
      await putPrivateObject(key, data, 'image/webp');
      await pool.query(`UPDATE delivery_jobs SET proof_key = $2, updated_at = NOW() WHERE id = $1`, [jobId, key]);
      response.json({ ok: true });
    } catch (error) {
      console.error('Proof photo failed', (error as Error).message);
      response.status(503).json({ error: 'The photo didn’t upload. Try again.' });
    }
  });

  router.post('/api/driver/jobs/:jobId/deliver', authenticate, requireDelivery, requireDriver, strictLimit('delivery-code', 40, 10 * 60_000), async (request: AuthenticatedRequest, response) => {
    const driver = me(request);
    const jobId = String(request.params.jobId);
    if (!uuidPattern.test(jobId)) return void response.status(404).json({ error: 'Job not found.' });
    const code = typeof request.body?.code === 'string' ? request.body.code.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) return void response.status(400).json({ error: 'Enter the buyer’s 6-digit delivery code.' });
    const client = await pool.connect();
    let notice: { userId: string; kind: string; title: string; body: string; url: string } | null = null;
    try {
      const userId = await ensurePlatformUser(client, request.user!);
      await client.query('BEGIN');
      const job = (await client.query(`SELECT j.*, o.buyer_user_id, o.reference AS order_reference FROM delivery_jobs j JOIN orders o ON o.id = j.order_id WHERE j.id = $1 FOR UPDATE OF j`, [jobId])).rows[0];
      if (!job || job.driver_id !== driver.id) { await client.query('ROLLBACK'); return void response.status(404).json({ error: 'Job not found.' }); }
      if (job.status !== 'picked_up') { await client.query('ROLLBACK'); return void response.status(409).json({ error: 'This job isn’t out for delivery. Reload to see where it is.' }); }
      if (job.code_locked_at) { await client.query('ROLLBACK'); return void response.status(423).json({ error: 'Too many wrong codes. Call dispatch to unlock this delivery.' }); }
      if (code !== deliveryCode(jobId)) {
        const attempts = job.code_attempts + 1;
        const locked = attempts >= maxWrongCodes;
        await client.query(`UPDATE delivery_jobs SET code_attempts = $2, code_locked_at = ${locked ? 'NOW()' : 'NULL'}, updated_at = NOW() WHERE id = $1`, [jobId, attempts]);
        await addEvent(client, jobId, 'code_wrong', 'driver', userId, locked ? 'Locked after too many wrong codes.' : null);
        await client.query('COMMIT');
        return void response.status(400).json({ error: locked ? 'Too many wrong codes. Call dispatch to unlock this delivery.' : `That code isn’t right. ${maxWrongCodes - attempts} ${maxWrongCodes - attempts === 1 ? 'try' : 'tries'} left.` });
      }
      if (photoRequired() && !job.proof_key) { await client.query('ROLLBACK'); return void response.status(400).json({ error: 'Add a photo of the delivered item first.' }); }
      const cash = Number(job.cod_amount_minor);
      if (cash > 0 && request.body?.cashCollected !== true) { await client.query('ROLLBACK'); return void response.status(400).json({ error: 'Confirm you collected the cash from the buyer.' }); }
      await client.query(`UPDATE delivery_jobs SET status = 'delivered', delivered_at = NOW(), cod_collected_minor = $2, updated_at = NOW() WHERE id = $1`, [jobId, cash]);
      await addEvent(client, jobId, 'delivered', 'driver', userId, cash > 0 ? 'Delivered; cash collected.' : null);
      const done = await client.query(`UPDATE orders SET status = 'completed', completed_at = NOW(), completed_by = 'staff', updated_at = NOW() WHERE id = $1 AND status IN ('confirmed', 'ready_for_collection', 'dispatched')`, [job.order_id]);
      if (done.rowCount) await client.query(`INSERT INTO order_events (order_id, status, actor, actor_user_id, note) VALUES ($1, 'completed', 'system', $2, 'Delivered. The buyer’s delivery code was confirmed.')`, [job.order_id, userId]);
      await client.query('COMMIT');
      response.json({ ok: true });
      notice = { userId: job.buyer_user_id, kind: 'delivery_done', title: 'Your order was delivered', body: `Order ${job.order_reference} has been delivered. Thanks for shopping on Katondo.`, url: `/orders/${job.order_id}` };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Delivery completion failed', (error as Error).message);
      if (!response.headersSent) response.status(503).json({ error: 'That didn’t save. Try again in a moment.' });
    } finally {
      client.release();
    }
    if (notice) void notifyUser(pool, notice);
  });

  /* ---------------- Buyer ---------------- */

  router.get('/api/orders/:orderId/delivery', authenticate, requireDelivery, async (request: AuthenticatedRequest, response) => {
    const orderId = String(request.params.orderId);
    if (!uuidPattern.test(orderId)) return void response.status(404).json({ error: 'No delivery for this order.' });
    const userId = await findPlatformUserId(pool, request.user!);
    const row = userId ? (await pool.query(`${jobSelect} WHERE j.order_id = $1 AND o.buyer_user_id = $2`, [orderId, userId])).rows[0] : null;
    if (!row) return void response.status(404).json({ error: 'No delivery for this order.' });
    const events = (await pool.query(`SELECT status, created_at FROM delivery_events WHERE job_id = $1 AND status <> 'code_wrong' ORDER BY created_at`, [row.id])).rows;
    // The code is shown only while a driver has the job, and only to the buyer.
    const showCode = ['accepted', 'picked_up'].includes(row.status);
    response.json({
      reference: row.reference, status: row.status, driverName: row.driver_name ? String(row.driver_name).split(' ')[0] : null,
      deliveryCode: showCode ? deliveryCode(row.id) : null, events: events.map((event) => ({ status: event.status, at: iso(event.created_at) })),
    });
  });

  /* ---------------- Seller hands a confirmed order to Katondo ---------------- */

  router.post('/api/orders/:orderId/handover', authenticate, requireDelivery, async (request: AuthenticatedRequest, response) => {
    const orderId = String(request.params.orderId);
    if (!sellerHandoverOffered()) return void response.status(404).json({ error: 'Katondo delivery isn’t available right now.' });
    if (!uuidPattern.test(orderId)) return void response.status(404).json({ error: 'Order not found.' });
    const client = await pool.connect();
    let buyerId: string | null = null; let reference = '';
    try {
      const userId = await ensurePlatformUser(client, request.user!);
      await client.query('BEGIN');
      const order = (await client.query(`SELECT o.id, o.status, o.fulfilment, o.reference, o.buyer_user_id, s.user_id AS seller_user_id FROM orders o JOIN sellers s ON s.id = o.seller_id WHERE o.id = $1 FOR UPDATE OF o`, [orderId])).rows[0];
      if (!order || order.seller_user_id !== userId) { await client.query('ROLLBACK'); return void response.status(404).json({ error: 'Order not found.' }); }
      if (order.fulfilment !== 'seller_delivery' || order.status !== 'confirmed') { await client.query('ROLLBACK'); return void response.status(409).json({ error: 'Only a confirmed order you were going to deliver yourself can be handed to Katondo.' }); }
      const fee = sellerHandoverFeeMinor();
      // Driver pay is the standard share of Katondo's fee, since the buyer's delivery fee stays with the seller.
      const jobId = await createJobForOrder(client, orderId, { feeMinor: fee, sellerFeeMinor: fee, handedOverBySeller: true, driverPayMinor: Math.round(fee * driverShare() / 100) }, null);
      await client.query(`UPDATE orders SET fulfilment = 'platform_delivery', updated_at = NOW() WHERE id = $1`, [orderId]);
      await client.query(`INSERT INTO order_events (order_id, status, actor, actor_user_id, note) VALUES ($1, 'confirmed', 'seller', $2, $3)`, [orderId, userId, `The seller handed delivery to Katondo (fee ${(fee / 100).toFixed(2)}).`]);
      await client.query('COMMIT');
      buyerId = order.buyer_user_id; reference = order.reference;
      response.json({ ok: true, jobId, feeMinor: fee });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof DeliveryError) return void response.status(error.status).json({ error: error.message });
      console.error('Seller handover failed', (error as Error).message);
      if (!response.headersSent) response.status(503).json({ error: 'That didn’t save. Try again.' });
    } finally { client.release(); }
    if (buyerId) void notifyUser(pool, { userId: buyerId, kind: 'delivery_handover', title: 'A Katondo driver will deliver your order', body: `${reference}: the seller asked Katondo to deliver it. You’ll get a code to give the driver.`, url: '/orders' });
  });

  /* ---------------- Dispatch (staff) ---------------- */

  const staffView = [authenticate, requireDelivery, requireAnyRole(viewRoles)];
  const staffDispatch = [authenticate, requireDelivery, requireAnyRole(dispatchRoles)];
  const staffMoney = [authenticate, requireDelivery, requireAnyRole(moneyRoles)];

  /** The numbers and the short "needs attention" list for the dispatch overview. Never returns a full list. */
  /** What this person may do in dispatch, so the screens only offer buttons that will work. */
  router.get('/api/admin/delivery/me', ...staffView, (request: AuthenticatedRequest, response) => {
    const roles = request.user!.roles;
    response.json({ canChange: roles.some((role) => dispatchRoles.includes(role)), canPay: roles.some((role) => moneyRoles.includes(role)) });
  });

  router.get('/api/admin/delivery/summary', ...staffView, async (_request, response) => {
    const [counts, today, week, drivers, money, attention] = await Promise.all([
      pool.query(`SELECT status, COUNT(*)::int AS count FROM delivery_jobs GROUP BY status`),
      pool.query(`SELECT COUNT(*) FILTER (WHERE status = 'delivered' AND delivered_at >= date_trunc('day', NOW() AT TIME ZONE 'Africa/Lusaka') AT TIME ZONE 'Africa/Lusaka')::int AS delivered,
                         COUNT(*) FILTER (WHERE status = 'failed' AND failed_at >= date_trunc('day', NOW() AT TIME ZONE 'Africa/Lusaka') AT TIME ZONE 'Africa/Lusaka')::int AS failed,
                         COUNT(*) FILTER (WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'Africa/Lusaka') AT TIME ZONE 'Africa/Lusaka')::int AS created
                  FROM delivery_jobs WHERE created_at >= NOW() - INTERVAL '2 days' OR delivered_at >= NOW() - INTERVAL '2 days' OR failed_at >= NOW() - INTERVAL '2 days'`),
      pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, COALESCE(c.delivered, 0)::int AS delivered, COALESCE(c.failed, 0)::int AS failed
                  FROM generate_series((NOW() AT TIME ZONE 'Africa/Lusaka')::date - 6, (NOW() AT TIME ZONE 'Africa/Lusaka')::date, '1 day') AS day
                  LEFT JOIN (SELECT (COALESCE(delivered_at, failed_at) AT TIME ZONE 'Africa/Lusaka')::date AS d,
                                    COUNT(*) FILTER (WHERE status = 'delivered') AS delivered, COUNT(*) FILTER (WHERE status = 'failed') AS failed
                             FROM delivery_jobs WHERE status IN ('delivered', 'failed') AND COALESCE(delivered_at, failed_at) >= NOW() - INTERVAL '8 days' GROUP BY 1) c ON c.d = day
                  ORDER BY day`),
      pool.query(`SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active, COUNT(*) FILTER (WHERE status = 'active' AND on_duty)::int AS on_duty,
                         COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended FROM drivers WHERE status <> 'removed'`),
      pool.query(`SELECT
        COALESCE((SELECT SUM(cod_collected_minor) FROM delivery_jobs WHERE status = 'delivered'), 0)::bigint - COALESCE((SELECT SUM(amount_minor) FROM delivery_cash_handovers), 0)::bigint AS cash_held,
        COALESCE((SELECT SUM(driver_pay_minor) FROM delivery_jobs WHERE status = 'delivered'), 0)::bigint - COALESCE((SELECT SUM(amount_minor) FROM delivery_driver_payments), 0)::bigint AS owed`),
      pool.query(`${jobSelect} WHERE j.status IN ('unassigned', 'assigned', 'picked_up', 'accepted', 'failed')
                    AND (j.code_locked_at IS NOT NULL
                      OR (j.status = 'unassigned' AND j.created_at < NOW() - INTERVAL '30 minutes')
                      OR (j.status = 'assigned' AND j.assigned_at < NOW() - INTERVAL '30 minutes')
                      OR (j.status = 'picked_up' AND j.picked_up_at < NOW() - INTERVAL '4 hours')
                      OR (j.status = 'failed' AND j.failed_at > NOW() - INTERVAL '3 days'))
                  ORDER BY (j.code_locked_at IS NOT NULL) DESC, j.created_at ASC LIMIT 8`),
    ]);
    const byStatus: Record<string, number> = Object.fromEntries(counts.rows.map((row) => [row.status, row.count]));
    const attentionTotal = (await pool.query(`SELECT COUNT(*)::int AS n FROM delivery_jobs j WHERE j.status IN ('unassigned', 'assigned', 'picked_up', 'accepted', 'failed')
                    AND (j.code_locked_at IS NOT NULL OR (j.status = 'unassigned' AND j.created_at < NOW() - INTERVAL '30 minutes') OR (j.status = 'assigned' AND j.assigned_at < NOW() - INTERVAL '30 minutes')
                      OR (j.status = 'picked_up' AND j.picked_up_at < NOW() - INTERVAL '4 hours') OR (j.status = 'failed' AND j.failed_at > NOW() - INTERVAL '3 days'))`)).rows[0].n;
    response.json({
      counts: byStatus,
      today: { created: today.rows[0]?.created ?? 0, delivered: today.rows[0]?.delivered ?? 0, failed: today.rows[0]?.failed ?? 0 },
      week: week.rows,
      drivers: { active: drivers.rows[0].active, onDuty: drivers.rows[0].on_duty, suspended: drivers.rows[0].suspended },
      cashHeldMinor: Number(money.rows[0].cash_held), owedToDriversMinor: Number(money.rows[0].owed),
      attention: { total: attentionTotal, jobs: attention.rows.map(staffJob) },
    });
  });

  /**
   * One page of jobs. status: open | done | all | one status. q searches reference, order reference, item, driver name.
   * attention=1 narrows to jobs that need someone. page/pageSize (max 50). Counts are for the whole table, not the page.
   */
  router.get('/api/admin/delivery/jobs', ...staffView, async (request, response) => {
    const filter = String(request.query.status ?? 'open');
    const everyStatus = openJobStatuses.concat(['delivered', 'failed', 'cancelled']);
    const statuses = filter === 'open' ? openJobStatuses : filter === 'done' ? ['delivered', 'failed', 'cancelled'] : filter === 'all' ? everyStatus : everyStatus.includes(filter) ? [filter] : openJobStatuses;
    const pageSize = pageNumber(request.query.pageSize, 25, 50);
    const page = pageNumber(request.query.page, 1, 10_000);
    const where = ['j.status = ANY($1::text[])']; const values: unknown[] = [statuses];
    const search = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 80) : '';
    if (search) { values.push(likePattern(search)); where.push(`(j.reference ILIKE $${values.length} OR o.reference ILIKE $${values.length} OR j.item_summary ILIKE $${values.length} OR d.full_name ILIKE $${values.length} OR j.dropoff_address ILIKE $${values.length})`); }
    const driverId = String(request.query.driverId ?? '');
    if (driverId === 'none') where.push('j.driver_id IS NULL');
    else if (uuidPattern.test(driverId)) { values.push(driverId); where.push(`j.driver_id = $${values.length}`); }
    if (request.query.attention === '1') where.push(`(j.code_locked_at IS NOT NULL OR (j.status = 'unassigned' AND j.created_at < NOW() - INTERVAL '30 minutes') OR (j.status = 'assigned' AND j.assigned_at < NOW() - INTERVAL '30 minutes') OR (j.status = 'picked_up' AND j.picked_up_at < NOW() - INTERVAL '4 hours') OR j.status = 'failed')`);
    const from = `FROM delivery_jobs j JOIN orders o ON o.id = j.order_id LEFT JOIN drivers d ON d.id = j.driver_id`;
    const total = (await pool.query(`SELECT COUNT(*)::int AS n ${from} WHERE ${where.join(' AND ')}`, values)).rows[0].n as number;
    const rows = (await pool.query(`${jobSelect} WHERE ${where.join(' AND ')} ORDER BY ${filter === 'open' ? 'j.created_at ASC' : 'j.created_at DESC'} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, values)).rows;
    const counts = (await pool.query(`SELECT status, COUNT(*)::int AS count FROM delivery_jobs GROUP BY status`)).rows;
    response.json({ jobs: rows.map(staffJob), counts: Object.fromEntries(counts.map((row) => [row.status, row.count])), total, page, pageSize });
  });

  router.get('/api/admin/delivery/jobs/:jobId', ...staffView, async (request, response) => {
    const jobId = String(request.params.jobId);
    const row = uuidPattern.test(jobId) ? (await pool.query(`${jobSelect} WHERE j.id = $1`, [jobId])).rows[0] : null;
    if (!row) return void response.status(404).json({ error: 'Job not found.' });
    const events = (await pool.query(`SELECT status, actor, note, created_at FROM delivery_events WHERE job_id = $1 ORDER BY created_at`, [jobId])).rows;
    let proofUrl: string | null = null;
    if (row.proof_key && mediaEnabled()) proofUrl = await privateObjectUrl(row.proof_key).catch(() => null);
    response.json({ job: staffJob(row), proofUrl, events: events.map((event) => ({ status: event.status, actor: event.actor, note: event.note, at: iso(event.created_at) })) });
  });

  router.post('/api/admin/delivery/jobs', ...staffDispatch, async (request: AuthenticatedRequest, response) => {
    const orderId = String(request.body?.orderId ?? '');
    const order = uuidPattern.test(orderId) ? orderId : (await pool.query(`SELECT id FROM orders WHERE reference = $1`, [orderId.toUpperCase()])).rows[0]?.id;
    if (!order) return void response.status(404).json({ error: 'Order not found. Use the order reference, like KO-ABCD-EFGH.' });
    const pay = request.body?.driverPayMinor;
    try {
      const staffId = await ensurePlatformUser(pool, request.user!);
      const id = await createJobForOrder(pool, order, {
        pickupName: cleanText(request.body?.pickupName, 120), pickupAddress: cleanText(request.body?.pickupAddress, 500), pickupPhone: zambianPhone(request.body?.pickupPhone) ?? cleanText(request.body?.pickupPhone, 30),
        dropoffAddress: cleanText(request.body?.dropoffAddress, 500), dropoffPhone: zambianPhone(request.body?.dropoffPhone) ?? cleanText(request.body?.dropoffPhone, 30),
        driverPayMinor: Number.isInteger(pay) && pay >= 0 && pay <= 100_000_000 ? pay : null,
      }, staffId);
      response.status(201).json({ id });
    } catch (error) {
      if (error instanceof DeliveryError) return void response.status(error.status).json({ error: error.message });
      console.error('Job creation failed', (error as Error).message);
      response.status(503).json({ error: 'The job wasn’t created. Try again.' });
    }
  });

  async function staffStep(request: AuthenticatedRequest, response: Response, action: 'assign' | 'unassign' | 'cancel' | 'unlock') {
    const jobId = String(request.params.jobId);
    const reason = cleanText(request.body?.reason, 300);
    if (!uuidPattern.test(jobId)) return void response.status(404).json({ error: 'Job not found.' });
    if (action === 'cancel' && (!reason || reason.length < 3)) return void response.status(400).json({ error: 'Say why you’re cancelling this delivery.' });
    const client = await pool.connect();
    let notice: { userId: string; kind: string; title: string; body: string; url: string } | null = null;
    try {
      const staffId = await ensurePlatformUser(client, request.user!);
      await client.query('BEGIN');
      const job = (await client.query(`SELECT j.*, o.reference AS order_reference FROM delivery_jobs j JOIN orders o ON o.id = j.order_id WHERE j.id = $1 FOR UPDATE OF j`, [jobId])).rows[0];
      if (!job) { await client.query('ROLLBACK'); return void response.status(404).json({ error: 'Job not found.' }); }
      const stop = async (message: string) => { await client.query('ROLLBACK'); return void response.status(409).json({ error: message }); };
      if (action === 'assign') {
        if (!['unassigned', 'assigned', 'accepted', 'failed'].includes(job.status)) return await stop('This job can’t be given to a driver at this stage.');
        const driverId = String(request.body?.driverId ?? '');
        const driver = uuidPattern.test(driverId) ? (await client.query(`SELECT id, user_id, full_name FROM drivers WHERE id = $1 AND status = 'active'`, [driverId])).rows[0] : null;
        if (!driver) return await stop('Choose an active driver.');
        await client.query(`UPDATE delivery_jobs SET driver_id = $2, status = 'assigned', assigned_at = NOW(), accepted_at = NULL, failed_at = NULL, failure_reason = NULL, updated_at = NOW() WHERE id = $1`, [jobId, driver.id]);
        await addEvent(client, jobId, 'assigned', 'staff', staffId, `Given to ${driver.full_name}.`);
        if (driver.user_id) notice = { userId: driver.user_id, kind: 'delivery_assigned', title: 'New delivery for you', body: `${job.reference}: ${job.item_summary ?? 'Delivery'}. Open the driver app to accept it.`, url: '/' };
      } else if (action === 'unassign') {
        if (!['assigned', 'accepted'].includes(job.status)) return await stop('Only a job the driver hasn’t picked up can be taken back.');
        await client.query(`UPDATE delivery_jobs SET driver_id = NULL, status = 'unassigned', assigned_at = NULL, accepted_at = NULL, updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'unassigned', 'staff', staffId, reason ?? 'Taken back by dispatch.');
      } else if (action === 'cancel') {
        if (!['unassigned', 'assigned', 'accepted', 'failed'].includes(job.status)) return await stop('This delivery is already out or finished.');
        await client.query(`UPDATE delivery_jobs SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'cancelled', 'staff', staffId, reason);
      } else {
        if (!job.code_locked_at) return await stop('This delivery isn’t locked.');
        await client.query(`UPDATE delivery_jobs SET code_attempts = 0, code_locked_at = NULL, updated_at = NOW() WHERE id = $1`, [jobId]);
        await addEvent(client, jobId, 'code_unlocked', 'staff', staffId, reason);
      }
      await client.query('COMMIT');
      response.json({ ok: true });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Dispatch step failed', (error as Error).message);
      if (!response.headersSent) response.status(503).json({ error: 'That didn’t save. Try again.' });
    } finally {
      client.release();
    }
    if (notice) void notifyUser(pool, notice);
  }
  for (const action of ['assign', 'unassign', 'cancel', 'unlock'] as const) {
    router.post(`/api/admin/delivery/jobs/:jobId/${action}`, ...staffDispatch, (request: AuthenticatedRequest, response) => void staffStep(request, response, action));
  }

  /** One page of drivers. q searches name, phone, email, plate. filter: all | on_duty | suspended | owed | cash. */
  router.get('/api/admin/delivery/drivers', ...staffView, async (request, response) => {
    const pageSize = pageNumber(request.query.pageSize, 25, 50);
    const page = pageNumber(request.query.page, 1, 10_000);
    const filter = String(request.query.filter ?? 'all');
    const where = [`d.status <> 'removed'`]; const values: unknown[] = [];
    const search = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 80) : '';
    if (search) { values.push(likePattern(search)); where.push(`(d.full_name ILIKE $1 OR d.phone ILIKE $1 OR d.email ILIKE $1 OR d.plate ILIKE $1)`); }
    if (filter === 'on_duty') where.push(`d.status = 'active' AND d.on_duty`);
    else if (filter === 'off_duty') where.push(`d.status = 'active' AND NOT d.on_duty`);
    else if (filter === 'suspended') where.push(`d.status = 'suspended'`);
    else if (filter === 'owed') where.push(`COALESCE((SELECT SUM(driver_pay_minor) FROM delivery_jobs WHERE driver_id = d.id AND status = 'delivered'), 0) > COALESCE((SELECT SUM(amount_minor) FROM delivery_driver_payments WHERE driver_id = d.id), 0)`);
    else if (filter === 'cash') where.push(`COALESCE((SELECT SUM(cod_collected_minor) FROM delivery_jobs WHERE driver_id = d.id AND status = 'delivered'), 0) > COALESCE((SELECT SUM(amount_minor) FROM delivery_cash_handovers WHERE driver_id = d.id), 0)`);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM drivers d WHERE ${where.join(' AND ')}`, values)).rows[0].n as number;
    const rows = (await pool.query(`
      SELECT d.*, (SELECT COUNT(*) FROM delivery_jobs j WHERE j.driver_id = d.id AND j.status IN ('assigned', 'accepted', 'picked_up'))::int AS active_jobs
      FROM drivers d WHERE ${where.join(' AND ')} ORDER BY d.on_duty DESC, d.full_name, d.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `, values)).rows;
    const money = await balancesFor(pool, rows.map((row) => row.id));
    response.json({
      total, page, pageSize,
      drivers: rows.map((row) => ({ id: row.id, name: row.full_name, email: row.email, phone: row.phone, vehicle: row.vehicle_type, plate: row.plate, status: row.status, onDuty: row.on_duty, signedIn: Boolean(row.user_id), activeJobs: row.active_jobs, balances: money.get(row.id) })),
    });
  });

  /** A short list for the "give to a driver" picker: active drivers matching what was typed, on duty and least busy first. */
  router.get('/api/admin/delivery/drivers/pick', ...staffView, async (request, response) => {
    const search = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 80) : '';
    const values: unknown[] = []; let match = '';
    if (search) { values.push(likePattern(search)); match = `AND (d.full_name ILIKE $1 OR d.phone ILIKE $1 OR d.plate ILIKE $1)`; }
    const rows = (await pool.query(`
      SELECT d.id, d.full_name, d.phone, d.vehicle_type, d.on_duty, (SELECT COUNT(*) FROM delivery_jobs j WHERE j.driver_id = d.id AND j.status IN ('assigned', 'accepted', 'picked_up'))::int AS active_jobs
      FROM drivers d WHERE d.status = 'active' ${match} ORDER BY d.on_duty DESC, active_jobs ASC, d.full_name LIMIT 8
    `, values)).rows;
    response.json({ drivers: rows.map((row) => ({ id: row.id, name: row.full_name, phone: row.phone, vehicle: row.vehicle_type, onDuty: row.on_duty, activeJobs: row.active_jobs })) });
  });

  router.post('/api/admin/delivery/drivers', ...staffDispatch, async (request: AuthenticatedRequest, response) => {
    const email = cleanText(request.body?.email, 254)?.toLowerCase() ?? '';
    const name = cleanText(request.body?.fullName, 120);
    const phone = zambianPhone(request.body?.phone);
    const vehicle = String(request.body?.vehicleType ?? '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return void response.status(400).json({ error: 'Enter the driver’s email address. They’ll sign in with it.' });
    if (!name || name.length < 2) return void response.status(400).json({ error: 'Enter the driver’s full name.' });
    if (!phone) return void response.status(400).json({ error: 'Enter a Zambian mobile number, like 097 123 4567.' });
    if (!vehicles.includes(vehicle)) return void response.status(400).json({ error: 'Choose the vehicle.' });
    try {
      const staffId = await ensurePlatformUser(pool, request.user!);
      const existingUser = (await pool.query(`SELECT id FROM users WHERE lower(email) = $1`, [email])).rows[0]?.id ?? null;
      const created = (await pool.query(`
        INSERT INTO drivers (user_id, email, full_name, phone, vehicle_type, plate, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
      `, [existingUser, email, name, phone, vehicle, cleanText(request.body?.plate, 20)?.toUpperCase() ?? null, staffId])).rows[0];
      response.status(201).json({ id: created.id });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return void response.status(409).json({ error: 'A driver with this email (or account) already exists.' });
      console.error('Driver add failed', (error as Error).message);
      response.status(503).json({ error: 'The driver wasn’t added. Try again.' });
    }
  });

  router.patch('/api/admin/delivery/drivers/:driverId', ...staffDispatch, async (request, response) => {
    const driverId = String(request.params.driverId);
    const status = String(request.body?.status ?? '');
    if (!uuidPattern.test(driverId) || !['active', 'suspended', 'removed'].includes(status)) return void response.status(400).json({ error: 'Choose active, suspended or removed.' });
    if (status !== 'active') {
      const open = (await pool.query(`SELECT 1 FROM delivery_jobs WHERE driver_id = $1 AND status IN ('assigned', 'accepted', 'picked_up') LIMIT 1`, [driverId])).rowCount;
      if (open) return void response.status(409).json({ error: 'This driver has open jobs. Take them back or let them finish first.' });
    }
    const result = await pool.query(`UPDATE drivers SET status = $2, on_duty = CASE WHEN $2 = 'active' THEN on_duty ELSE FALSE END, updated_at = NOW() WHERE id = $1`, [driverId, status]);
    if (!result.rowCount) return void response.status(404).json({ error: 'Driver not found.' });
    response.json({ ok: true });
  });

  for (const [path, table, column] of [['cash', 'delivery_cash_handovers', 'received_by'], ['pay', 'delivery_driver_payments', 'paid_by']] as const) {
    router.post(`/api/admin/delivery/drivers/:driverId/${path}`, ...staffMoney, async (request: AuthenticatedRequest, response) => {
      const driverId = String(request.params.driverId);
      const amount = request.body?.amountMinor;
      if (!uuidPattern.test(driverId) || !Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) return void response.status(400).json({ error: 'Enter an amount greater than zero.' });
      const driver = uuidPattern.test(driverId) ? (await pool.query(`SELECT id FROM drivers WHERE id = $1`, [driverId])).rows[0] : null;
      if (!driver) return void response.status(404).json({ error: 'Driver not found.' });
      const current = await balances(pool, driverId);
      if (path === 'cash' && amount > current.cashHeldMinor) return void response.status(409).json({ error: 'That’s more cash than this driver is holding.' });
      if (path === 'pay' && amount > current.owedToDriverMinor) return void response.status(409).json({ error: 'That’s more than Katondo owes this driver.' });
      const staffId = await ensurePlatformUser(pool, request.user!);
      await pool.query(`INSERT INTO ${table} (driver_id, amount_minor, note, ${column}) VALUES ($1, $2, $3, $4)`, [driverId, amount, cleanText(request.body?.note, 300), staffId]);
      response.status(201).json({ balances: await balances(pool, driverId) });
    });
  }

  return router;
}

/** Hands confirmed "platform_delivery" orders over to dispatch as jobs. Checkout offers it as "Deliver item(s) to me". */
const retryAfter = new Map<string, number>();

export async function createAutomaticJobs(pool: Pool) {
  if (!deliveryEnabled() || process.env.DELIVERY_AUTO_JOBS === 'false') return;
  const orders = (await pool.query(`
    SELECT o.id FROM orders o LEFT JOIN delivery_jobs j ON j.order_id = o.id
    WHERE o.fulfilment = 'platform_delivery' AND o.status = 'confirmed' AND j.id IS NULL ORDER BY o.created_at LIMIT 100
  `)).rows;
  for (const order of orders) {
    if ((retryAfter.get(order.id) ?? 0) > Date.now()) continue;
    await createJobForOrder(pool, order.id, {}, null).catch((error) => {
      // A missing pickup address is the usual reason; dispatch can add it by hand. Try again in ten minutes, quietly.
      retryAfter.set(order.id, Date.now() + 600_000);
      if (!(error instanceof DeliveryError)) console.error('Automatic delivery job failed', (error as Error).message);
    });
  }
}

export function startDeliveryJobs(pool: Pool) {
  setInterval(() => { createAutomaticJobs(pool).catch((error) => console.error('Delivery hand-over failed', (error as Error).message)); }, 60_000).unref();
}
