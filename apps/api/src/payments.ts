import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { recordActivity } from './activity.js';
import { queueEmail } from './email.js';
import { findPlatformUserId } from './identity.js';
import { getMarketConfiguration } from './market.js';

/**
 * Paying through Katondo (PAYMENTS_ENABLED=true), by mobile money (Lenco or pawaPay) or by Visa/Mastercard (Lenco's secure card form).
 *
 * A buyer pays once for a whole checkout (one deposit); each order in it waits as "awaiting_payment"
 * until the payment completes, then goes to the seller as usual. Katondo holds the money until the
 * buyer confirms they have the item (or 5 days after the seller marked it ready or sent, with no
 * complaint), then pays the seller less commission. Cancelling a paid order refunds it.
 *
 * Payouts to sellers only go out while PAYOUTS_ENABLED=true; until then they wait "on hold" and staff
 * can see them. Callbacks are never trusted on their own: on any callback the server asks pawaPay
 * for the payment's real status.
 *
 * Variables: PAYMENTS_ENABLED, PAYOUTS_ENABLED, PAYMENTS_PROVIDER (lenco | pawapay), LENCO_API_TOKEN (secret),
 * LENCO_ACCOUNT_ID (the Lenco account payouts and refunds are paid from), LENCO_PUBLIC_KEY (turns card payments on), LENCO_BASE_URL and LENCO_WIDGET_URL (sandbox only),
 * PAWAPAY_API_TOKEN (secret), PAWAPAY_ENV (sandbox | production), PAYMENTS_COMMISSION_PERCENT (default 0), PAYMENT_WINDOW_MINUTES (default 120).
 */

/** Which payment company new payments go through: Lenco (default when its token is set) or pawaPay. */
export const activeProvider = (): 'lenco' | 'pawapay' => (process.env.PAYMENTS_PROVIDER === 'pawapay' || (!process.env.LENCO_API_TOKEN && process.env.PAWAPAY_API_TOKEN) ? 'pawapay' : 'lenco');
const providerReady = (name: 'lenco' | 'pawapay') => (name === 'lenco' ? Boolean(process.env.LENCO_API_TOKEN && process.env.LENCO_ACCOUNT_ID) : Boolean(process.env.PAWAPAY_API_TOKEN));
export const paymentsEnabled = () => process.env.PAYMENTS_ENABLED === 'true' && providerReady(activeProvider());
/** Cards go through Lenco's own form (Katondo never sees the number), so they need Lenco active and its public key. */
export const cardsEnabled = () => paymentsEnabled() && activeProvider() === 'lenco' && Boolean(process.env.LENCO_PUBLIC_KEY);
const widgetUrl = () => process.env.LENCO_WIDGET_URL || (process.env.LENCO_BASE_URL?.includes('sandbox') ? 'https://pay.sandbox.lenco.co/js/v1/inline.js' : 'https://pay.lenco.co/js/v1/inline.js');
export const payoutsEnabled = () => paymentsEnabled() && process.env.PAYOUTS_ENABLED === 'true';
const market = getMarketConfiguration();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const networks = { mtn: 'MTN_MOMO_ZMB', airtel: 'AIRTEL_OAPI_ZMB', zamtel: 'ZAMTEL_ZMB' } as const;
type Network = keyof typeof networks;
const networkNames: Record<Network, string> = { mtn: 'MTN MoMo', airtel: 'Airtel Money', zamtel: 'Zamtel Kwacha' };
export const paymentWindowMinutes = () => Math.max(15, Number(process.env.PAYMENT_WINDOW_MINUTES || 120));
const commissionPercent = () => Math.min(30, Math.max(0, Number(process.env.PAYMENTS_COMMISSION_PERCENT || 0)));
type Database = Pool | PoolClient;

function money(minor: number, currency = market.currency) {
  return new Intl.NumberFormat(market.locale, { style: 'currency', currency }).format(minor / 100);
}
/** Zambian mobile number as pawaPay wants it: 260XXXXXXXXX. */
export function msisdn(value: unknown) {
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\s\-().]/g, '').match(/^(?:\+?260|0)?([79][0-9]{8})$/);
  return match ? `260${match[1]}` : null;
}
/** The network a Zambian number belongs to, from its prefix. */
export function guessNetwork(phone: string): Network | null {
  const local = phone.slice(3, 5);
  if (['96', '76'].includes(local)) return 'mtn';
  if (['97', '77', '57'].includes(local)) return 'airtel';
  if (['95', '75'].includes(local)) return 'zamtel';
  return null;
}
const masked = (phone: string | null) => (phone ? `${phone.slice(0, 5)}•••${phone.slice(-3)}` : '');
const amountText = (minor: number) => (minor / 100).toFixed(2);

/* ---------- pawaPay ---------- */

