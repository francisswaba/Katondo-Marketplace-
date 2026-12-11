import { readPin, pinProblem } from './location.js';
import { randomUUID } from 'node:crypto';
import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { platformDeliveryFeeMinor, platformDeliveryOffered, sellerHandoverFeeMinor, sellerHandoverOffered } from './platformDelivery.js';
import { recordActivity } from './activity.js';
import { openAuctionFor } from './auctions.js';
import { paymentsEnabled, paymentWindowMinutes, refundOrder } from './payments.js';
import { queueEmail } from './email.js';
import { ensurePlatformUser, findPlatformUserId } from './identity.js';
import { getMarketConfiguration } from './market.js';

/**
 * Cart, checkout and orders (CHECKOUT_ENABLED=true).
 *
 * A checkout makes one order per seller. For now the buyer pays the seller directly (cash or
 * mobile money when they collect or receive the item); paying through Katondo comes with a
 * licensed payment provider. Stock is taken when an order is placed and put back if it's cancelled.
 *
 * Order life: pending (placed) → confirmed (seller accepts) → ready_for_collection or dispatched
 * → completed. Buyers can cancel until the seller marks it ready or sends it; sellers until it's
 * completed. Orders the seller doesn't confirm within 3 days are cancelled automatically.
 */

export const checkoutEnabled = () => process.env.CHECKOUT_ENABLED === 'true';
const market = getMarketConfiguration();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const openStatuses = ['awaiting_payment', 'pending', 'confirmed', 'ready_for_collection', 'dispatched', 'paid'];
const mediaBase = () => (process.env.MEDIA_BASE_URL ?? '').replace(/\/$/, '');

function money(minor: number, currency = market.currency) {
  return new Intl.NumberFormat(market.locale, { style: 'currency', currency }).format(minor / 100);
}

/** Zambian mobile numbers (097…, 077…, +260 96…) stored as +260XXXXXXXXX. */
function zambianPhone(value: unknown) {
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\s\-().]/g, '').match(/^(?:\+?260|0)?([79][0-9]{8})$/);
  return match ? `+260${match[1]}` : null;
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

type OrderRow = {
  id: string; reference: string; status: string; buyer_user_id: string; seller_id: string; seller_user_id: string;
  seller_name: string; buyer_display_name: string | null; fulfilment: string; listing_title: string;
  total_minor: string; currency: string; buyer_email: string | null; seller_email: string | null;
};

