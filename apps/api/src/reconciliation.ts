import express, { type Router } from 'express';
import type { Pool } from 'pg';
import { requireAnyRole } from './access.js';

/**
 * Money checks for finance staff: plain SQL rules that flag things a person should look at.
 * Nothing here changes any data. Each rule returns up to 50 rows, newest or worst first.
 *
 * GET /api/admin/finance/reconciliation (super_administrator, administrator, finance_operator, auditor)
 */

export const reconciliationLimits = {
  cashHeldWarnMinor: 200_000,        // K2,000 of cash held by one driver
  cashHeldMaxHours: 48,              // oldest uncollected cash older than this
  fastDeliverySeconds: 120,          // picked up and delivered within two minutes
  refundsInThirtyDays: 3,            // buyer with this many refunds in 30 days
  payoutSubmittedHours: 24,          // sent to the provider but not confirmed
};

export interface Rule { id: string; severity: 'high' | 'medium' | 'low'; title: string; why: string; sql: string; values?: unknown[] }

const limit = 50;
export const rules: Rule[] = [
  {
    id: 'paid_without_payment', severity: 'high', title: 'Order marked paid with no successful payment',
    why: 'The order says it was paid through Katondo, but no succeeded payment record names its reference.',
    sql: `SELECT o.reference, o.total_minor::bigint AS amount_minor, o.paid_at AS at FROM orders o
          WHERE o.payment_method = 'katondo' AND o.payment_status IN ('paid', 'partly_refunded', 'refunded')
            AND NOT EXISTS (SELECT 1 FROM payment_records p WHERE p.status IN ('succeeded', 'partially_refunded', 'refunded') AND position(o.reference IN p.order_reference) > 0)
          ORDER BY o.created_at DESC LIMIT ${limit}`,
  },
  {
    id: 'payout_for_unpaid_order', severity: 'high', title: 'Payout sent for an order that was cancelled, refunded or never paid',
    why: 'Money left to a seller although the buyer’s payment is not standing.',
    sql: `SELECT p.order_reference AS reference, p.amount_minor::bigint, p.paid_at AS at FROM payout_records p JOIN orders o ON o.id = p.order_id
          WHERE p.status IN ('submitted', 'paid') AND (o.status IN ('cancelled', 'refunded') OR o.payment_status IN ('unpaid', 'refunded'))
          ORDER BY p.created_at DESC LIMIT ${limit}`,
  },
  {
    id: 'payout_arithmetic', severity: 'high', title: 'Payout plus commission does not equal the gross amount',
    why: 'Amount sent to the seller plus Katondo’s commission should equal the gross figure.',
    sql: `SELECT order_reference AS reference, amount_minor::bigint, created_at AS at FROM payout_records
          WHERE gross_minor IS NOT NULL AND status IN ('submitted', 'paid') AND amount_minor + commission_minor <> gross_minor
          ORDER BY created_at DESC LIMIT ${limit}`,
  },
  {
    id: 'payout_over_collected', severity: 'high', title: 'Payout larger than what the buyer paid',
    why: 'The seller’s payout can never be more than the order total.',
    sql: `SELECT p.order_reference AS reference, p.amount_minor::bigint, p.created_at AS at FROM payout_records p JOIN orders o ON o.id = p.order_id
          WHERE p.status IN ('submitted', 'paid') AND p.amount_minor > o.total_minor ORDER BY p.created_at DESC LIMIT ${limit}`,
  },
  {
    id: 'refund_over_paid', severity: 'high', title: 'Refunded more than was paid',
    why: 'The refunded total on a payment is higher than the payment.',
    sql: `SELECT order_reference AS reference, refunded_minor::bigint AS amount_minor, created_at AS at FROM payment_records
          WHERE refunded_minor > amount_minor ORDER BY created_at DESC LIMIT ${limit}`,
  },
  {
    id: 'payout_stuck', severity: 'medium', title: 'Payout sent to the provider but not confirmed',
    why: 'It has been waiting longer than expected. Check the provider’s dashboard.',
    sql: `SELECT order_reference AS reference, amount_minor::bigint, created_at AS at FROM payout_records
          WHERE status = 'submitted' AND created_at < NOW() - make_interval(hours => ${reconciliationLimits.payoutSubmittedHours})
          ORDER BY created_at LIMIT ${limit}`,
  },
  {
    id: 'cod_mismatch', severity: 'high', title: 'Driver collected a different cash amount than the order asked for',
    why: 'A delivered job’s cash collected is not equal to the cash due.',
    sql: `SELECT reference, cod_collected_minor::bigint AS amount_minor, delivered_at AS at, cod_amount_minor::bigint AS expected_minor FROM delivery_jobs
          WHERE status = 'delivered' AND cod_amount_minor > 0 AND cod_collected_minor <> cod_amount_minor ORDER BY delivered_at DESC LIMIT ${limit}`,
  },
  {
    id: 'driver_cash_held', severity: 'medium', title: 'A driver is holding a lot of cash, or has held it too long',
    why: 'Cash collected on delivery has not been handed in.',
    sql: `SELECT d.full_name AS reference, (j.collected - COALESCE(h.handed, 0))::bigint AS amount_minor, j.oldest AS at
          FROM drivers d
          JOIN (SELECT driver_id, SUM(cod_collected_minor) AS collected, MIN(delivered_at) AS oldest FROM delivery_jobs WHERE status = 'delivered' AND cod_collected_minor > 0 GROUP BY driver_id) j ON j.driver_id = d.id
          LEFT JOIN (SELECT driver_id, SUM(amount_minor) AS handed FROM delivery_cash_handovers GROUP BY driver_id) h ON h.driver_id = d.id
          WHERE j.collected - COALESCE(h.handed, 0) > 0
            AND (j.collected - COALESCE(h.handed, 0) >= ${reconciliationLimits.cashHeldWarnMinor} OR j.oldest < NOW() - make_interval(hours => ${reconciliationLimits.cashHeldMaxHours}))
          ORDER BY amount_minor DESC LIMIT ${limit}`,
  },
  {
    id: 'cash_handed_over_collected', severity: 'high', title: 'A driver has handed in more cash than they collected',
    why: 'Handovers recorded are higher than cash collected. A handover may have been entered twice or against the wrong driver.',
    sql: `SELECT d.full_name AS reference, (COALESCE(h.handed, 0) - COALESCE(j.collected, 0))::bigint AS amount_minor, NOW() AS at FROM drivers d
          LEFT JOIN (SELECT driver_id, SUM(cod_collected_minor) AS collected FROM delivery_jobs WHERE status = 'delivered' GROUP BY driver_id) j ON j.driver_id = d.id
          LEFT JOIN (SELECT driver_id, SUM(amount_minor) AS handed FROM delivery_cash_handovers GROUP BY driver_id) h ON h.driver_id = d.id
          WHERE COALESCE(h.handed, 0) > COALESCE(j.collected, 0) ORDER BY amount_minor DESC LIMIT ${limit}`,
  },
  {
    id: 'driver_overpaid', severity: 'high', title: 'A driver has been paid more than they earned',
    why: 'Pay recorded is higher than the driver’s pay on delivered jobs.',
    sql: `SELECT d.full_name AS reference, (COALESCE(p.paid, 0) - COALESCE(j.earned, 0))::bigint AS amount_minor, NOW() AS at FROM drivers d
          LEFT JOIN (SELECT driver_id, SUM(driver_pay_minor) AS earned FROM delivery_jobs WHERE status = 'delivered' GROUP BY driver_id) j ON j.driver_id = d.id
          LEFT JOIN (SELECT driver_id, SUM(amount_minor) AS paid FROM delivery_driver_payments GROUP BY driver_id) p ON p.driver_id = d.id
          WHERE COALESCE(p.paid, 0) > COALESCE(j.earned, 0) ORDER BY amount_minor DESC LIMIT ${limit}`,
  },
  {
    id: 'fast_delivery', severity: 'low', title: 'Delivered almost as soon as it was picked up',
    why: 'A very short pick-up to delivery time can mean the status was tapped through. Compare with the distance.',
    sql: `SELECT reference, cod_collected_minor::bigint AS amount_minor, delivered_at AS at FROM delivery_jobs
          WHERE status = 'delivered' AND picked_up_at IS NOT NULL AND delivered_at - picked_up_at < make_interval(secs => ${reconciliationLimits.fastDeliverySeconds})
          ORDER BY delivered_at DESC LIMIT ${limit}`,
  },
  {
    id: 'repeat_refunds', severity: 'medium', title: 'A buyer with several refunds in 30 days',
    why: 'Repeated refunds on one account are worth a look.',
    sql: `SELECT COALESCE(MAX(u.email), 'unknown') AS reference, SUM(r.amount_minor)::bigint AS amount_minor, MAX(r.created_at) AS at
          FROM refund_records r JOIN payment_records p ON p.id = r.payment_id LEFT JOIN users u ON u.id = p.user_id
          WHERE r.created_at > NOW() - INTERVAL '30 days' AND r.status <> 'failed' GROUP BY p.user_id
          HAVING COUNT(*) >= ${reconciliationLimits.refundsInThirtyDays} ORDER BY COUNT(*) DESC LIMIT ${limit}`,
  },
];

