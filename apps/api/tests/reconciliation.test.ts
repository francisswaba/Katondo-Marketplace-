// Needs a database with all migrations applied: DATABASE_URL=postgres://... node --import tsx --test tests/reconciliation.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { runReconciliation } from '../src/reconciliation.js';

const url = process.env.DATABASE_URL;
test('money rules flag the bad rows and leave the good ones', { skip: !url }, async () => {
  const pool = new Pool({ connectionString: url });
  const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
  const ref = (n: string) => `KO-${tag}-${n}`;
  const user = (await q(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [`rec-${tag}`, `rec-${tag}@test.dev`]))[0].id;
  const seller = (await q(`INSERT INTO sellers (user_id, seller_type, display_name, verification_status) VALUES ($1, 'business', 'Rec Shop', 'verified') RETURNING id`, [user]))[0].id;
  const order = async (n: string, status: string, pm: string, pay: string, total = 150000) => (await q(`
    INSERT INTO orders (buyer_user_id, seller_id, listing_title, total_minor, currency, country_code, status, fulfilment, payment_method, payment_status, reference, buyer_display_name, paid_at, completed_at, cancelled_at, cancelled_by)
    VALUES ($1, $2, 'Item', $3, 'ZMW', 'ZM', $4, 'platform_delivery', $5, $6, $7, 'B', NOW(), CASE WHEN $4 = 'completed' THEN NOW() END, CASE WHEN $4 = 'cancelled' THEN NOW() END, CASE WHEN $4 = 'cancelled' THEN 'staff' END) RETURNING id`, [user, seller, total, status, pm, pay, ref(n)]))[0].id as string;
  const payment = async (references: string, status: string, amount: number, refunded = 0) => (await q(`
    INSERT INTO payment_records (order_reference, provider, status, amount_minor, currency, idempotency_key, refunded_minor, user_id)
    VALUES ($1, 'lenco', $2, $3, 'ZMW', $4, $5, $6) RETURNING id`, [references, status, amount, `k-${tag}-${Math.random()}`, refunded, user]))[0].id as string;
  const payout = async (n: string, orderId: string | null, status: string, amount: number, commission = 0, gross: number | null = null, ageHours = 1) => q(`
    INSERT INTO payout_records (seller_id, order_reference, provider, status, amount_minor, currency, commission_minor, gross_minor, order_id, created_at)
    VALUES ($1, $2, 'lenco', $3, $4, 'ZMW', $5, $6, $7, NOW() - make_interval(hours => $8))`, [seller, ref(n), status, amount, commission, gross, orderId, ageHours]);

  // paid_without_payment: A1 bad, A2 good
  await order('A1', 'confirmed', 'katondo', 'paid'); const a2 = await order('A2', 'confirmed', 'katondo', 'paid'); await payment(`${ref('A2')},${ref('X9')}`, 'succeeded', 150000);
  // payout_for_unpaid_order: B1 bad (cancelled), B2 good
  const b1 = await order('B1', 'cancelled', 'katondo', 'unpaid'); await payout('B1', b1, 'paid', 100000);
  const b2 = await order('B2', 'completed', 'katondo', 'paid'); await payment(ref('B2'), 'succeeded', 150000); await payout('B2', b2, 'paid', 130000, 20000, 150000);
  // payout_arithmetic: D1 bad
  const d1 = await order('D1', 'completed', 'katondo', 'paid'); await payment(ref('D1'), 'succeeded', 150000); await payout('D1', d1, 'paid', 80000, 1000, 100000);
  // payout_over_collected: E1 bad
  const e1 = await order('E1', 'completed', 'katondo', 'paid'); await payment(ref('E1'), 'succeeded', 150000); await payout('E1', e1, 'paid', 160000);
  // refund_over_paid: F1 bad
  await payment(ref('F1'), 'succeeded', 15000, 20000);
  // payout_stuck: G1 bad (3 days), G2 good (1 hour)
  const g1 = await order('G1', 'completed', 'katondo', 'paid'); await payment(ref('G1'), 'succeeded', 150000); await payout('G1', g1, 'submitted', 100000, 0, null, 72);
  const g2 = await order('G2', 'completed', 'katondo', 'paid'); await payment(ref('G2'), 'succeeded', 150000); await payout('G2', g2, 'submitted', 100000, 0, null, 1);

  // Delivery side
  const driver = async (name: string) => (await q(`INSERT INTO drivers (email, full_name, phone, vehicle_type) VALUES ($1, $2, '0971234567', 'motorbike') RETURNING id`, [`${name}-${tag}@t.dev`.toLowerCase(), `${name} ${tag}`]))[0].id as string;
  const job = async (n: string, drv: string, o: string, cod: number, collected: number, pay: number, deliveredHoursAgo: number, pickedUpSecondsBefore = 900) => q(`
    INSERT INTO delivery_jobs (order_id, reference, status, driver_id, currency, cod_amount_minor, cod_collected_minor, driver_pay_minor, picked_up_at, delivered_at)
    VALUES ($1, $2, 'delivered', $3, 'ZMW', $4, $5, $6, NOW() - make_interval(hours => $7) - make_interval(secs => $8), NOW() - make_interval(hours => $7))`, [o, `DJ-${tag}-${n}`, drv, cod, collected, pay, deliveredHoursAgo, pickedUpSecondsBefore]);
  const dH = await driver('Holder'); await job('H1', dH, await order('H1', 'completed', 'direct', 'not_applicable'), 300000, 300000, 8000, 5);          // K3,000 held: flagged cash_held; collected matches
  const dF = await driver('Fresh'); await job('F1', dF, await order('FR1', 'completed', 'direct', 'not_applicable'), 50000, 50000, 8000, 2);                // small, recent: not flagged
  const dO = await driver('Old'); await job('O1', dO, await order('OL1', 'completed', 'direct', 'not_applicable'), 10000, 10000, 8000, 72);                 // small but 3 days old: flagged
  const dM = await driver('Mismatch'); await job('M1', dM, await order('M1', 'completed', 'direct', 'not_applicable'), 150000, 140000, 8000, 1);            // cod_mismatch
  await q(`INSERT INTO delivery_cash_handovers (driver_id, amount_minor) VALUES ($1, 140000)`, [dM]);                                                       // handed in all collected: ok
  const dX = await driver('Extra'); await job('X1', dX, await order('X1', 'completed', 'direct', 'not_applicable'), 10000, 10000, 8000, 1); await q(`INSERT INTO delivery_cash_handovers (driver_id, amount_minor) VALUES ($1, 25000)`, [dX]); // handed more than collected
  const dP = await driver('Overpaid'); await job('P1', dP, await order('P1', 'completed', 'direct', 'not_applicable'), 0, 0, 8000, 1); await q(`INSERT INTO delivery_driver_payments (driver_id, amount_minor) VALUES ($1, 20000)`, [dP]); // paid 200 > earned 80
  const dQ = await driver('Quick'); await job('Q1', dQ, await order('Q1', 'completed', 'direct', 'not_applicable'), 0, 0, 8000, 1, 30);                      // 30 seconds pick-up to drop

  // repeat_refunds: three refunds for one buyer in 30 days (user's own payments)
  for (let i = 0; i < 3; i++) { const p = await payment(ref(`R${i}`), 'refunded', 10000, 10000); await q(`INSERT INTO refund_records (id, payment_id, amount_minor, currency, requested_by, status) VALUES (gen_random_uuid(), $1, 10000, 'ZMW', 'staff', 'completed')`, [p]); }

  const checks = await runReconciliation(pool);
  const flagged = (id: string) => checks.find((c) => c.id === id)!.items.map((i) => i.reference ?? '');
  const has = (id: string, needle: string) => flagged(id).some((r) => r.includes(needle));

  assert.ok(has('paid_without_payment', ref('A1')), 'A1 flagged'); assert.ok(!has('paid_without_payment', ref('A2')), 'A2 not flagged'); void a2;
  assert.ok(has('payout_for_unpaid_order', ref('B1'))); assert.ok(!has('payout_for_unpaid_order', ref('B2')));
  assert.ok(has('payout_arithmetic', ref('D1'))); assert.ok(!has('payout_arithmetic', ref('B2')), 'B2 adds up');
  assert.ok(has('payout_over_collected', ref('E1'))); assert.ok(!has('payout_over_collected', ref('B2')));
  assert.ok(has('refund_over_paid', ref('F1')));
  assert.ok(has('payout_stuck', ref('G1'))); assert.ok(!has('payout_stuck', ref('G2')));
  assert.ok(has('cod_mismatch', `DJ-${tag}-M1`)); assert.ok(!has('cod_mismatch', `DJ-${tag}-H1`));
  assert.ok(has('driver_cash_held', `Holder ${tag}`)); assert.ok(has('driver_cash_held', `Old ${tag}`)); assert.ok(!has('driver_cash_held', `Fresh ${tag}`)); assert.ok(!has('driver_cash_held', `Mismatch ${tag}`), 'fully handed in');
  assert.ok(has('cash_handed_over_collected', `Extra ${tag}`)); assert.ok(!has('cash_handed_over_collected', `Holder ${tag}`));
  assert.ok(has('driver_overpaid', `Overpaid ${tag}`)); assert.ok(!has('driver_overpaid', `Holder ${tag}`));
  assert.ok(has('fast_delivery', `DJ-${tag}-Q1`)); assert.ok(!has('fast_delivery', `DJ-${tag}-H1`));
  assert.ok(checks.find((c) => c.id === 'repeat_refunds')!.items.some((i) => i.reference === `rec-${tag}@test.dev`));
  // every rule ran and returned the documented shape
  assert.equal(checks.length, 12); for (const c of checks) { assert.ok(['high', 'medium', 'low'].includes(c.severity)); assert.equal(c.count, c.items.length); }
  await pool.end();
});
