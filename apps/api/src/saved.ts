import express, { type Router } from 'express';
import type { Pool } from 'pg';
import type { AuthenticatedRequest } from './access.js';
import { queueEmail } from './email.js';
import { ensurePlatformUser, findPlatformUserId } from './identity.js';
import { getMarketConfiguration } from './market.js';
import { listingColumns, mapListingRow } from './listings.js';

/**
 * Saved items (favourites and "save for later" from the cart) and followed shops.
 * People who saved an item get an email when its price drops or it's back in stock
 * (saved_item_emails preference, on by default).
 */

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const market = getMarketConfiguration();
const money = (minor: number) => new Intl.NumberFormat(market.locale, { style: 'currency', currency: market.currency }).format(minor / 100);

export function createSavedRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();

  router.get('/api/saved/ids', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      if (!userId) return void response.json({ listingIds: [], sellerIds: [] });
      const [listings, shops] = await Promise.all([
        pool.query(`SELECT listing_id FROM saved_listings WHERE user_id = $1`, [userId]),
        pool.query(`SELECT seller_id FROM followed_shops WHERE user_id = $1`, [userId]),
      ]);
      response.json({ listingIds: listings.rows.map((row) => row.listing_id), sellerIds: shops.rows.map((row) => row.seller_id) });
    } catch {
      response.json({ listingIds: [], sellerIds: [] });
    }
  });

  router.get('/api/saved', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      if (!userId) return void response.json({ listings: [], shops: [] });
      const [listings, shops] = await Promise.all([
        pool.query(`
          SELECT ${listingColumns}, l.status, sl.saved_at, sl.price_when_saved_minor
          FROM saved_listings sl JOIN listings l ON l.id = sl.listing_id JOIN categories c ON c.id = l.category_id
          WHERE sl.user_id = $1 AND l.status <> 'removed' ORDER BY sl.saved_at DESC LIMIT 300
        `, [userId]),
        pool.query(`
          SELECT s.id, s.display_name, s.storefront_tagline, f.followed_at,
            (SELECT COUNT(*)::int FROM listings l WHERE l.seller_id = s.id AND l.status = 'published' AND l.quantity > 0) AS listing_count
          FROM followed_shops f JOIN sellers s ON s.id = f.seller_id JOIN users u ON u.id = s.user_id
          WHERE f.user_id = $1 AND s.verification_status = 'verified' AND u.status = 'active'
          ORDER BY f.followed_at DESC LIMIT 300
        `, [userId]),
      ]);
      response.json({
        listings: listings.rows.map((row) => ({
          listing: mapListingRow(row),
          available: row.status === 'published' && row.quantity > 0,
          savedAt: row.saved_at.toISOString(),
          priceWhenSavedMinor: Number(row.price_when_saved_minor),
        })),
        shops: shops.rows.map((row) => ({ sellerId: row.id, name: row.display_name, tagline: row.storefront_tagline, listingCount: row.listing_count, followedAt: row.followed_at.toISOString() })),
      });
    } catch (error) {
      console.error('Saved items read failed', error);
      response.status(503).json({ error: 'Your saved items are temporarily unavailable.' });
    }
  });

  async function saveListing(userId: string, listingId: string) {
    const listing = await pool.query(`SELECT price_minor FROM listings WHERE id = $1 AND status <> 'removed'`, [listingId]);
    if (!listing.rows[0]) return false;
    const count = await pool.query(`SELECT COUNT(*)::int AS count FROM saved_listings WHERE user_id = $1`, [userId]);
    if (count.rows[0].count >= 300) throw Object.assign(new Error('You’ve saved 300 items. Remove some to save more.'), { status: 400 });
    await pool.query(`
      INSERT INTO saved_listings (user_id, listing_id, price_when_saved_minor) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
    `, [userId, listingId, listing.rows[0].price_minor]);
    return true;
  }

  router.put('/api/saved/listings/:listingId', authenticate, async (request: AuthenticatedRequest, response) => {
    const listingId = String(request.params.listingId);
    if (!uuidPattern.test(listingId)) return void response.status(404).json({ error: 'Not found.' });
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      if (!(await saveListing(userId, listingId))) return void response.status(404).json({ error: 'That item isn’t available.' });
      response.json({ saved: true });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status) return void response.status(status).json({ error: (error as Error).message });
      console.error('Save failed', error);
      response.status(503).json({ error: 'That didn’t save. Try again.' });
    }
  });

  router.delete('/api/saved/listings/:listingId', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      if (userId) await pool.query(`DELETE FROM saved_listings WHERE user_id = $1 AND listing_id::text = $2`, [userId, String(request.params.listingId)]);
      response.json({ saved: false });
    } catch {
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  // Cart → saved: keeps the item but takes it out of the cart.
  router.post('/api/cart/items/:listingId/save-for-later', authenticate, async (request: AuthenticatedRequest, response) => {
    const listingId = String(request.params.listingId);
    if (!uuidPattern.test(listingId)) return void response.status(404).json({ error: 'Not found.' });
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      await saveListing(userId, listingId);
      await pool.query(`DELETE FROM cart_items WHERE user_id = $1 AND listing_id = $2`, [userId, listingId]);
      response.json({ saved: true });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status) return void response.status(status).json({ error: (error as Error).message });
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  router.put('/api/saved/shops/:sellerId', authenticate, async (request: AuthenticatedRequest, response) => {
    const sellerId = String(request.params.sellerId);
    if (!uuidPattern.test(sellerId)) return void response.status(404).json({ error: 'Not found.' });
    try {
      const userId = await ensurePlatformUser(pool, request.user!);
      const seller = await pool.query(`SELECT user_id FROM sellers WHERE id = $1 AND verification_status = 'verified'`, [sellerId]);
      if (!seller.rows[0]) return void response.status(404).json({ error: 'Shop not found.' });
      if (seller.rows[0].user_id === userId) return void response.status(400).json({ error: 'That’s your own shop.' });
      await pool.query(`INSERT INTO followed_shops (user_id, seller_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, sellerId]);
      response.json({ following: true });
    } catch (error) {
      console.error('Follow failed', error);
      response.status(503).json({ error: 'That didn’t save. Try again.' });
    }
  });

  router.delete('/api/saved/shops/:sellerId', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      if (userId) await pool.query(`DELETE FROM followed_shops WHERE user_id = $1 AND seller_id::text = $2`, [userId, String(request.params.sellerId)]);
      response.json({ following: false });
    } catch {
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  return router;
}

/**
 * After a seller changes a listing: email people who saved it if it got cheaper than when they saved it
 * (or than the last alert), or if it's back in stock. Never throws.
 */
export async function alertSavers(pool: Pool, listingId: string, before: { price: number; quantity: number; status: string }, after: { price: number; quantity: number; status: string; title: string }) {
  try {
    if (after.status !== 'published' || after.quantity < 1) return;
    const cheaper = after.price < before.price;
    const backInStock = before.quantity < 1 && after.quantity > 0;
    if (!cheaper && !backInStock) return;
    const savers = await pool.query(`
      SELECT sl.user_id, sl.price_when_saved_minor, sl.last_price_alert_minor, u.email
      FROM saved_listings sl JOIN users u ON u.id = sl.user_id
      WHERE sl.listing_id = $1 AND u.status = 'active' LIMIT 2000
    `, [listingId]);
    for (const saver of savers.rows) {
      const reference = Math.min(Number(saver.price_when_saved_minor), saver.last_price_alert_minor === null ? Infinity : Number(saver.last_price_alert_minor));
      const priceDrop = cheaper && after.price < reference;
      if (!priceDrop && !backInStock) continue;
      await queueEmail(pool, {
        to: saver.email, userId: saver.user_id, preference: 'saved_item_emails',
        template: priceDrop ? 'saved_price_drop' : 'saved_back_in_stock',
        params: { title: after.title, listingId, price: money(after.price), was: money(reference === Infinity ? before.price : reference) },
        dedupe: { key: `saved:${listingId}:${saver.user_id}:${priceDrop ? 'price' : 'stock'}`, minutes: 720 },
      });
      if (priceDrop) await pool.query(`UPDATE saved_listings SET last_price_alert_minor = $3 WHERE user_id = $1 AND listing_id = $2`, [saver.user_id, listingId, after.price]);
    }
  } catch (error) {
    console.error('Saved-item alerts failed', (error as Error).message);
  }
}
