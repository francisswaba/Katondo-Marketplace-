// Needs a database with all migrations: DATABASE_URL=postgres://... node --import tsx --test tests/sellerOverview.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';

const url = process.env.DATABASE_URL;
test('seller overview: the shop owner sees orders to confirm; another account sees no shop', { skip: !url }, async () => {
  const { default: express } = await import('express');
  const { createOrdersRouter } = await import('../src/orders.js');
  const pool = new Pool({ connectionString: url });
  const tag = Math.random().toString(36).slice(2, 8);
  const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
  const seller = (await q(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [`so-seller-${tag}`, `so-seller-${tag}@test.dev`]))[0].id;
  const buyer = (await q(`INSERT INTO users (identity_subject, email) VALUES ($1, $2) RETURNING id`, [`so-buyer-${tag}`, `so-buyer-${tag}@test.dev`]))[0].id;
  const shop = (await q(`INSERT INTO sellers (user_id, seller_type, display_name, verification_status) VALUES ($1, 'business', 'Overview Shop', 'verified') RETURNING id`, [seller]))[0].id;
  const order = async (ref: string, status: string, total: number, completed = false) => q(`
    INSERT INTO orders (buyer_user_id, seller_id, listing_title, total_minor, items_total_minor, currency, country_code, status, fulfilment, payment_method, payment_status, reference, buyer_display_name, completed_at, created_at)
    VALUES ($1, $2, 'Navy Blue Shirt', $3, $3, 'ZMW', 'ZM', $4, 'collection', 'direct', 'not_applicable', $5, 'Buyer', CASE WHEN $6 THEN NOW() END, NOW() - INTERVAL '1 day')`, [buyer, shop, total, status, `KO-${tag.toUpperCase().slice(0, 4)}-${ref}`, completed]);
  await order('P001', 'pending', 15000);
  await order('C001', 'confirmed', 20000);
  await order('D001', 'completed', 30000, true);

  let subject = `so-seller-${tag}`;
  const app = express();
  app.use(express.json());
  app.use(createOrdersRouter(pool, (request, _response, next) => {
    (request as unknown as { user: unknown }).user = { id: subject, email: `${subject}@test.dev`, roles: ['business_seller'], permissions: [], actorType: 'seller', emailVerified: true, phoneVerified: false };
    next();
  }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const mine = await (await fetch(`${base}/api/seller/overview`)).json() as Record<string, any>;
    assert.equal(mine.shop.name, 'Overview Shop');
    assert.equal(mine.counts.toConfirm, 1);
    assert.equal(mine.counts.inProgress, 1);
    assert.equal(mine.monthMinor, 30000);
    assert.equal(mine.toConfirm.length, 1);
    assert.equal(mine.toConfirm[0].title, 'Navy Blue Shirt');
    // Confirm-by is 3 days after the order was placed.
    const placed = new Date(mine.toConfirm[0].createdAt).getTime();
    assert.equal(new Date(mine.toConfirm[0].confirmBy).getTime() - placed, 3 * 24 * 3600 * 1000);

    subject = `so-buyer-${tag}`;
    const other = await (await fetch(`${base}/api/seller/overview`)).json() as Record<string, any>;
    assert.equal(other.shop, null);
    assert.equal(other.signedInAs, `so-buyer-${tag}@test.dev`);
    assert.deepEqual(other.toConfirm, []);
  } finally {
    server.close();
    await pool.end();
  }
});