export function createOrdersRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();

  const requireCheckout: express.RequestHandler = (_request, response, next) => {
    if (!checkoutEnabled()) return void response.status(503).json({ error: 'Buying on Katondo isn’t switched on yet.', code: 'checkout_disabled' });
    next();
  };

  async function sellerIdFor(userId: string) {
    const result = await pool.query(`SELECT id FROM sellers WHERE user_id = $1`, [userId]);
    return result.rows[0]?.id as string | undefined;
  }

  async function loadOrder(database: Pool | PoolClient, orderId: string, lock = false) {
    const result = await database.query(`
      SELECT o.id, o.reference, o.status, o.buyer_user_id, o.seller_id, s.user_id AS seller_user_id, s.display_name AS seller_name,
             o.buyer_display_name, o.fulfilment, o.listing_title, o.total_minor, o.currency,
             bu.email AS buyer_email, su.email AS seller_email
      FROM orders o JOIN sellers s ON s.id = o.seller_id
      LEFT JOIN users bu ON bu.id = o.buyer_user_id LEFT JOIN users su ON su.id = s.user_id
      WHERE o.id::text = $1 AND o.reference IS NOT NULL ${lock ? 'FOR UPDATE OF o' : ''}
    `, [orderId]);
    return result.rows[0] as OrderRow | undefined;
  }

  function orderLink(id: string) { return `/orders/${id}`; }

  async function notify(order: OrderRow, to: 'buyer' | 'seller', template: Parameters<typeof queueEmail>[1]['template'], extra: Record<string, string | number | null> = {}) {
    await queueEmail(pool, {
      to: to === 'buyer' ? order.buyer_email : order.seller_email,
      userId: to === 'buyer' ? order.buyer_user_id : order.seller_user_id,
      template,
      params: {
        reference: order.reference, orderId: order.id, sellerName: order.seller_name, buyerName: order.buyer_display_name,
        title: order.listing_title, total: money(Number(order.total_minor), order.currency), fulfilment: order.fulfilment,
        name: to === 'buyer' ? order.buyer_display_name : order.seller_name, ...extra,
      },
    });
  }

  /* ---------------- Cart ---------------- */

  async function readCart(userId: string) {
    const items = await pool.query(`
      SELECT ci.listing_id, ci.quantity, l.title, l.price_minor, l.currency, l.quantity AS available, l.status,
             l.seller_id, s.display_name AS seller_name, s.user_id AS seller_user_id, s.verification_status, su.status AS seller_account,
             (SELECT COALESCE(m.thumbnail_key, m.object_key) FROM listing_media m WHERE m.listing_id = l.id AND m.media_type = 'image' ORDER BY m.sort_order LIMIT 1) AS image_key,
             l.product_type,
             EXISTS (SELECT 1 FROM auctions a WHERE a.listing_id = l.id AND a.status IN ('scheduled', 'live')) AS in_auction
      FROM cart_items ci JOIN listings l ON l.id = ci.listing_id JOIN sellers s ON s.id = l.seller_id JOIN users su ON su.id = s.user_id
      WHERE ci.user_id = $1 ORDER BY ci.added_at
    `, [userId]);
    const sellerIds = [...new Set(items.rows.map((row) => row.seller_id))];
    const delivery = sellerIds.length ? (await pool.query(`
      SELECT id, seller_id, service_area, fee_minor, estimated_min_days, estimated_max_days FROM delivery_options
      WHERE seller_id = ANY($1::uuid[]) AND delivery_mode = 'seller_arranged' AND is_active
    `, [sellerIds])).rows : [];
    const groups = new Map<string, { sellerId: string; sellerName: string; delivery: unknown; items: unknown[] }>();
    for (const row of items.rows) {
      const problem = row.seller_user_id === userId ? 'This is from your own shop.'
        : row.status !== 'published' || row.verification_status !== 'verified' || row.seller_account !== 'active' ? 'No longer available.'
          : row.in_auction ? 'Up for auction now: bid instead.'
          : row.available < 1 ? 'Sold out.'
            : row.available < row.quantity ? `Only ${row.available} left.` : null;
      if (!groups.has(row.seller_id)) {
        const option = delivery.find((item) => item.seller_id === row.seller_id);
        groups.set(row.seller_id, {
          sellerId: row.seller_id, sellerName: row.seller_name,
          delivery: option ? { id: option.id, area: option.service_area, feeMinor: Number(option.fee_minor), minDays: option.estimated_min_days, maxDays: option.estimated_max_days } : null,
          items: [],
        });
      }
      groups.get(row.seller_id)!.items.push({
        listingId: row.listing_id, title: row.title, priceMinor: Number(row.price_minor), currency: String(row.currency).trim(),
        quantity: row.quantity, available: row.available, problem, productType: row.product_type,
        imageUrl: row.image_key && mediaBase() ? `${mediaBase()}/${row.image_key}` : null,
      });
    }
    return { currency: market.currency, platformDelivery: platformDeliveryOffered() ? { feeMinor: platformDeliveryFeeMinor() } : null, sellers: [...groups.values()] };
  }

  router.get('/api/cart', authenticate, requireCheckout, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      response.json(userId ? await readCart(userId) : { currency: market.currency, sellers: [] });
    } catch (error) {
      console.error('Cart read failed', error);
      response.status(503).json({ error: 'Your cart is temporarily unavailable.' });
    }
  });

  router.get('/api/cart/count', authenticate, async (request: AuthenticatedRequest, response) => {
    if (!checkoutEnabled()) return void response.json({ count: 0 });
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const result = userId ? await pool.query(`SELECT COALESCE(SUM(quantity), 0)::int AS count FROM cart_items WHERE user_id = $1`, [userId]) : null;
      response.json({ count: result?.rows[0].count ?? 0 });
    } catch {
      response.json({ count: 0 });
    }
  });

  router.put('/api/cart/items/:listingId', authenticate, requireCheckout, async (request: AuthenticatedRequest, response) => {
    const listingId = String(request.params.listingId);
    const quantity = Number(request.body?.quantity);
    if (!uuidPattern.test(listingId) || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) {
      return void response.status(400).json({ error: 'Choose a quantity between 1 and 99.' });
    }
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      if (quantity === 0) {
        await pool.query(`DELETE FROM cart_items WHERE user_id = $1 AND listing_id = $2`, [userId, listingId]);
        return void response.json(await readCart(userId));
      }
      const listing = await pool.query(`
        SELECT l.quantity, s.user_id AS seller_user_id FROM listings l JOIN sellers s ON s.id = l.seller_id JOIN users su ON su.id = s.user_id
        WHERE l.id = $1 AND l.status = 'published' AND s.verification_status = 'verified' AND su.status = 'active'
      `, [listingId]);
      if (!listing.rows[0]) return void response.status(404).json({ error: 'That item isn’t available.' });
      if (listing.rows[0].seller_user_id === userId) return void response.status(400).json({ error: 'You can’t buy from your own shop.' });
      if (listing.rows[0].quantity < 1) return void response.status(409).json({ error: 'That item is sold out.' });
      if (await openAuctionFor(pool, listingId)) return void response.status(409).json({ error: 'This item is up for auction. Place a bid instead.', code: 'in_auction' });
      const lines = await pool.query(`SELECT COUNT(*)::int AS count FROM cart_items WHERE user_id = $1 AND listing_id <> $2`, [userId, listingId]);
      if (lines.rows[0].count >= 50) return void response.status(400).json({ error: 'Your cart is full. Check out or remove something first.' });
      await pool.query(`
        INSERT INTO cart_items (user_id, listing_id, quantity) VALUES ($1, $2, $3)
        ON CONFLICT (user_id, listing_id) DO UPDATE SET quantity = EXCLUDED.quantity
      `, [userId, listingId, Math.min(quantity, listing.rows[0].quantity)]);
      response.json(await readCart(userId));
    } catch (error) {
      console.error('Cart update failed', error);
      response.status(503).json({ error: 'Your cart couldn’t be updated. Try again.' });
    }
  });

  /* ---------------- Checkout ---------------- */

  router.post('/api/checkout', authenticate, requireCheckout, async (request: AuthenticatedRequest, response) => {
    const groups = Array.isArray(request.body?.sellers) ? request.body.sellers : [];
    if (!groups.length || groups.length > 20) return void response.status(400).json({ error: 'Your cart is empty.' });
    const payThroughKatondo = request.body?.paymentMethod === 'katondo';
    if (payThroughKatondo && !paymentsEnabled()) return void response.status(400).json({ error: 'Paying through Katondo isn’t switched on yet. Choose to pay the seller directly.' });
    if (!payThroughKatondo && (request.body?.paymentMethod !== 'direct' || request.body?.acceptDirectPayment !== true)) {
      return void response.status(400).json({ error: 'Confirm that you’ll pay the seller directly.' });
    }
    const phone = zambianPhone(request.body?.contactPhone);
    if (!phone) return void response.status(400).json({ error: 'Give a Zambian phone number the seller can reach you on.' });
    const client = await pool.connect();
    const created: Array<{ id: string; reference: string }> = [];
    const soldOut: Array<{ listingId: string; title: string; sellerId: string }> = [];
    try {
      const userId = await ensurePlatformUser(client, request.user!);
      const recent = await client.query(`SELECT COUNT(*)::int AS count FROM orders WHERE buyer_user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`, [userId]);
      if (recent.rows[0].count >= 20) return void response.status(429).json({ error: 'You’ve placed a lot of orders in the last hour. Try again later.' });
      const checkoutId = randomUUID();
      await client.query('BEGIN');
      for (const group of groups) {
        const sellerId = String(group?.sellerId ?? '');
        const fulfilment = group?.fulfilment;
        if (!uuidPattern.test(sellerId) || !['collection', 'seller_delivery', 'platform_delivery'].includes(fulfilment)) throw new CheckoutError('Choose how you’ll get each order.');
        if (fulfilment === 'platform_delivery' && !platformDeliveryOffered()) throw new CheckoutError('Katondo delivery isn’t available right now. Choose collection or seller delivery.');
        const delivered = fulfilment !== 'collection';
        const address = cleanText(group?.deliveryAddress, 500);
        if (delivered && (!address || address.length < 8)) throw new CheckoutError('Give a delivery address with enough detail for the seller to find you.');
        // The district comes from a list, so deliveries can be counted by place; the
        // street and area stay free text beside it, so nothing the seller needs is lost.
        const placeId = typeof group?.deliveryPlaceId === 'string' && uuidPattern.test(group.deliveryPlaceId) ? group.deliveryPlaceId : null;
        if (delivered && !placeId) throw new CheckoutError('Choose the district you want the order delivered to.');
        const pin = delivered ? readPin(group?.deliveryPin) : null;
        if (pin === 'invalid') throw new CheckoutError(pinProblem);
        const landmark = delivered ? cleanText(group?.deliveryLandmark, 200) : null;
        if (placeId) {
          const place = await client.query(`SELECT id FROM analytics.places WHERE id = $1 AND country_code = $2 AND is_active`, [placeId, market.countryCode]);
          if (!place.rowCount) throw new CheckoutError('Choose a district from the list.');
        }
        const items = await client.query(`
          SELECT ci.listing_id, ci.quantity, l.title, l.price_minor, l.currency, s.display_name, s.user_id AS seller_user_id
          FROM cart_items ci JOIN listings l ON l.id = ci.listing_id JOIN sellers s ON s.id = l.seller_id JOIN users su ON su.id = s.user_id
          WHERE ci.user_id = $1 AND l.seller_id = $2 AND l.status = 'published' AND s.verification_status = 'verified' AND su.status = 'active'
          ORDER BY ci.added_at FOR UPDATE OF l
        `, [userId, sellerId]);
        if (!items.rowCount) throw new CheckoutError('Something in your cart is no longer available. Check your cart and try again.');
        if (items.rows[0].seller_user_id === userId) throw new CheckoutError('You can’t buy from your own shop.');
        let option = null;
        if (fulfilment === 'seller_delivery') {
          option = (await client.query(`SELECT id, fee_minor FROM delivery_options WHERE seller_id = $1 AND delivery_mode = 'seller_arranged' AND is_active`, [sellerId])).rows[0];
          if (!option) throw new CheckoutError(`${items.rows[0].display_name} doesn’t deliver. Choose collection instead.`);
        }
        let itemsTotal = 0;
        for (const item of items.rows) {
          const taken = await client.query(`UPDATE listings SET quantity = quantity - $2, updated_at = NOW() WHERE id = $1 AND quantity >= $2 RETURNING quantity`, [item.listing_id, item.quantity]);
          if (!taken.rowCount) throw new CheckoutError(`“${item.title}” doesn’t have enough left. Check your cart and try again.`);
          if (taken.rows[0].quantity === 0) soldOut.push({ listingId: item.listing_id, title: item.title, sellerId });
          itemsTotal += Number(item.price_minor) * item.quantity;
        }
        const fee = option ? Number(option.fee_minor) : fulfilment === 'platform_delivery' ? platformDeliveryFeeMinor() : 0;
        const count = items.rows.length;
        const title = count === 1 ? items.rows[0].title : `${items.rows[0].title} and ${count - 1} more`;
        const order = await client.query(`
          INSERT INTO orders (
            buyer_user_id, seller_id, listing_id, listing_title, quantity, total_minor, currency, country_code, status,
            reference, checkout_id, buyer_display_name, items_total_minor, delivery_fee_minor, fulfilment, delivery_option_id,
            delivery_address, contact_phone, buyer_note, payment_method, payment_status, payment_due_at,
            delivery_place_id, delivery_line, delivery_lat, delivery_lng, delivery_landmark
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $18,
            katondo_new_order_reference(),
            $9, $10, $11, $12, $13, $14, $15, $16, $17, $19, $20, CASE WHEN $19 = 'katondo' THEN NOW() + make_interval(mins => $21) ELSE NULL END,
            $22, $23, $24, $25, $26)
          RETURNING id, reference
        `, [
          userId, sellerId, items.rows[0].listing_id, title.slice(0, 200), items.rows.reduce((sum, item) => sum + item.quantity, 0),
          itemsTotal + fee, market.currency, market.countryCode, checkoutId, request.user!.displayName?.slice(0, 80) || 'Katondo buyer',
          itemsTotal, fee, fulfilment, option?.id ?? null, delivered ? address : null, phone, cleanText(group?.note, 500),
          payThroughKatondo ? 'awaiting_payment' : 'pending', payThroughKatondo ? 'katondo' : 'direct', payThroughKatondo ? 'unpaid' : 'not_applicable', paymentWindowMinutes(),
          placeId, delivered ? address : null, pin?.lat ?? null, pin?.lng ?? null, landmark,
        ]);
        for (const item of items.rows) {
          await client.query(`
            INSERT INTO order_items (order_id, listing_id, title, unit_price_minor, quantity, line_total_minor) VALUES ($1, $2, $3, $4, $5, $6)
          `, [order.rows[0].id, item.listing_id, item.title, item.price_minor, item.quantity, Number(item.price_minor) * item.quantity]);
        }
        await client.query(`INSERT INTO order_events (order_id, status, actor, actor_user_id) VALUES ($1, $3, 'buyer', $2)`, [order.rows[0].id, userId, payThroughKatondo ? 'awaiting_payment' : 'pending']);
        await client.query(`DELETE FROM cart_items WHERE user_id = $1 AND listing_id = ANY($2::uuid[])`, [userId, items.rows.map((item) => item.listing_id)]);
        created.push(order.rows[0]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof CheckoutError) return void response.status(409).json({ error: error.message });
      console.error('Checkout failed', error);
      return void response.status(503).json({ error: 'Your order couldn’t be placed. Nothing was charged. Try again in a moment.' });
    } finally {
      client.release();
    }
    response.status(201).json({ orders: created, checkoutId: created.length ? (await pool.query(`SELECT checkout_id FROM orders WHERE id = $1`, [created[0].id])).rows[0]?.checkout_id : null, paymentRequired: payThroughKatondo });
    for (const order of created) {
      const row = await loadOrder(pool, order.id);
      if (!row) continue;
      // Paid orders reach the seller once the payment completes (payments.ts).
      if (!payThroughKatondo) {
        void notify(row, 'buyer', 'order_placed');
        void notify(row, 'seller', 'order_received');
      }
      void recordActivity(pool, request, 'buyer', 'buyer.order_placed', { subjectType: 'order', subjectId: order.id });
    }
    for (const item of soldOut) {
      const seller = await pool.query(`SELECT s.display_name, s.user_id, u.email FROM sellers s JOIN users u ON u.id = s.user_id WHERE s.id = $1`, [item.sellerId]).catch(() => null);
      const row = seller?.rows[0];
      if (row) void queueEmail(pool, { to: row.email, userId: row.user_id, template: 'listing_sold_out', params: { name: row.display_name, title: item.title, listingId: item.listingId } });
    }
  });

  /* ---------------- Viewing orders ---------------- */

  const listColumns = `
    o.id, o.reference, o.status, o.listing_title, o.quantity, o.total_minor, o.items_total_minor, o.delivery_fee_minor,
    o.currency, o.fulfilment, o.payment_method, o.payment_status, o.payment_due_at, o.checkout_id, o.refunded_minor, o.created_at, o.completed_at, o.cancelled_at,
    s.id AS seller_id, s.display_name AS seller_name, o.buyer_display_name
  `;

  function mapListRow(row: Record<string, any>) {
    return {
      id: row.id, reference: row.reference, status: row.status, title: row.listing_title, quantity: row.quantity,
      totalMinor: Number(row.total_minor), itemsTotalMinor: Number(row.items_total_minor ?? row.total_minor), deliveryFeeMinor: Number(row.delivery_fee_minor ?? 0),
      currency: String(row.currency).trim(), fulfilment: row.fulfilment, paymentMethod: row.payment_method,
      paymentStatus: row.payment_status, paymentDueAt: row.payment_due_at?.toISOString?.() ?? null, checkoutId: row.checkout_id, refundedMinor: Number(row.refunded_minor ?? 0),
      sellerId: row.seller_id, sellerName: row.seller_name, buyerName: row.buyer_display_name,
      createdAt: row.created_at.toISOString(), completedAt: row.completed_at?.toISOString() ?? null, cancelledAt: row.cancelled_at?.toISOString() ?? null,
    };
  }

  router.get('/api/orders', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      if (!userId) return void response.json({ orders: [] });
      const result = await pool.query(`
        SELECT ${listColumns} FROM orders o JOIN sellers s ON s.id = o.seller_id
        WHERE o.buyer_user_id = $1 AND o.reference IS NOT NULL ORDER BY o.created_at DESC LIMIT 200
      `, [userId]);
      response.json({ orders: result.rows.map(mapListRow) });
    } catch (error) {
      console.error('Orders list failed', error);
      response.status(503).json({ error: 'Your orders are temporarily unavailable.' });
    }
  });

  router.get('/api/seller/orders', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const sellerId = userId ? await sellerIdFor(userId) : undefined;
      if (!sellerId) return void response.json({ orders: [] });
      const result = await pool.query(`
        SELECT ${listColumns} FROM orders o JOIN sellers s ON s.id = o.seller_id
        WHERE o.seller_id = $1 AND o.reference IS NOT NULL AND o.status <> 'awaiting_payment'
        ORDER BY (o.status = ANY($2::text[])) DESC, o.created_at DESC LIMIT 300
      `, [sellerId, openStatuses]);
      response.json({ orders: result.rows.map(mapListRow) });
    } catch (error) {
      console.error('Seller orders list failed', error);
      response.status(503).json({ error: 'Your orders are temporarily unavailable.' });
    }
  });

  /**
   * Everything the Seller centre's "Today" page, the header's Seller centre button and the app's
   * selling tabs need, in one request. `shop: null` means this account has no shop, which the
   * website and app say plainly (orders only show for the account that owns the shop).
   */
  router.get('/api/seller/overview', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const shop = userId ? (await pool.query(`SELECT id, display_name, verification_status FROM sellers WHERE user_id = $1`, [userId])).rows[0] : undefined;
      const signedInAs = request.user?.email ?? null;
      if (!shop) return void response.json({ signedInAs, shop: null, toConfirm: [], counts: { toConfirm: 0, inProgress: 0 }, monthMinor: 0, currency: market.currency });
      const [pending, counts, listings] = await Promise.all([
        pool.query(`
          SELECT ${listColumns}, o.created_at + INTERVAL '3 days' AS confirm_by FROM orders o JOIN sellers s ON s.id = o.seller_id
          WHERE o.seller_id = $1 AND o.reference IS NOT NULL AND o.status = 'pending' ORDER BY o.created_at ASC LIMIT 20`, [shop.id]),
        pool.query(`
          SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS to_confirm,
                 COUNT(*) FILTER (WHERE status = ANY($2::text[]) AND status NOT IN ('awaiting_payment', 'pending'))::int AS in_progress,
                 COALESCE(SUM(items_total_minor) FILTER (WHERE status = 'completed' AND completed_at >= date_trunc('month', NOW())), 0)::bigint AS month_minor
          FROM orders WHERE seller_id = $1 AND reference IS NOT NULL`, [shop.id, openStatuses]),
        pool.query(`SELECT COUNT(*)::int AS on_sale FROM listings WHERE seller_id = $1 AND status = 'published' AND quantity > 0`, [shop.id]),
      ]);
      const row = counts.rows[0];
      response.json({
        signedInAs,
        shop: { id: shop.id, name: shop.display_name, status: shop.verification_status, onSale: listings.rows[0].on_sale },
        toConfirm: pending.rows.map((order) => ({ ...mapListRow(order), confirmBy: order.confirm_by.toISOString() })),
        counts: { toConfirm: row.to_confirm, inProgress: row.in_progress },
        monthMinor: Number(row.month_minor),
        currency: market.currency,
      });
    } catch (error) {
      console.error('Seller overview failed', error);
      response.status(503).json({ error: 'Your shop is temporarily unavailable.' });
    }
  });

  router.get('/api/seller/sales-summary', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const sellerId = userId ? await sellerIdFor(userId) : undefined;
      if (!sellerId) return void response.json({ summary: null });
      const result = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
          COALESCE(SUM(items_total_minor) FILTER (WHERE status = 'completed'), 0)::bigint AS completed_minor,
          COUNT(*) FILTER (WHERE status = 'completed' AND completed_at >= date_trunc('month', NOW()))::int AS month_completed,
          COALESCE(SUM(items_total_minor) FILTER (WHERE status = 'completed' AND completed_at >= date_trunc('month', NOW())), 0)::bigint AS month_minor,
          COUNT(*) FILTER (WHERE status = ANY($2::text[]))::int AS open,
          COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
        FROM orders WHERE seller_id = $1 AND reference IS NOT NULL
      `, [sellerId, openStatuses]);
      const row = result.rows[0];
      response.json({ summary: { currency: market.currency, completed: row.completed, completedMinor: Number(row.completed_minor), monthCompleted: row.month_completed, monthMinor: Number(row.month_minor), open: row.open, cancelled: row.cancelled } });
    } catch (error) {
      console.error('Sales summary failed', error);
      response.status(503).json({ error: 'Your sales summary is temporarily unavailable.' });
    }
  });

  // Sales history as a spreadsheet file (one row per item), for the seller's own records and tax.
  router.get('/api/seller/orders/export', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const sellerId = userId ? await sellerIdFor(userId) : undefined;
      if (!sellerId) return void response.status(404).json({ error: 'Apply to sell first.' });
      const rows = await pool.query(`
        SELECT o.reference, o.created_at, o.completed_at, o.status, o.fulfilment, o.buyer_display_name, oi.title, oi.quantity,
               oi.unit_price_minor, oi.line_total_minor, o.delivery_fee_minor, o.total_minor, o.currency
        FROM orders o JOIN order_items oi ON oi.order_id = o.id
        WHERE o.seller_id = $1 AND o.reference IS NOT NULL ORDER BY o.created_at DESC, oi.title LIMIT 20000
      `, [sellerId]);
      const cell = (value: unknown) => {
        const textValue = value === null || value === undefined ? '' : String(value);
        const safe = /^[=+\-@\t\r]/.test(textValue) ? `'${textValue}` : textValue;
        return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const amount = (minor: unknown) => (Number(minor) / 100).toFixed(2);
      const lines = [['Order', 'Placed', 'Completed', 'Status', 'How', 'Buyer', 'Item', 'Quantity', 'Unit price', 'Line total', 'Delivery fee (per order)', 'Order total', 'Currency'].join(',')];
      for (const row of rows.rows) {
        lines.push([row.reference, row.created_at.toISOString().slice(0, 10), row.completed_at ? row.completed_at.toISOString().slice(0, 10) : '', row.status, row.fulfilment,
          row.buyer_display_name, row.title, row.quantity, amount(row.unit_price_minor), amount(row.line_total_minor), amount(row.delivery_fee_minor), amount(row.total_minor), String(row.currency).trim()].map(cell).join(','));
      }
      response.set('Content-Type', 'text/csv; charset=utf-8');
      response.set('Content-Disposition', `attachment; filename="katondo-sales-${new Date().toISOString().slice(0, 10)}.csv"`);
      response.send('\ufeff' + lines.join('\r\n'));
    } catch (error) {
      console.error('Sales export failed', error);
      response.status(503).json({ error: 'Your sales history couldn’t be downloaded. Try again.' });
    }
  });

  router.get('/api/orders/:orderId', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const order = userId ? await loadOrder(pool, String(request.params.orderId)) : undefined;
      if (!order || (order.buyer_user_id !== userId && order.seller_user_id !== userId)) return void response.status(404).json({ error: 'Order not found.' });
      const role = order.buyer_user_id === userId ? 'buyer' : 'seller';
      const [detail, items, events] = await Promise.all([
        pool.query(`SELECT ${listColumns}, o.delivery_address, o.delivery_lat, o.delivery_lng, o.delivery_landmark, o.contact_phone, o.buyer_note, o.cancel_reason, o.cancelled_by, o.completed_by, o.listing_id
          FROM orders o JOIN sellers s ON s.id = o.seller_id WHERE o.id = $1`, [order.id]),
        pool.query(`SELECT listing_id, title, unit_price_minor, quantity, line_total_minor FROM order_items WHERE order_id = $1 ORDER BY title`, [order.id]),
        pool.query(`SELECT status, actor, note, created_at FROM order_events WHERE order_id = $1 ORDER BY created_at`, [order.id]),
      ]);
      const row = detail.rows[0];
      const status = order.status;
      const actions: string[] = [];
      const paidThroughKatondo = row.payment_method === 'katondo';
      if (role === 'buyer') {
        if (status === 'awaiting_payment') actions.push('pay');
        if (['awaiting_payment', 'pending', 'confirmed'].includes(status)) actions.push('cancel');
        if (['confirmed', 'ready_for_collection', 'dispatched'].includes(status)) actions.push('complete');
      } else {
        if (status === 'pending') actions.push('confirm');
        // With Katondo delivery the driver takes over once the seller confirms, so the seller has nothing more to press.
        if (status === 'confirmed' && order.fulfilment !== 'platform_delivery') actions.push(order.fulfilment === 'seller_delivery' ? 'dispatch' : 'ready');
        // A seller who would rather not deliver can hand it to a Katondo driver for a fee.
        if (status === 'confirmed' && order.fulfilment === 'seller_delivery' && sellerHandoverOffered()) actions.push('handover');
        // When Katondo holds the payment, only the buyer confirms they have the item.
        if (['ready_for_collection', 'dispatched'].includes(status) && !paidThroughKatondo && order.fulfilment !== 'platform_delivery') actions.push('complete');
        if (['pending', 'confirmed', 'ready_for_collection', 'dispatched'].includes(status)) actions.push('cancel');
      }
      response.json({
        role,
        actions,
        order: {
          ...mapListRow(row),
          listingId: row.listing_id, handoverFeeMinor: actions.includes('handover') ? sellerHandoverFeeMinor() : undefined,
          deliveryAddress: row.delivery_address, deliveryPin: row.delivery_lat === null ? null : { lat: row.delivery_lat, lng: row.delivery_lng }, deliveryLandmark: row.delivery_landmark, contactPhone: row.contact_phone, note: row.buyer_note,
          cancelReason: row.cancel_reason, cancelledBy: row.cancelled_by, completedBy: row.completed_by,
          items: items.rows.map((item) => ({ listingId: item.listing_id, title: item.title, unitPriceMinor: Number(item.unit_price_minor), quantity: item.quantity, lineTotalMinor: Number(item.line_total_minor) })),
          events: events.rows.map((event) => ({ status: event.status, actor: event.actor, note: event.note, at: event.created_at.toISOString() })),
        },
      });
    } catch (error) {
      console.error('Order read failed', error);
      response.status(503).json({ error: 'This order is temporarily unavailable.' });
    }
  });

  /* ---------------- Moving an order along ---------------- */

  type Move = { from: string[]; to: string; by: 'buyer' | 'seller' | 'either'; column: string; needsReason?: boolean; fulfilment?: string; email: Array<[ 'buyer' | 'seller', Parameters<typeof queueEmail>[1]['template'] ]> };
  const moves: Record<string, Move> = {
    confirm: { from: ['pending'], to: 'confirmed', by: 'seller', column: 'confirmed_at', email: [['buyer', 'order_confirmed']] },
    ready: { from: ['confirmed'], to: 'ready_for_collection', by: 'seller', column: 'ready_at', fulfilment: 'collection', email: [['buyer', 'order_ready']] },
    dispatch: { from: ['confirmed'], to: 'dispatched', by: 'seller', column: 'dispatched_at', fulfilment: 'seller_delivery', email: [['buyer', 'order_dispatched']] },
    complete: { from: ['confirmed', 'ready_for_collection', 'dispatched'], to: 'completed', by: 'either', column: 'completed_at', email: [['buyer', 'order_completed'], ['seller', 'order_completed']] },
    cancel: { from: ['awaiting_payment', 'pending', 'confirmed', 'ready_for_collection', 'dispatched'], to: 'cancelled', by: 'either', column: 'cancelled_at', needsReason: true, email: [] },
  };

  router.post('/api/orders/:orderId/:action', (request, response, next) => {
    // Only order steps are handled here; anything else (such as /review) belongs to another router.
    if (!Object.hasOwn(moves, String(request.params.action))) return next('route');
    next();
  }, authenticate, async (request: AuthenticatedRequest, response) => {
    const move = moves[String(request.params.action)];
    const reason = cleanText(request.body?.reason, 500);
    if (move.needsReason && (!reason || reason.length < 3)) return void response.status(400).json({ error: 'Say briefly why you’re cancelling. The other person will see it.' });
    const client = await pool.connect();
    let order: OrderRow | undefined;
    let actor: 'buyer' | 'seller' = 'buyer';
    let refundNeeded = false;
    try {
      const userId = await ensurePlatformUser(client, request.user!);
      await client.query('BEGIN');
      order = await loadOrder(client, String(request.params.orderId), true);
      if (!order || (order.buyer_user_id !== userId && order.seller_user_id !== userId)) {
        await client.query('ROLLBACK');
        return void response.status(404).json({ error: 'Order not found.' });
      }
      actor = order.seller_user_id === userId ? 'seller' : 'buyer';
      const paymentRow = (await client.query(`SELECT payment_method, payment_status FROM orders WHERE id = $1`, [order.id])).rows[0];
      const katondoPaid = paymentRow.payment_method === 'katondo';
      refundNeeded = move.to === 'cancelled' && katondoPaid && ['paid', 'partly_refunded'].includes(paymentRow.payment_status);
      let allowedFrom = move.from;
      if (move.to === 'cancelled' && actor === 'buyer') allowedFrom = ['awaiting_payment', 'pending', 'confirmed'];
      if (move.to === 'cancelled' && actor === 'seller') allowedFrom = ['pending', 'confirmed', 'ready_for_collection', 'dispatched'];
      if (move.to === 'completed' && actor === 'seller') allowedFrom = katondoPaid ? [] : ['ready_for_collection', 'dispatched'];
      if ((move.by !== 'either' && move.by !== actor) || !allowedFrom.includes(order.status) || (move.fulfilment && move.fulfilment !== order.fulfilment)) {
        await client.query('ROLLBACK');
        return void response.status(409).json({ error: actor === 'buyer' && move.to === 'cancelled'
          ? 'The seller has already got this order ready. Message them, or open a help request.'
          : 'This order has moved on. Reload the page to see where it is.' });
      }
      await client.query(`
        UPDATE orders SET status = $2, ${move.column} = NOW(), updated_at = NOW()
          ${move.to === 'cancelled' ? ', cancelled_by = $3, cancel_reason = $4' : move.to === 'completed' ? ', completed_by = $3' : ''}
        WHERE id = $1
      `, move.to === 'cancelled' ? [order.id, move.to, actor, reason] : move.to === 'completed' ? [order.id, move.to, actor] : [order.id, move.to]);
      if (move.to === 'cancelled') {
        // Put the stock back.
        await client.query(`
          UPDATE listings l SET quantity = l.quantity + oi.quantity, updated_at = NOW()
          FROM order_items oi WHERE oi.order_id = $1 AND oi.listing_id = l.id
        `, [order.id]);
      }
      await client.query(`INSERT INTO order_events (order_id, status, actor, actor_user_id, note) VALUES ($1, $2, $3, $4, $5)`, [order.id, move.to, actor, userId, reason]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Order update failed', error);
      return void response.status(503).json({ error: 'That didn’t save. Try again in a moment.' });
    } finally {
      client.release();
    }
    response.json({ status: move.to, refunding: refundNeeded });
    if (refundNeeded) await refundOrder(pool, order!.id, `Order cancelled by the ${actor}: ${reason ?? ''}`.trim(), null).catch((error) => console.error('Refund on cancel failed', (error as Error).message));
    const fresh = await loadOrder(pool, order!.id);
    if (!fresh) return;
    if (move.to === 'cancelled') void notify(fresh, actor === 'buyer' ? 'seller' : 'buyer', 'order_cancelled', { reason, cancelledBy: actor });
    for (const [to, template] of move.email) void notify(fresh, to, template, { reviews: process.env.REVIEWS_ENABLED === 'true' ? 'yes' : null, role: to });
    void recordActivity(pool, request, actor, `${actor}.order_${move.to}`, { subjectType: 'order', subjectId: fresh.id });
  });

  /* ---------------- Seller delivery settings ---------------- */

  router.get('/api/seller/delivery', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const sellerId = userId ? await sellerIdFor(userId) : undefined;
      if (!sellerId) return void response.status(404).json({ error: 'Apply to sell first.' });
      const option = (await pool.query(`SELECT service_area, fee_minor, estimated_min_days, estimated_max_days, is_active FROM delivery_options WHERE seller_id = $1 AND delivery_mode = 'seller_arranged'`, [sellerId])).rows[0];
      response.json({ delivery: option ? { offers: option.is_active, area: option.service_area, feeMinor: Number(option.fee_minor), minDays: option.estimated_min_days, maxDays: option.estimated_max_days } : { offers: false, area: '', feeMinor: 0, minDays: 1, maxDays: 3 } });
    } catch (error) {
      console.error('Delivery settings read failed', error);
      response.status(503).json({ error: 'Delivery settings are temporarily unavailable.' });
    }
  });

  router.put('/api/seller/delivery', authenticate, async (request: AuthenticatedRequest, response) => {
    const offers = request.body?.offers === true;
    const area = cleanText(request.body?.area, 200) ?? '';
    const feeMinor = Number(request.body?.feeMinor);
    const minDays = Number(request.body?.minDays);
    const maxDays = Number(request.body?.maxDays);
    if (offers && (area.length < 3 || !Number.isInteger(feeMinor) || feeMinor < 0 || feeMinor > 10_000_000 || !Number.isInteger(minDays) || !Number.isInteger(maxDays) || minDays < 0 || maxDays < minDays || maxDays > 60)) {
      return void response.status(400).json({ error: 'Say where you deliver, your delivery fee, and how many days it takes.' });
    }
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      const sellerId = await sellerIdFor(userId);
      if (!sellerId) return void response.status(404).json({ error: 'Apply to sell first.' });
      await pool.query(`
        INSERT INTO delivery_options (seller_id, delivery_mode, service_area, fee_minor, currency, estimated_min_days, estimated_max_days, is_active)
        VALUES ($1, 'seller_arranged', $2, $3, $4, $5, $6, $7)
        ON CONFLICT (seller_id) WHERE delivery_mode = 'seller_arranged' DO UPDATE SET
          service_area = EXCLUDED.service_area, fee_minor = EXCLUDED.fee_minor, estimated_min_days = EXCLUDED.estimated_min_days,
          estimated_max_days = EXCLUDED.estimated_max_days, is_active = EXCLUDED.is_active
      `, [sellerId, offers ? area : (area || 'Not offered'), offers ? feeMinor : 0, market.currency, offers ? minDays : 0, offers ? maxDays : 0, offers]);
      response.json({ ok: true });
    } catch (error) {
      console.error('Delivery settings update failed', error);
      response.status(503).json({ error: 'Delivery settings couldn’t be saved. Try again.' });
    }
  });

  /* ---------------- Seller pickup place (where goods are collected from) ---------------- */

  router.get('/api/seller/pickup', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const sellerId = userId ? await sellerIdFor(userId) : undefined;
      if (!sellerId) return void response.status(404).json({ error: 'Apply to sell first.' });
      const row = (await pool.query(`SELECT pickup_address, pickup_phone, pickup_lat, pickup_lng, pickup_landmark FROM sellers WHERE id = $1`, [sellerId])).rows[0];
      response.json({ pickup: { address: row.pickup_address ?? '', phone: row.pickup_phone ?? '', pin: row.pickup_lat === null ? null : { lat: row.pickup_lat, lng: row.pickup_lng }, landmark: row.pickup_landmark ?? '' } });
    } catch (error) {
      console.error('Pickup read failed', error);
      response.status(503).json({ error: 'Pickup details are temporarily unavailable.' });
    }
  });

  router.put('/api/seller/pickup', authenticate, async (request: AuthenticatedRequest, response) => {
    const address = cleanText(request.body?.address, 500);
    const phone = cleanText(request.body?.phone, 30);
    const landmark = cleanText(request.body?.landmark, 200);
    const pin = readPin(request.body?.pin);
    if (pin === 'invalid') return void response.status(400).json({ error: pinProblem });
    if (!address && !pin && !landmark) return void response.status(400).json({ error: 'Type where goods are collected from, or drop a pin on the map.' });
    if (address && address.length < 5) return void response.status(400).json({ error: 'Add a little more detail to the pickup address.' });
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      const sellerId = await sellerIdFor(userId);
      if (!sellerId) return void response.status(404).json({ error: 'Apply to sell first.' });
      await pool.query(`UPDATE sellers SET pickup_address = $2, pickup_phone = $3, pickup_lat = $4, pickup_lng = $5, pickup_landmark = $6 WHERE id = $1`,
        [sellerId, address, phone, pin?.lat ?? null, pin?.lng ?? null, landmark]);
      response.json({ ok: true });
    } catch (error) {
      console.error('Pickup update failed', error);
      response.status(503).json({ error: 'Pickup details couldn’t be saved. Try again.' });
    }
  });

  /* ---------------- Staff: find an order ---------------- */

  router.get('/api/admin/orders', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'fulfilment_operator', 'finance_operator', 'auditor']), async (request, response) => {
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    try {
      const result = await pool.query(`
        SELECT ${listColumns}, bu.email AS buyer_email FROM orders o JOIN sellers s ON s.id = o.seller_id LEFT JOIN users bu ON bu.id = o.buyer_user_id
        WHERE o.reference IS NOT NULL AND ($1 = '' OR replace(o.reference, '-', '') ILIKE replace(replace($1, ' ', ''), '-', '') || '%' OR lower(bu.email) = lower($1) OR s.display_name ILIKE '%' || $1 || '%')
        ORDER BY o.created_at DESC LIMIT 50
      `, [query]);
      response.json({ orders: result.rows.map((row) => ({ ...mapListRow(row), buyerEmail: row.buyer_email })) });
    } catch (error) {
      console.error('Staff order search failed', error);
      response.status(503).json({ error: 'Orders are temporarily unavailable.' });
    }
  });

  return router;
}

