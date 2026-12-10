// Needs a database with all migrations: DATABASE_URL=postgres://... node --import tsx --test tests/adminPaging.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { Pool } from 'pg';
import { createAdministrationRouter } from '../src/admin.js';
import { listSellerApplications } from '../src/sellerQueue.js';

const url = process.env.DATABASE_URL;
test('staff directory and seller queue page, filter and search', { skip: !url }, async () => {
  const pool = new Pool({ connectionString: url });
  const tag = Math.random().toString(36).slice(2, 6);
  // 45 staff, 3 of them in "Finance" with a distinctive name
  for (let i = 0; i < 45; i++) {
    const u = (await pool.query(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [`st-${tag}-${i}`, `staff${i}-${tag}@test.dev`])).rows[0].id;
    await pool.query(`INSERT INTO staff_members (user_id, display_name, roles, department) VALUES ($1, $2, '{support}', $3)`, [u, `Person ${String(i).padStart(2, '0')} ${i < 3 ? 'Zanzibar' + tag : 'Ordinary'}`, i < 3 ? 'Finance' : 'Support']);
  }
  const authenticate: express.RequestHandler = (req, res, next) => {
    const role = String(req.headers['x-role']); if (role === 'none') return void res.status(401).json({});
    (req as any).user = { id: 's', roles: [role], permissions: [], actorType: 'buyer', email: 'a@b.c', emailVerified: true, phoneVerified: false, displayName: 'x' }; next();
  };
  const app = express(); app.use(express.json()); app.use(createAdministrationRouter(pool, authenticate as any));
  const server = app.listen(0); const base = `http://localhost:${(server.address() as any).port}`;
  const get = async (role: string, path: string) => { const r = await fetch(base + path, { headers: { 'x-role': role } }); return { status: r.status, body: await r.json() as any }; };

  assert.equal((await get('administrator', '/api/admin/staff')).status, 403);
  const first = await get('super_administrator', `/api/admin/staff?q=${tag}&page=1&pageSize=20`);
  assert.equal(first.status, 200); assert.equal(first.body.total, 45); assert.equal(first.body.staff.length, 20); assert.equal(first.body.pageSize, 20);
  const third = await get('auditor', `/api/admin/staff?q=${tag}&page=3&pageSize=20`);
  assert.equal(third.body.staff.length, 5);
  const ids = new Set([...first.body.staff, ...(await get('super_administrator', `/api/admin/staff?q=${tag}&page=2&pageSize=20`)).body.staff, ...third.body.staff].map((m: any) => m.user_id));
  assert.equal(ids.size, 45, 'pages do not overlap or skip');
  const zan = await get('super_administrator', `/api/admin/staff?q=Zanzibar${tag}`); assert.equal(zan.body.total, 3);
  const byEmail = await get('super_administrator', `/api/admin/staff?q=staff7-${tag}`); assert.equal(byEmail.body.total, 1);
  assert.equal((await get('super_administrator', `/api/admin/staff?q=${encodeURIComponent('%')}`)).body.total, 0, '% is searched as text');
  assert.equal((await get('super_administrator', '/api/admin/staff?pageSize=9999')).body.pageSize, 50, 'page size is capped');

  // Seller queue: 12 waiting, 5 of them in review
  for (let i = 0; i < 12; i++) {
    const u = (await pool.query(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [`sq-${tag}-${i}`, `seller${i}-${tag}@test.dev`])).rows[0].id;
    const sid = (await pool.query(`INSERT INTO sellers (user_id, seller_type, display_name, verification_status) VALUES ($1, 'individual', $2, $3) RETURNING id`, [u, `Shop ${tag} ${i}`, i < 5 ? 'in_review' : 'pending'])).rows[0].id;
    await pool.query(`INSERT INTO seller_applications (seller_id, legal_name, city, seller_terms_version, privacy_notice_version, accepted_at) VALUES ($1, 'Legal', 'Lusaka', 'v', 'v', NOW() - make_interval(mins => $2))`, [sid, 100 - i]);
  }
  const before = await listSellerApplications(pool, 'ZM', { page: 1, pageSize: 10 });
  assert.ok(before.total >= 12); assert.equal(before.rows.length, 10);
  const inReview = await listSellerApplications(pool, 'ZM', { status: 'in_review', pageSize: 25 });
  assert.ok(inReview.rows.every((r: any) => r.verification_status === 'in_review')); assert.ok(inReview.total >= 5);
  const pending = await listSellerApplications(pool, 'ZM', { status: 'pending', pageSize: 25 });
  assert.equal(pending.total + inReview.total, before.total, 'the two filters add up to all');
  const all = [...(await listSellerApplications(pool, 'ZM', { page: 1, pageSize: 25 })).rows, ...(before.total > 25 ? (await listSellerApplications(pool, 'ZM', { page: 2, pageSize: 25 })).rows : [])];
  assert.equal(new Set(all.map((r: any) => r.id)).size, before.total, 'every waiting application appears exactly once');
  assert.ok(all.every((r: any, i: number) => i === 0 || new Date(all[i - 1].accepted_at) <= new Date(r.accepted_at)), 'oldest first');
  assert.equal((await listSellerApplications(pool, 'ZM', { page: -3, pageSize: 'x', status: 'verified; DROP TABLE sellers' })).size, 10, 'bad input falls back to defaults');
  assert.equal((await listSellerApplications(pool, 'XX', {})).total, 0, 'other countries are not shown');
  server.close(); await pool.end();
});