export async function runReconciliation(pool: Pool) {
  const out: Array<Omit<Rule, 'sql' | 'values'> & { count: number; items: Array<{ reference: string | null; amountMinor: number | null; at: string | null; expectedMinor?: number }> }> = [];
  for (const rule of rules) {
    const rows = (await pool.query(rule.sql, rule.values ?? [])).rows;
    out.push({
      id: rule.id, severity: rule.severity, title: rule.title, why: rule.why, count: rows.length,
      items: rows.map((row) => ({
        reference: row.reference ?? null, amountMinor: row.amount_minor === null || row.amount_minor === undefined ? null : Number(row.amount_minor),
        at: row.at ? new Date(row.at).toISOString() : null, ...(row.expected_minor !== undefined ? { expectedMinor: Number(row.expected_minor) } : {}),
      })),
    });
  }
  return out;
}

let cache: { at: number; value: Awaited<ReturnType<typeof runReconciliation>> } | null = null;
let running: Promise<Awaited<ReturnType<typeof runReconciliation>>> | null = null;
export const reconciliationCacheMs = 60_000;

/** The checks, reused for a minute so opening the Overview and Money tabs doesn't run every query each time. */
export async function cachedReconciliation(pool: Pool, fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < reconciliationCacheMs) return { checks: cache.value, checkedAt: new Date(cache.at).toISOString() };
  running ??= runReconciliation(pool).finally(() => { running = null; });
  const value = await running;
  cache = { at: Date.now(), value };
  return { checks: value, checkedAt: new Date(cache.at).toISOString() };
}

export function createReconciliationRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const view = requireAnyRole(['super_administrator', 'administrator', 'finance_operator', 'auditor']);
  router.get('/api/admin/finance/reconciliation', authenticate, view, async (request, response) => {
    try {
      const { checks, checkedAt } = await cachedReconciliation(pool, request.query.fresh === '1');
      response.json({ checkedAt, flagged: checks.reduce((sum, check) => sum + check.count, 0), checks });
    } catch (error) {
      console.error('Reconciliation failed', (error as Error).message);
      response.status(503).json({ error: 'The money checks are temporarily unavailable.' });
    }
  });
  return router;
}
