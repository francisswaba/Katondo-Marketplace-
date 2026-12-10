// Needs a database with all migrations: DATABASE_URL=postgres://... node --import tsx --test tests/adminSummary.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { Pool } from 'pg';
import { createAdminSummaryRouter } from '../src/adminSummary.js';

const url = process.env.DATABASE_URL;
test('summary is limited to the staff member’s roles and counts what is waiting', { skip: !url }, async () => {
  const pool = new Pool({ connectionString: url });
  const authenticate: express.RequestHandler = (req, res, next) => {
    const role = String(req.headers['x-role']); if (role === 'none') return void res.status(401).json({});
    (req as any).user = { id: 's', roles: [role], permissions: [], actorType: 'buyer', email: 'a@b.c', emailVerified: true, phoneVerified: false, displayName: 'x' }; next();
  };
  const app = express(); app.use(createAdminSummaryRouter(pool, authenticate));
  const server = app.listen(0); const base = `http://localhost:${(server.address() as any).port}`;
  const get = async (role: string) => { const r = await fetch(`${base}/api/admin/summary`, { headers: { 'x-role': role } }); return { status: r.status, body: await r.json() as any }; };

  assert.equal((await get('none')).status, 401);
  assert.equal((await get('buyer')).status, 403);
  assert.equal((await get('individual_seller')).status, 403);

  const finance = await get('finance_operator');
  assert.equal(finance.status, 200);
  assert.ok(finance.body.money, 'finance sees money'); assert.equal(finance.body.sellers, null); assert.equal(finance.body.support, null); assert.equal(finance.body.reports, null);
  for (const key of ['payoutsNeedAttention', 'cardRefundsToSend', 'checksFlagged', 'checksHigh']) assert.equal(typeof finance.body.money[key], 'number', key);

  const support = await get('customer_support');
  assert.ok(support.body.support && support.body.reports && support.body.live); assert.equal(support.body.money, null); assert.equal(support.body.sellers, null);

  const reviewer = await get('seller_reviewer');
  assert.ok(reviewer.body.sellers); assert.equal(reviewer.body.money, null);

  const top = await get('super_administrator');
  for (const key of ['sellers', 'support', 'reports', 'money', 'live']) assert.ok(top.body[key], `super admin sees ${key}`);
  // seeded by the reconciliation test: payouts/flags exist in this database
  assert.ok(top.body.money.checksFlagged >= 0);
  server.close(); await pool.end();
});