class CheckoutError extends Error {}

/** Cancels orders the seller hasn't confirmed within 3 days, and puts the stock back. Runs hourly. */
export async function cancelStaleOrders(pool: Pool) {
  const stale = await pool.query(`
    UPDATE orders SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = 'seller',
      cancel_reason = 'The seller didn’t confirm the order within 3 days.', updated_at = NOW()
    WHERE status = 'pending' AND reference IS NOT NULL AND created_at < NOW() - INTERVAL '3 days'
    RETURNING id, payment_method, payment_status
  `);
  for (const row of stale.rows) {
    if (row.payment_method === 'katondo' && row.payment_status === 'paid') await refundOrder(pool, row.id, 'The seller didn’t confirm the order within 3 days.', null).catch(() => undefined);
    await pool.query(`UPDATE listings l SET quantity = l.quantity + oi.quantity FROM order_items oi WHERE oi.order_id = $1 AND oi.listing_id = l.id`, [row.id]);
    await pool.query(`INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'cancelled', 'system', 'Not confirmed within 3 days')`, [row.id]);
    const order = await pool.query(`
      SELECT o.reference, o.listing_title, o.buyer_user_id, o.buyer_display_name, bu.email, s.display_name, s.user_id AS seller_user_id, su.email AS seller_email, o.id
      FROM orders o JOIN sellers s ON s.id = o.seller_id LEFT JOIN users bu ON bu.id = o.buyer_user_id LEFT JOIN users su ON su.id = s.user_id WHERE o.id = $1
    `, [row.id]);
    const o = order.rows[0];
    if (o) {
      const params = { reference: o.reference, orderId: o.id, title: o.listing_title, sellerName: o.display_name, reason: 'The seller didn’t confirm it within 3 days.', cancelledBy: 'system' };
      void queueEmail(pool, { to: o.email, userId: o.buyer_user_id, template: 'order_cancelled', params: { ...params, name: o.buyer_display_name } });
      void queueEmail(pool, { to: o.seller_email, userId: o.seller_user_id, template: 'order_cancelled', params: { ...params, name: o.display_name } });
    }
  }
  return stale.rowCount ?? 0;
}

export function startOrderJobs(pool: Pool) {
  setInterval(() => { if (checkoutEnabled()) cancelStaleOrders(pool).catch((error) => console.error('Stale order check failed', error)); }, 3_600_000).unref();
}