function pawapayBase() {
  if (process.env.PAWAPAY_BASE_URL) return process.env.PAWAPAY_BASE_URL.replace(/\/$/, '');
  return process.env.PAWAPAY_ENV === 'production' ? 'https://api.pawapay.io' : 'https://api.sandbox.pawapay.io';
}
async function pawapay<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: T | null }> {
  const response = await fetch(`${pawapayBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.PAWAPAY_API_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, data: await response.json().catch(() => null) as T | null };
}
type Initiation = { status?: 'ACCEPTED' | 'REJECTED' | 'DUPLICATE_IGNORED'; failureReason?: { failureCode?: string; failureMessage?: string } };
type Lookup = { status?: 'FOUND' | 'NOT_FOUND'; data?: { status?: string; failureReason?: { failureCode?: string; failureMessage?: string } } };

const friendlyFailure = (code?: string) => ({
  PAYER_NOT_FOUND: 'That number isn’t registered for mobile money on this network.',
  INSUFFICIENT_BALANCE: 'There wasn’t enough money in the mobile money account.',
  PAYMENT_NOT_APPROVED: 'The payment wasn’t approved on the phone.',
  PAYER_LIMIT_REACHED: 'This payment is over the mobile money account’s limit.',
  UNSPECIFIED_FAILURE: 'The mobile money network didn’t complete the payment.',
  PROVIDER_TEMPORARILY_UNAVAILABLE: 'That mobile money network isn’t taking payments right now. Try again soon or use another network.',
  AMOUNT_OUT_OF_BOUNDS: 'This amount is outside what the network allows in one payment.',
  INVALID_PHONE_NUMBER: 'That phone number doesn’t look right for this network.',
}[code ?? ''] ?? 'The payment didn’t go through.');

/* ---------- Lenco ---------- */

function lencoBase() {
  return (process.env.LENCO_BASE_URL || 'https://api.lenco.co/access/v2').replace(/\/$/, '');
}
async function lenco<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: T | null; message: string | null }> {
  const response = await fetch(`${lencoBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.LENCO_API_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => null) as { status?: boolean; message?: string; data?: T } | null;
  return { status: response.status, data: payload?.data ?? null, message: payload?.message ?? null };
}
type LencoItem = { status?: string; reasonForFailure?: string | null; amount?: string | number | null; currency?: string | null };
/** Lenco wants local numbers: 0971234567. */
const localPhone = (phone: string) => `0${phone.replace(/^260/, '')}`;

/** Lenco signs webhooks with HMAC-SHA512, keyed with the SHA-256 (hex) of the API token. */
export function lencoSignatureValid(rawBody: string, signature: string | undefined) {
  if (!signature || !process.env.LENCO_API_TOKEN) return false;
  const key = createHash('sha256').update(process.env.LENCO_API_TOKEN).digest('hex');
  const expected = createHmac('sha512', key).update(rawBody).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(signature.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ---------- One face for both payment companies ---------- */

type Outcome = { state: 'pending' | 'succeeded' | 'failed' | 'not_found'; reason?: string; paidMinor?: number; paidCurrency?: string };

async function startCollection(provider: string, input: { id: string; amountMinor: number; currency: string; phone: string; network: Network; reference: string; checkoutId: string }): Promise<Outcome> {
  if (provider === 'lenco') {
    const { status, data, message } = await lenco<LencoItem>('POST', '/collections/mobile-money', {
      amount: input.amountMinor / 100, reference: input.id, phone: localPhone(input.phone), operator: input.network, country: 'zm', bearer: 'merchant',
    });
    if (data?.status === 'failed') return { state: 'failed', reason: data.reasonForFailure || 'The mobile money network didn’t accept the payment.' };
    if (data?.status === 'successful') return { state: 'succeeded' };
    if (data) return { state: 'pending' };
    if (status >= 400 && status < 500) return { state: 'failed', reason: message || 'The payment couldn’t be started.' };
    return { state: 'pending' };
  }
  const { status, data } = await pawapay<Initiation>('POST', '/v2/deposits', {
    depositId: input.id, amount: amountText(input.amountMinor), currency: input.currency,
    payer: { type: 'MMO', accountDetails: { phoneNumber: input.phone, provider: networks[input.network] } },
    clientReferenceId: input.reference, customerMessage: 'Katondo order', metadata: [{ checkoutId: input.checkoutId }],
  });
  if (data?.status === 'REJECTED') return { state: 'failed', reason: friendlyFailure(data.failureReason?.failureCode) };
  if (!data?.status && status >= 400 && status < 500) return { state: 'failed', reason: 'The payment couldn’t be started.' };
  return { state: 'pending' };
}

async function collectionStatus(provider: string, id: string): Promise<Outcome> {
  if (provider === 'lenco') {
    const { status, data } = await lenco<LencoItem>('GET', `/collections/status/${encodeURIComponent(id)}`);
    if (status === 404) return { state: 'not_found' };
    if (data?.status === 'successful') return { state: 'succeeded', paidMinor: data.amount == null ? undefined : Math.round(Number(data.amount) * 100), paidCurrency: data.currency ?? undefined };
    if (data?.status === 'failed') return { state: 'failed', reason: data.reasonForFailure || 'The payment didn’t go through.' };
    return { state: 'pending' };
  }
  const { data } = await pawapay<Lookup>('GET', `/v2/deposits/${id}`);
  if (data?.status === 'NOT_FOUND') return { state: 'not_found' };
  if (data?.data?.status === 'COMPLETED') return { state: 'succeeded' };
  if (data?.data?.status === 'FAILED') return { state: 'failed', reason: friendlyFailure(data.data.failureReason?.failureCode) };
  return { state: 'pending' };
}

/** Sends money out: a payout to a seller, or a refund to a buyer. Lenco has no refund call, so refunds go to the number the buyer paid from. */
async function startTransfer(provider: string, kind: 'payout' | 'refund', input: { id: string; amountMinor: number; currency: string; phone: string; network: Network; reference: string; depositId?: string }): Promise<Outcome> {
  if (provider === 'lenco') {
    const { status, data, message } = await lenco<LencoItem>('POST', '/transfers/mobile-money', {
      accountId: process.env.LENCO_ACCOUNT_ID, amount: input.amountMinor / 100, reference: input.id,
      narration: kind === 'refund' ? `Katondo refund ${input.reference}` : `Katondo sale ${input.reference}`,
      phone: localPhone(input.phone), operator: input.network, country: 'zm',
    });
    if (data?.status === 'failed') return { state: 'failed', reason: data.reasonForFailure || 'The transfer failed.' };
    if (data?.status === 'successful') return { state: 'succeeded' };
    if (data) return { state: 'pending' };
    if (status >= 400 && status < 500) return { state: 'failed', reason: message || 'Lenco refused the transfer.' };
    return { state: 'pending' };
  }
  const { data } = kind === 'refund'
    ? await pawapay<Initiation>('POST', '/v2/refunds', { refundId: input.id, depositId: input.depositId, amount: amountText(input.amountMinor), currency: input.currency })
    : await pawapay<Initiation>('POST', '/v2/payouts', {
      payoutId: input.id, amount: amountText(input.amountMinor), currency: input.currency,
      recipient: { type: 'MMO', accountDetails: { phoneNumber: input.phone, provider: networks[input.network] } },
      clientReferenceId: input.reference, customerMessage: 'Katondo sale',
    });
  if (data?.status === 'REJECTED') return { state: 'failed', reason: data.failureReason?.failureMessage ?? 'Rejected' };
  return { state: 'pending' };
}

async function transferStatus(provider: string, kind: 'payout' | 'refund', id: string): Promise<Outcome> {
  if (provider === 'lenco') {
    const { status, data } = await lenco<LencoItem>('GET', `/transfers/status/${encodeURIComponent(id)}`);
    if (status === 404) return { state: 'not_found' };
    if (data?.status === 'successful') return { state: 'succeeded' };
    if (data?.status === 'failed') return { state: 'failed', reason: data.reasonForFailure || 'The transfer failed.' };
    return { state: 'pending' };
  }
  const { data } = await pawapay<Lookup>('GET', kind === 'refund' ? `/v2/refunds/${id}` : `/v2/payouts/${id}`);
  if (data?.status === 'NOT_FOUND') return { state: 'not_found' };
  if (data?.data?.status === 'COMPLETED') return { state: 'succeeded' };
  if (data?.data?.status === 'FAILED') return { state: 'failed', reason: data.data.failureReason?.failureMessage ?? 'Failed' };
  return { state: 'pending' };
}

/* ---------- Payment outcomes ---------- */

async function ordersInCheckout(database: Database, checkoutId: string) {
  return (await database.query(`
    SELECT o.id, o.reference, o.status, o.total_minor, o.currency, o.listing_title, o.buyer_user_id, o.buyer_display_name, o.seller_id,
           s.display_name AS seller_name, s.user_id AS seller_user_id, bu.email AS buyer_email, su.email AS seller_email
    FROM orders o JOIN sellers s ON s.id = o.seller_id LEFT JOIN users bu ON bu.id = o.buyer_user_id LEFT JOIN users su ON su.id = s.user_id
    WHERE o.checkout_id = $1 ORDER BY o.created_at
  `, [checkoutId])).rows;
}

/** A payment has completed: the orders it paid for go to their sellers. */
async function paymentSucceeded(pool: Pool, paymentId: string) {
  const client = await pool.connect();
  let checkoutId: string | null = null; let paidOrders: any[] = []; let lateOrders: any[] = [];
  try {
    await client.query('BEGIN');
    const payment = (await client.query(`UPDATE payment_records SET status = 'succeeded', completed_at = NOW(), updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING checkout_id`, [paymentId])).rows[0];
    if (!payment) { await client.query('ROLLBACK'); return; }
    checkoutId = payment.checkout_id;
    paidOrders = (await client.query(`
      UPDATE orders SET status = 'pending', payment_status = 'paid', paid_at = NOW(), updated_at = NOW()
      WHERE checkout_id = $1 AND status = 'awaiting_payment' RETURNING id
    `, [checkoutId])).rows;
    for (const order of paidOrders) await client.query(`INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'pending', 'system', 'Paid through Katondo')`, [order.id]);
    // Orders cancelled while the payment was still going through are refunded.
    lateOrders = (await client.query(`SELECT id FROM orders WHERE checkout_id = $1 AND status = 'cancelled' AND payment_method = 'katondo' AND payment_status = 'unpaid'`, [checkoutId])).rows;
    if (lateOrders.length) await client.query(`UPDATE orders SET payment_status = 'paid', paid_at = NOW() WHERE id = ANY($1::uuid[])`, [lateOrders.map((order) => order.id)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const orders = await ordersInCheckout(pool, checkoutId!);
  for (const order of orders.filter((item) => paidOrders.some((paid) => paid.id === item.id))) {
    const params = { reference: order.reference, orderId: order.id, title: order.listing_title, total: money(Number(order.total_minor), String(order.currency).trim()), amount: money(Number(order.total_minor), String(order.currency).trim()), sellerName: order.seller_name, buyerName: order.buyer_display_name };
    await queueEmail(pool, { to: order.buyer_email, userId: order.buyer_user_id, template: 'payment_received', params: { ...params, name: order.buyer_display_name, role: 'buyer' } });
    await queueEmail(pool, { to: order.seller_email, userId: order.seller_user_id, template: 'order_received', params: { ...params, name: order.seller_name, paid: 'yes' } });
  }
  for (const order of lateOrders) await refundOrder(pool, order.id, 'The order was cancelled before the payment went through.', null).catch((error) => console.error('Late refund failed', (error as Error).message));
}

async function paymentFailed(pool: Pool, paymentId: string, reason: string) {
  const payment = (await pool.query(`UPDATE payment_records SET status = 'failed', failure_reason = $2, updated_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING checkout_id, amount_minor, currency, user_id`, [paymentId, reason.slice(0, 300)])).rows[0];
  if (!payment) return;
  const orders = await ordersInCheckout(pool, payment.checkout_id);
  const first = orders.find((order) => order.status === 'awaiting_payment');
  if (first) await queueEmail(pool, { to: first.buyer_email, userId: first.buyer_user_id, template: 'payment_failed', params: { reference: first.reference, orderId: first.id, amount: money(Number(payment.amount_minor), String(payment.currency).trim()), reason, name: first.buyer_display_name } });
}

/** Asks the payment company where a payment stands and records the answer. */
export async function refreshPayment(pool: Pool, paymentId: string) {
  const payment = (await pool.query(`SELECT id, status, provider, method, amount_minor, currency, created_at FROM payment_records WHERE id = $1 AND provider IN ('pawapay', 'lenco')`, [paymentId])).rows[0];
  if (!payment || payment.status !== 'pending') return payment?.status as string | undefined;
  await pool.query(`UPDATE payment_records SET checked_at = NOW() WHERE id = $1`, [paymentId]);
  const result = await collectionStatus(payment.provider, paymentId);
  if (result.state === 'not_found') {
    // A card payment is only "not found" until the buyer opens the card form, so it gets longer than a phone prompt.
    const card = payment.method === 'card';
    if (Date.now() - new Date(payment.created_at).getTime() > (card ? 20 : 2) * 60_000) await paymentFailed(pool, paymentId, card ? 'The card payment wasn’t completed.' : 'The payment never reached the mobile money network.');
    return 'pending';
  }
  if (result.state === 'succeeded') {
    // The amount comes from the payment company, never from the browser: a smaller payment must not release the orders.
    if (result.paidMinor !== undefined && (result.paidMinor < Number(payment.amount_minor) || (result.paidCurrency && result.paidCurrency.trim() !== String(payment.currency).trim()))) {
      console.error(`Payment ${paymentId} succeeded for ${result.paidMinor} ${result.paidCurrency}, expected ${payment.amount_minor} ${String(payment.currency).trim()}. Orders not released: staff must review.`);
      await paymentFailed(pool, paymentId, 'The amount paid didn’t match the order, so it was not accepted. Contact support and we will sort it out.');
      return 'failed';
    }
    await paymentSucceeded(pool, paymentId); return 'succeeded';
  }
  if (result.state === 'failed') { await paymentFailed(pool, paymentId, result.reason ?? 'The payment didn’t go through.'); return 'failed'; }
  return 'pending';
}

/* ---------- Refunds ---------- */

/** Refunds what's left of an order's payment (or `amountMinor` of it). Never refunds more than was paid. */
export async function refundOrder(pool: Pool, orderId: string, reason: string, staffUserId: string | null, amountMinor?: number) {
  const client = await pool.connect();
  let refund: { id: string; amount: number; paymentId: string; currency: string; provider: string; phone: string; network: Network; reference: string; card: boolean } | null = null;
  try {
    await client.query('BEGIN');
    const order = (await client.query(`SELECT id, reference, checkout_id, total_minor, refunded_minor, currency, payment_status FROM orders WHERE id = $1 AND payment_method = 'katondo' FOR UPDATE`, [orderId])).rows[0];
    if (!order || !['paid', 'partly_refunded'].includes(order.payment_status)) { await client.query('ROLLBACK'); return { error: 'This order wasn’t paid through Katondo, or is already refunded.' }; }
    const payment = (await client.query(`SELECT id, provider, method, payer_phone, network, amount_minor, refunded_minor FROM payment_records WHERE checkout_id = $1 AND status IN ('succeeded', 'partially_refunded') FOR UPDATE`, [order.checkout_id])).rows[0];
    if (!payment) { await client.query('ROLLBACK'); return { error: 'No completed payment was found for this order.' }; }
    const left = Number(order.total_minor) - Number(order.refunded_minor);
    const amount = amountMinor === undefined ? left : Math.round(amountMinor);
    if (!(amount > 0) || amount > left || amount > Number(payment.amount_minor) - Number(payment.refunded_minor)) { await client.query('ROLLBACK'); return { error: `You can refund up to ${money(left, String(order.currency).trim())}.` }; }
    const payout = (await client.query(`SELECT status FROM payout_records WHERE order_id = $1 AND status IN ('submitted', 'paid')`, [orderId])).rows[0];
    if (payout) { await client.query('ROLLBACK'); return { error: 'The seller has already been paid for this order, so it can’t be refunded automatically. Recover the money from the seller first.' }; }
    const id = randomUUID();
    await client.query(`INSERT INTO refund_records (id, payment_id, order_id, amount_minor, currency, reason, requested_by, requested_by_user_id, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, payment.id, orderId, amount, order.currency, reason.slice(0, 500), staffUserId ? 'staff' : 'system', staffUserId, payment.method === 'card' ? 'manual' : 'submitted']);
    await client.query(`UPDATE orders SET refunded_minor = refunded_minor + $2, payment_status = CASE WHEN refunded_minor + $2 >= total_minor THEN 'refunded' ELSE 'partly_refunded' END, updated_at = NOW() WHERE id = $1`, [orderId, amount]);
    await client.query(`UPDATE payment_records SET refunded_minor = refunded_minor + $2, status = CASE WHEN refunded_minor + $2 >= amount_minor THEN 'refunded' ELSE 'partially_refunded' END, updated_at = NOW() WHERE id = $1`, [payment.id, amount]);
    await client.query(`UPDATE payout_records SET status = 'cancelled', hold_reason = 'Refunded to the buyer', updated_at = NOW() WHERE order_id = $1 AND status IN ('queued', 'on_hold', 'failed')`, [orderId]);
    await client.query('COMMIT');
    refund = { id, amount, paymentId: payment.id, currency: String(order.currency).trim(), provider: payment.provider, phone: payment.payer_phone, network: payment.network, reference: order.reference, card: payment.method === 'card' };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  // Lenco has no refund call for cards: staff send it back from the Lenco dashboard, then confirm here.
  if (refund.card) return { ok: true, refundId: refund.id, amountMinor: refund.amount, manual: true };
  const started = await startTransfer(refund.provider, 'refund', { id: refund.id, amountMinor: refund.amount, currency: refund.currency, phone: refund.phone, network: refund.network, reference: refund.reference, depositId: refund.paymentId }).catch(() => ({ state: 'pending' } as Outcome));
  if (started.state === 'failed') await pool.query(`UPDATE refund_records SET status = 'failed', failure_reason = $2 WHERE id = $1`, [refund.id, started.reason ?? 'Rejected']);
  if (started.state === 'succeeded') await refreshRefund(pool, refund.id).catch(() => undefined);
  return { ok: true, refundId: refund.id, amountMinor: refund.amount };
}

async function refreshRefund(pool: Pool, refundId: string) {
  const refund = (await pool.query(`
    SELECT r.id, r.amount_minor, r.currency, r.order_id, r.status, p.provider, p.method, p.network, p.payer_phone, o.reference, o.buyer_user_id, o.buyer_display_name, u.email
    FROM refund_records r JOIN payment_records p ON p.id = r.payment_id LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN users u ON u.id = o.buyer_user_id
    WHERE r.id = $1
  `, [refundId])).rows[0];
  if (!refund || refund.status !== 'submitted') return;
  const result = await transferStatus(refund.provider, 'refund', refundId);
  if (result.state === 'succeeded') {
    await pool.query(`UPDATE refund_records SET status = 'completed', completed_at = NOW() WHERE id = $1`, [refundId]);
    await queueEmail(pool, { to: refund.email, userId: refund.buyer_user_id, template: 'refund_sent', params: { reference: refund.reference, orderId: refund.order_id, amount: money(Number(refund.amount_minor), String(refund.currency).trim()), destination: refund.method === 'card' ? 'your card' : `${networkNames[refund.network as Network] ?? 'mobile money'} ${masked(refund.payer_phone)}`, name: refund.buyer_display_name } });
  } else if (result.state === 'failed') {
    await pool.query(`UPDATE refund_records SET status = 'failed', failure_reason = $2 WHERE id = $1`, [refundId, result.reason ?? 'Failed']);
  }
}

/* ---------- Payouts ---------- */

/** Orders paid through Katondo that the buyer has confirmed (or that waited 5 days after hand-over) get a payout. */
async function queuePayouts(pool: Pool) {
  const autoDone = await pool.query(`
    UPDATE orders SET status = 'completed', completed_at = NOW(), completed_by = 'staff', updated_at = NOW()
    WHERE payment_method = 'katondo' AND payment_status = 'paid' AND status IN ('ready_for_collection', 'dispatched')
      AND COALESCE(dispatched_at, ready_at) < NOW() - INTERVAL '5 days'
      AND NOT EXISTS (SELECT 1 FROM support_cases c WHERE c.subject_id = orders.id AND c.status <> 'resolved')
    RETURNING id
  `).catch(() => ({ rows: [] as Array<{ id: string }> }));
  for (const order of autoDone.rows) await pool.query(`INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'completed', 'system', 'Completed automatically 5 days after hand-over with no complaint')`, [order.id]);
  const due = await pool.query(`
    SELECT o.id, o.reference, o.seller_id, o.total_minor, o.items_total_minor, o.refunded_minor, o.currency, s.payout_network, s.payout_phone
    FROM orders o JOIN sellers s ON s.id = o.seller_id
    WHERE o.payment_method = 'katondo' AND o.payment_status IN ('paid', 'partly_refunded') AND o.status = 'completed'
      AND NOT EXISTS (SELECT 1 FROM payout_records p WHERE p.order_id = o.id AND p.status <> 'cancelled')
    LIMIT 100
  `);
  for (const order of due.rows) {
    const gross = Number(order.total_minor) - Number(order.refunded_minor);
    const commission = Math.round(Number(order.items_total_minor) * commissionPercent() / 100);
    const net = Math.max(0, gross - commission);
    const hold = !order.payout_phone ? 'The seller hasn’t added a mobile money number for payouts.' : !payoutsEnabled() ? 'Payouts are switched off until the owner turns them on.' : null;
    await pool.query(`
      INSERT INTO payout_records (seller_id, order_reference, order_id, provider, status, amount_minor, gross_minor, commission_minor, currency, country_code, network, payee_phone, hold_reason, eligible_at)
      VALUES ($1, $2, $3, $13, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW()) ON CONFLICT DO NOTHING
    `, [order.seller_id, order.reference, order.id, hold ? 'on_hold' : 'queued', net, gross, commission, order.currency, market.countryCode, order.payout_network, order.payout_phone, hold, activeProvider()]);
  }
}

export async function submitPayout(pool: Pool, payoutId: string) {
  if (!payoutsEnabled()) return { error: 'Payouts are switched off.' };
  const payout = (await pool.query(`
    UPDATE payout_records p SET status = 'submitted', attempts = attempts + 1, submitted_at = NOW(), updated_at = NOW(),
      network = s.payout_network, payee_phone = s.payout_phone, hold_reason = NULL
    FROM sellers s WHERE p.id = $1 AND s.id = p.seller_id AND p.status IN ('queued', 'on_hold', 'failed') AND s.payout_phone IS NOT NULL AND p.amount_minor > 0
    RETURNING p.id, p.provider, p.amount_minor, p.currency, p.network, p.payee_phone, p.order_reference
  `, [payoutId])).rows[0];
  if (!payout) return { error: 'This payout can’t be sent: check the seller’s payout number.' };
  const started = await startTransfer(payout.provider, 'payout', { id: payout.id, amountMinor: Number(payout.amount_minor), currency: String(payout.currency).trim(), phone: payout.payee_phone, network: payout.network as Network, reference: payout.order_reference }).catch(() => ({ state: 'pending' } as Outcome));
  if (started.state === 'failed') {
    await pool.query(`UPDATE payout_records SET status = 'failed', failure_reason = $2, updated_at = NOW() WHERE id = $1`, [payout.id, started.reason ?? 'Rejected']);
    return { error: started.reason ?? 'The payment company rejected the payout.' };
  }
  if (started.state === 'succeeded') await refreshPayout(pool, payout.id).catch(() => undefined);
  return { ok: true };
}

async function refreshPayout(pool: Pool, payoutId: string) {
  const row = (await pool.query(`SELECT provider FROM payout_records WHERE id = $1`, [payoutId])).rows[0];
  if (!row) return;
  const result = await transferStatus(row.provider, 'payout', payoutId);
  if (result.state === 'succeeded') {
    const paid = (await pool.query(`
      UPDATE payout_records p SET status = 'paid', paid_at = NOW(), updated_at = NOW() FROM sellers s, users u
      WHERE p.id = $1 AND p.status = 'submitted' AND s.id = p.seller_id AND u.id = s.user_id
      RETURNING p.amount_minor, p.commission_minor, p.currency, p.network, p.payee_phone, p.order_reference, p.order_id, s.display_name, s.user_id, u.email
    `, [payoutId])).rows[0];
    if (paid) await queueEmail(pool, { to: paid.email, userId: paid.user_id, template: 'payout_sent', params: { reference: paid.order_reference, orderId: paid.order_id, amount: money(Number(paid.amount_minor), String(paid.currency).trim()), commission: money(Number(paid.commission_minor), String(paid.currency).trim()), destination: `${networkNames[paid.network as Network] ?? 'mobile money'} ${masked(paid.payee_phone)}`, name: paid.display_name } });
  } else if (result.state === 'failed') {
    await pool.query(`UPDATE payout_records SET status = 'failed', failure_reason = $2, updated_at = NOW() WHERE id = $1 AND status = 'submitted'`, [payoutId, result.reason ?? 'Failed']);
  } else if (result.state === 'not_found') {
    await pool.query(`UPDATE payout_records SET status = 'failed', failure_reason = 'Never reached the payment company', updated_at = NOW() WHERE id = $1 AND status = 'submitted' AND submitted_at < NOW() - INTERVAL '10 minutes'`, [payoutId]);
  }
}

/* ---------- Background work ---------- */

export async function runPaymentJobs(pool: Pool) {
  if (!paymentsEnabled()) return;
  // Unpaid orders past their payment window are cancelled and their stock put back.
  const expired = await pool.query(`
    UPDATE orders SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = 'buyer', cancel_reason = 'Not paid in time.', updated_at = NOW()
    WHERE status = 'awaiting_payment' AND payment_due_at < NOW()
      AND NOT EXISTS (SELECT 1 FROM payment_records p WHERE p.checkout_id = orders.checkout_id AND p.status = 'pending')
    RETURNING id
  `);
  for (const order of expired.rows) {
    await pool.query(`UPDATE listings l SET quantity = l.quantity + oi.quantity FROM order_items oi WHERE oi.order_id = $1 AND oi.listing_id = l.id`, [order.id]);
    await pool.query(`INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'cancelled', 'system', 'Not paid in time')`, [order.id]);
  }
  const pending = await pool.query(`SELECT id FROM payment_records WHERE status = 'pending' AND provider IN ('pawapay', 'lenco') AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '20 seconds') AND created_at > NOW() - INTERVAL '2 days' LIMIT 50`);
  for (const row of pending.rows) await refreshPayment(pool, row.id).catch(() => undefined);
  const refunds = await pool.query(`SELECT id FROM refund_records WHERE status = 'submitted' AND created_at > NOW() - INTERVAL '7 days' LIMIT 50`);
  for (const row of refunds.rows) await refreshRefund(pool, row.id).catch(() => undefined);
  await queuePayouts(pool);
  if (payoutsEnabled()) {
    const ready = await pool.query(`SELECT p.id FROM payout_records p JOIN sellers s ON s.id = p.seller_id WHERE p.status IN ('queued', 'on_hold') AND p.hold_reason IS DISTINCT FROM 'Held by staff' AND s.payout_phone IS NOT NULL LIMIT 20`);
    for (const row of ready.rows) await submitPayout(pool, row.id).catch(() => undefined);
    const sent = await pool.query(`SELECT id FROM payout_records WHERE status = 'submitted' AND updated_at < NOW() - INTERVAL '20 seconds' LIMIT 50`);
    for (const row of sent.rows) await refreshPayout(pool, row.id).catch(() => undefined);
  }
}

/** With a Lenco key but no account chosen yet, list the account IDs in the log so the owner can pick one. IDs aren't secret. */
async function announceLencoAccounts() {
  if (!process.env.LENCO_API_TOKEN || process.env.LENCO_ACCOUNT_ID) return;
  const { status, data } = await lenco<Array<{ id: string; details?: { name?: string }; currency?: string; balance?: string }>>('GET', '/accounts').catch(() => ({ status: 0, data: null }));
  if (!Array.isArray(data)) { console.log(`Lenco: key set, but the account list couldn't be read (status ${status}). Check the key.`); return; }
  console.log(`Lenco: set LENCO_ACCOUNT_ID to one of these accounts: ${data.map((account) => `${account.id} (${account.details?.name ?? 'account'}, ${account.currency ?? ''})`).join('; ')}`);
}

export function startPaymentJobs(pool: Pool) {
  void announceLencoAccounts();
  let running = false;
  setInterval(() => {
    if (running || !paymentsEnabled()) return;
    running = true;
    runPaymentJobs(pool).catch((error) => console.error('Payment jobs failed', (error as Error).message)).finally(() => { running = false; });
  }, Number(process.env.PAYMENT_JOBS_MS || 30_000)).unref();
}

/** A signed, 20-minute link for the phone app's card page, tied to one payment. */
function cardPageSecret() { return createHash('sha256').update(`card-page:${process.env.LENCO_API_TOKEN ?? ''}:${process.env.LENCO_PUBLIC_KEY ?? ''}`).digest(); }
function cardPageToken(paymentId: string) {
  const expires = Date.now() + 20 * 60_000;
  return `${expires.toString(36)}.${createHmac('sha256', cardPageSecret()).update(`${paymentId}.${expires}`).digest('hex').slice(0, 40)}`;
}
function cardPageTokenValid(paymentId: string, token: string) {
  const [stamp, signature] = token.split('.');
  const expires = parseInt(stamp ?? '', 36);
  if (!signature || !Number.isFinite(expires) || expires < Date.now()) return false;
  const expected = createHmac('sha256', cardPageSecret()).update(`${paymentId}.${expires}`).digest('hex').slice(0, 40);
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

/* ---------- Routes ---------- */

export function createPaymentsRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const requirePayments: express.RequestHandler = (_request, response, next) => {
    if (!paymentsEnabled()) return void response.status(503).json({ error: 'Paying through Katondo isn’t switched on yet.', code: 'payments_disabled' });
    next();
  };

  router.get('/api/payments/options', (_request, response) => {
    response.json({ enabled: paymentsEnabled(), methods: paymentsEnabled() ? ['mobile_money', ...(cardsEnabled() ? ['card'] : [])] : [], networks: Object.entries(networkNames).map(([id, name]) => ({ id, name })), windowMinutes: paymentWindowMinutes() });
  });

  // Buyer: what's left to pay in a checkout.
  router.get('/api/payments/checkouts/:checkoutId', authenticate, requirePayments, async (request: AuthenticatedRequest, response) => {
    const checkoutId = String(request.params.checkoutId);
    if (!uuidPattern.test(checkoutId)) return void response.status(404).json({ error: 'Checkout not found.' });
    const userId = await findPlatformUserId(pool, request.user!).catch(() => null);
    const orders = (await pool.query(`SELECT o.id, o.reference, o.status, o.total_minor, o.currency, o.listing_title, o.payment_due_at, o.contact_phone, s.display_name FROM orders o JOIN sellers s ON s.id = o.seller_id WHERE o.checkout_id = $1 AND o.buyer_user_id = $2 ORDER BY o.created_at`, [checkoutId, userId])).rows;
    if (!orders.length) return void response.status(404).json({ error: 'Checkout not found.' });
    const unpaid = orders.filter((order) => order.status === 'awaiting_payment');
    const pending = (await pool.query(`SELECT id, method FROM payment_records WHERE checkout_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, [checkoutId])).rows[0];
    response.json({
      checkoutId, amountMinor: unpaid.reduce((sum, order) => sum + Number(order.total_minor), 0), currency: String(orders[0].currency).trim(),
      dueAt: unpaid[0]?.payment_due_at ?? null, pendingPaymentId: pending?.id ?? null, pendingMethod: pending?.method ?? null, suggestedPhone: orders[0].contact_phone,
      methods: ['mobile_money', ...(cardsEnabled() ? ['card'] : [])],
      networks: Object.entries(networkNames).map(([id, name]) => ({ id, name })),
      orders: orders.map((order) => ({ id: order.id, reference: order.reference, status: order.status, title: order.listing_title, sellerName: order.display_name, totalMinor: Number(order.total_minor) })),
    });
  });

  // Buyer: pay for a checkout. By mobile money the phone gets a prompt to approve with their PIN; by card the buyer
  // fills in the payment company's own secure form (the number never reaches Katondo).
  router.post('/api/payments/checkouts/:checkoutId', authenticate, requirePayments, async (request: AuthenticatedRequest, response) => {
    const checkoutId = String(request.params.checkoutId);
    const card = request.body?.method === 'card';
    const phone = msisdn(request.body?.phone);
    const network = (request.body?.network as Network) in networks ? request.body.network as Network : phone ? guessNetwork(phone) : null;
    if (!uuidPattern.test(checkoutId)) return void response.status(404).json({ error: 'Checkout not found.' });
    if (card && !cardsEnabled()) return void response.status(400).json({ error: 'Paying by card isn’t available yet. Pay with mobile money instead.' });
    if (!card && !phone) return void response.status(400).json({ error: 'Enter the mobile money number to pay from, like 097 123 4567.' });
    if (!card && !network) return void response.status(400).json({ error: 'Choose the mobile money network.' });
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const orders = (await pool.query(`SELECT id, reference, total_minor, currency, status, buyer_user_id FROM orders WHERE checkout_id = $1`, [checkoutId])).rows;
      if (!userId || !orders.length || orders.some((order) => order.buyer_user_id !== userId)) return void response.status(404).json({ error: 'Checkout not found.' });
      const unpaid = orders.filter((order) => order.status === 'awaiting_payment');
      if (!unpaid.length) return void response.status(409).json({ error: 'There’s nothing left to pay here.' });
      let pending = (await pool.query(`SELECT id, method FROM payment_records WHERE checkout_id = $1 AND status = 'pending'`, [checkoutId])).rows[0];
      // A card form that was opened and closed leaves a waiting payment nobody is paying: if the company has never heard of it, let the buyer start again.
      if (pending?.method === 'card') {
        const known = await collectionStatus('lenco', pending.id).catch(() => ({ state: 'pending' } as Outcome));
        if (known.state === 'not_found') { await paymentFailed(pool, pending.id, 'The card form was closed before paying.'); pending = undefined; }
      }
      if (pending) return void response.status(409).json({ error: pending.method === 'card' ? 'A card payment for this order is already open. Finish it, or wait a minute and try again.' : 'A payment for this order is already waiting. Approve it on your phone, or wait a minute and try again.', paymentId: pending.id });
      const amount = unpaid.reduce((sum, order) => sum + Number(order.total_minor), 0);
      const currency = String(unpaid[0].currency).trim();
      const depositId = randomUUID();
      await pool.query(`
        INSERT INTO payment_records (id, order_reference, provider, status, amount_minor, currency, idempotency_key, country_code, checkout_id, user_id, network, payer_phone, method)
        VALUES ($1::uuid, $2, $10, 'pending', $3, $4, $1::text, $5, $6, $7, $8, $9, $11)
      `, [depositId, unpaid.map((order) => order.reference).join(',').slice(0, 200), amount, currency, market.countryCode, checkoutId, userId, card ? null : network, card ? null : phone, card ? 'lenco' : activeProvider(), card ? 'card' : 'mobile_money']);
      void recordActivity(pool, request, 'buyer', 'buyer.payment_started', { subjectType: 'payment', subjectId: depositId, metadata: { method: card ? 'card' : 'mobile_money' } });
      if (card) {
        const buyer = (await pool.query(`SELECT email FROM users WHERE id = $1`, [userId])).rows[0];
        const widget = { script: widgetUrl(), key: process.env.LENCO_PUBLIC_KEY, reference: depositId, amount: amount / 100, currency, email: buyer?.email ?? '', channels: ['card'] };
        return void response.status(202).json({ paymentId: depositId, status: 'pending', method: 'card', amountMinor: amount, widget, cardPath: `/api/payments/${depositId}/card?t=${cardPageToken(depositId)}` });
      }
      const started = await startCollection(activeProvider(), { id: depositId, amountMinor: amount, currency, phone: phone!, network: network!, reference: unpaid[0].reference, checkoutId })
        .catch(() => ({ state: 'pending' } as Outcome));
      if (started.state === 'failed') {
        await paymentFailed(pool, depositId, started.reason ?? 'The payment couldn’t be started.');
        return void response.status(402).json({ error: started.reason ?? 'The payment couldn’t be started.', paymentId: depositId });
      }
      if (started.state === 'succeeded') await paymentSucceeded(pool, depositId);
      response.status(202).json({ paymentId: depositId, status: 'pending', method: 'mobile_money', amountMinor: amount, network: networkNames[network!], phone: masked(phone!) });
    } catch (error) {
      console.error('Payment start failed', error);
      response.status(503).json({ error: 'The payment couldn’t be started. Nothing was taken. Try again.' });
    }
  });

  // The card form for the phone app: a small page that opens Lenco's secure form. The link only works for 20 minutes
  // and only for this one payment; nothing on it can be used to read an account.
  router.get('/api/payments/:paymentId/card', async (request, response) => {
    const paymentId = String(request.params.paymentId);
    response.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    if (!uuidPattern.test(paymentId) || !cardPageTokenValid(paymentId, String(request.query.t ?? '')) || !cardsEnabled()) return void response.status(404).type('text/plain').send('This payment link has expired. Go back to Katondo and try again.');
    const payment = (await pool.query(`SELECT p.status, p.method, p.amount_minor, p.currency, u.email FROM payment_records p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [paymentId])).rows[0];
    if (!payment || payment.method !== 'card' || payment.status !== 'pending') return void response.status(410).type('text/plain').send('This payment is already finished. Go back to Katondo.');
    const config = JSON.stringify({ key: process.env.LENCO_PUBLIC_KEY, reference: paymentId, email: payment.email ?? '', amount: Number(payment.amount_minor) / 100, currency: String(payment.currency).trim(), channels: ['card'] }).replace(/</g, '\\u003c');
    const script = widgetUrl();
    response.set('Content-Security-Policy', `default-src 'none'; script-src 'unsafe-inline' ${new URL(script).origin}; frame-src ${new URL(script).origin}; connect-src ${new URL(script).origin}; style-src 'unsafe-inline'; img-src ${new URL(script).origin} data:`);
    response.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pay by card · Katondo</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;text-align:center;color:#1c1b1a}button{font:inherit;font-weight:700;padding:14px 22px;border:0;border-radius:12px;background:#1c1b1a;color:#fff}p{max-width:30em;margin:12px auto}</style></head>
<body><h1>Pay by card</h1><p id="note">Opening the secure card form…</p><button id="open" hidden type="button">Open card form</button>
<script src="${script}"></script>
<script>
var cfg=${config};var note=document.getElementById('note');var btn=document.getElementById('open');
function done(){note.textContent='Thank you. Your payment is being confirmed. You can close this window and go back to Katondo.';btn.hidden=true;}
function open(){try{LencoPay.getPaid({key:cfg.key,reference:cfg.reference,email:cfg.email,amount:cfg.amount,currency:cfg.currency,channels:cfg.channels,onSuccess:done,onConfirmationPending:done,onClose:function(){note.textContent='The card form was closed. Nothing was taken unless you finished paying.';btn.hidden=false;}});}catch(e){note.textContent='The card form couldn’t open. Check your connection and try again.';btn.hidden=false;}}
btn.onclick=open;window.addEventListener('load',function(){setTimeout(open,300);});
</script></body></html>`);
  });

  router.get('/api/payments/:paymentId', authenticate, requirePayments, async (request: AuthenticatedRequest, response) => {
    const paymentId = String(request.params.paymentId);
    if (!uuidPattern.test(paymentId)) return void response.status(404).json({ error: 'Payment not found.' });
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const payment = (await pool.query(`SELECT id, status, method, amount_minor, currency, network, failure_reason, checked_at, checkout_id, user_id FROM payment_records WHERE id = $1`, [paymentId])).rows[0];
      if (!payment || payment.user_id !== userId) return void response.status(404).json({ error: 'Payment not found.' });
      let status = payment.status as string;
      if (status === 'pending' && (!payment.checked_at || Date.now() - new Date(payment.checked_at).getTime() > 4000)) status = (await refreshPayment(pool, paymentId).catch(() => 'pending')) ?? status;
      const fresh = (await pool.query(`SELECT status, failure_reason FROM payment_records WHERE id = $1`, [paymentId])).rows[0];
      const orders = (await pool.query(`SELECT id, reference FROM orders WHERE checkout_id = $1`, [payment.checkout_id])).rows;
      response.json({ paymentId, method: payment.method, status: fresh.status, failureReason: fresh.failure_reason, amountMinor: Number(payment.amount_minor), currency: String(payment.currency).trim(), checkoutId: payment.checkout_id, orders: orders.map((order) => ({ id: order.id, reference: order.reference })) });
    } catch (error) {
      console.error('Payment check failed', error);
      response.status(503).json({ error: 'We couldn’t check the payment just now.' });
    }
  });

  // pawaPay tells us something changed. We don't trust the body: we look the payment up ourselves.
  router.post('/api/payments/pawapay/callback', async (request, response) => {
    response.status(200).json({ received: true });
    if (!paymentsEnabled()) return;
    const body = request.body ?? {};
    const id = [body.depositId, body.payoutId, body.refundId].find((value) => typeof value === 'string' && uuidPattern.test(value));
    if (!id) return;
    if (body.depositId === id) await refreshPayment(pool, id).catch(() => undefined);
    else if (body.payoutId === id) await refreshPayout(pool, id).catch(() => undefined);
    else await refreshRefund(pool, id).catch(() => undefined);
  });

  // Lenco tells us something changed. We check its signature, then look the payment up ourselves anyway.
  router.post('/api/payments/lenco/webhook', async (request: express.Request & { rawBody?: string }, response) => {
    const raw = request.rawBody ?? JSON.stringify(request.body ?? {});
    if (!lencoSignatureValid(raw, request.get('x-lenco-signature'))) return void response.status(401).json({ error: 'Bad signature.' });
    response.status(200).json({ received: true });
    if (!process.env.LENCO_API_TOKEN) return;
    const event = String(request.body?.event ?? '');
    const reference = String(request.body?.data?.reference ?? '');
    if (!uuidPattern.test(reference)) return;
    if (event.startsWith('collection.')) await refreshPayment(pool, reference).catch(() => undefined);
    else if (event.startsWith('transfer.')) {
      if ((await pool.query(`SELECT 1 FROM refund_records WHERE id = $1`, [reference])).rowCount) await refreshRefund(pool, reference).catch(() => undefined);
      else await refreshPayout(pool, reference).catch(() => undefined);
    }
  });

  /* Seller payout number */
  router.get('/api/seller/payout-details', authenticate, async (request: AuthenticatedRequest, response) => {
    const userId = await findPlatformUserId(pool, request.user!).catch(() => null);
    const seller = userId ? (await pool.query(`SELECT id, payout_network, payout_phone FROM sellers WHERE user_id = $1`, [userId])).rows[0] : null;
    if (!seller) return void response.status(404).json({ error: 'Apply to sell first.' });
    const payouts = await pool.query(`SELECT order_reference, status, amount_minor, commission_minor, currency, hold_reason, paid_at, created_at FROM payout_records WHERE seller_id = $1 ORDER BY created_at DESC LIMIT 50`, [seller.id]);
    response.json({
      enabled: paymentsEnabled(), payoutsOn: payoutsEnabled(), commissionPercent: commissionPercent(),
      network: seller.payout_network, phone: seller.payout_phone ? masked(seller.payout_phone) : null,
      payouts: payouts.rows.map((row) => ({ reference: row.order_reference, status: row.status, amountMinor: Number(row.amount_minor), commissionMinor: Number(row.commission_minor), currency: String(row.currency).trim(), holdReason: row.hold_reason, paidAt: row.paid_at, createdAt: row.created_at })),
    });
  });

  router.put('/api/seller/payout-details', authenticate, async (request: AuthenticatedRequest, response) => {
    const phone = msisdn(request.body?.phone);
    const network = (request.body?.network as Network) in networks ? request.body.network as Network : null;
    if (!phone || !network) return void response.status(400).json({ error: 'Choose the network and enter the mobile money number to be paid on.' });
    const userId = await findPlatformUserId(pool, request.user!).catch(() => null);
    const seller = userId ? (await pool.query(`UPDATE sellers SET payout_network = $2, payout_phone = $3, payout_updated_at = NOW() WHERE user_id = $1 RETURNING id, display_name`, [userId, network, phone])).rows[0] : null;
    if (!seller) return void response.status(404).json({ error: 'Apply to sell first.' });
    // A changed payout number is a classic fraud step: say so to the account owner.
    const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [userId])).rows[0];
    void queueEmail(pool, { to: owner?.email, userId, template: 'payout_details_changed', params: { name: seller.display_name, destination: `${networkNames[network]} ${masked(phone)}` } });
    void recordActivity(pool, request, 'seller', 'seller.payout_details_changed', { subjectType: 'seller', subjectId: seller.id });
    response.json({ network, phone: masked(phone) });
  });

  /* Staff */
  const financeView = requireAnyRole(['super_administrator', 'administrator', 'finance_operator', 'auditor']);
  const financeAct = requireAnyRole(['super_administrator', 'finance_operator']);

  router.get('/api/admin/payments', authenticate, financeView, async (request, response) => {
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    try {
      const payments = await pool.query(`
        SELECT p.id, p.order_reference, p.status, p.method, p.amount_minor, p.refunded_minor, p.currency, p.network, p.payer_phone, p.failure_reason, p.created_at, p.completed_at, u.email
        FROM payment_records p LEFT JOIN users u ON u.id = p.user_id
        WHERE p.provider IN ('pawapay', 'lenco') AND ($1 = '' OR replace(p.order_reference, '-', '') ILIKE '%' || replace($1, '-', '') || '%' OR lower(u.email) = lower($1))
        ORDER BY p.created_at DESC LIMIT 50
      `, [query]);
      const payouts = await pool.query(`
        SELECT p.id, p.order_reference, p.order_id, p.status, p.amount_minor, p.gross_minor, p.commission_minor, p.currency, p.network, p.payee_phone, p.hold_reason, p.failure_reason, p.created_at, p.paid_at, s.display_name
        FROM payout_records p JOIN sellers s ON s.id = p.seller_id WHERE p.provider IN ('pawapay', 'lenco')
        ORDER BY (p.status IN ('on_hold', 'failed', 'queued')) DESC, p.created_at DESC LIMIT 50
      `);
      const cardRefunds = await pool.query(`
        SELECT r.id, r.amount_minor, r.currency, r.reason, r.created_at, o.reference, u.email
        FROM refund_records r JOIN payment_records p ON p.id = r.payment_id LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN users u ON u.id = p.user_id
        WHERE r.status = 'manual' ORDER BY r.created_at
      `);
      const totals = await pool.query(`
        SELECT
          COALESCE(SUM(amount_minor - refunded_minor) FILTER (WHERE status IN ('succeeded', 'partially_refunded')), 0)::bigint AS collected,
          (SELECT COALESCE(SUM(amount_minor), 0) FROM payout_records WHERE status = 'paid')::bigint AS paid_out,
          (SELECT COALESCE(SUM(amount_minor), 0) FROM payout_records WHERE status IN ('queued', 'on_hold', 'failed', 'submitted'))::bigint AS owed,
          (SELECT COALESCE(SUM(commission_minor), 0) FROM payout_records WHERE status = 'paid')::bigint AS commission
        FROM payment_records WHERE provider IN ('pawapay', 'lenco')
      `);
      const t = totals.rows[0];
      response.json({
        enabled: paymentsEnabled(), payoutsOn: payoutsEnabled(),
        totals: { collectedMinor: Number(t.collected), paidOutMinor: Number(t.paid_out), owedMinor: Number(t.owed), commissionMinor: Number(t.commission), currency: market.currency },
        cardRefunds: cardRefunds.rows.map((row) => ({ id: row.id, amountMinor: Number(row.amount_minor), currency: String(row.currency).trim(), reason: row.reason, reference: row.reference, buyerEmail: row.email, createdAt: row.created_at })),
        payments: payments.rows.map((row) => ({ id: row.id, references: row.order_reference, status: row.status, amountMinor: Number(row.amount_minor), refundedMinor: Number(row.refunded_minor), currency: String(row.currency).trim(), method: row.method, network: row.network, phone: masked(row.payer_phone), failureReason: row.failure_reason, buyerEmail: row.email, createdAt: row.created_at, completedAt: row.completed_at })),
        payouts: payouts.rows.map((row) => ({ id: row.id, reference: row.order_reference, orderId: row.order_id, status: row.status, amountMinor: Number(row.amount_minor), grossMinor: Number(row.gross_minor ?? row.amount_minor), commissionMinor: Number(row.commission_minor), currency: String(row.currency).trim(), network: row.network, phone: masked(row.payee_phone), holdReason: row.hold_reason, failureReason: row.failure_reason, seller: row.display_name, createdAt: row.created_at, paidAt: row.paid_at })),
      });
    } catch (error) {
      console.error('Staff payments failed', error);
      response.status(503).json({ error: 'Payments are temporarily unavailable.' });
    }
  });

  router.post('/api/admin/payouts/:payoutId/:action', authenticate, financeAct, async (request: AuthenticatedRequest, response) => {
    const payoutId = String(request.params.payoutId);
    const action = String(request.params.action);
    if (!uuidPattern.test(payoutId) || !['hold', 'release'].includes(action)) return void response.status(404).json({ error: 'Not found.' });
    try {
      if (action === 'hold') {
        const held = await pool.query(`UPDATE payout_records SET status = 'on_hold', hold_reason = 'Held by staff', updated_at = NOW() WHERE id = $1 AND status IN ('queued', 'failed', 'on_hold') RETURNING id`, [payoutId]);
        if (!held.rowCount) return void response.status(409).json({ error: 'Only payouts that haven’t been sent can be held.' });
      } else {
        await pool.query(`UPDATE payout_records SET hold_reason = NULL WHERE id = $1 AND hold_reason = 'Held by staff'`, [payoutId]);
        const result = await submitPayout(pool, payoutId);
        if ('error' in result) return void response.status(409).json(result);
      }
      void recordActivity(pool, request, 'staff', `staff.payout_${action}`, { subjectType: 'payout', subjectId: payoutId });
      response.json({ ok: true });
    } catch (error) {
      console.error('Payout action failed', error);
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  // A card refund is sent from the Lenco dashboard; staff confirm here once it's done, and the buyer is told.
  router.post('/api/admin/refunds/:refundId/complete', authenticate, financeAct, async (request: AuthenticatedRequest, response) => {
    const refundId = String(request.params.refundId);
    if (!uuidPattern.test(refundId)) return void response.status(404).json({ error: 'Not found.' });
    try {
      const done = (await pool.query(`UPDATE refund_records SET status = 'completed', completed_at = NOW() WHERE id = $1 AND status = 'manual' RETURNING id`, [refundId])).rows[0];
      if (!done) return void response.status(409).json({ error: 'That refund isn’t waiting for a card refund.' });
      const refund = (await pool.query(`
        SELECT r.amount_minor, r.currency, r.order_id, o.reference, o.buyer_user_id, o.buyer_display_name, u.email
        FROM refund_records r LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN users u ON u.id = o.buyer_user_id WHERE r.id = $1
      `, [refundId])).rows[0];
      await queueEmail(pool, { to: refund?.email, userId: refund?.buyer_user_id, template: 'refund_sent', params: { reference: refund?.reference, orderId: refund?.order_id, amount: money(Number(refund?.amount_minor ?? 0), String(refund?.currency ?? market.currency).trim()), destination: 'your card', name: refund?.buyer_display_name } });
      void recordActivity(pool, request, 'staff', 'staff.card_refund_completed', { subjectType: 'refund', subjectId: refundId });
      response.json({ ok: true });
    } catch (error) {
      console.error('Card refund confirm failed', error);
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  router.post('/api/admin/orders/:orderId/refund', authenticate, financeAct, async (request: AuthenticatedRequest, response) => {
    const orderId = String(request.params.orderId);
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 500) : '';
    const amountMinor = request.body?.amountMinor === undefined ? undefined : Number(request.body.amountMinor);
    if (!uuidPattern.test(orderId)) return void response.status(404).json({ error: 'Order not found.' });
    if (reason.length < 5) return void response.status(400).json({ error: 'Say why, in a few words. The buyer sees this.' });
    try {
      const staffId = await findPlatformUserId(pool, request.user!);
      const result = await refundOrder(pool, orderId, reason, staffId ?? null, amountMinor);
      if ('error' in result) return void response.status(409).json(result);
      void recordActivity(pool, request, 'staff', 'staff.order_refunded', { subjectType: 'order', subjectId: orderId, metadata: { amountMinor: result.amountMinor, reason } });
      response.json(result);
    } catch (error) {
      console.error('Refund failed', error);
      response.status(503).json({ error: 'The refund couldn’t be started. Try again.' });
    }
  });

  return router;
}
