import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { recordActivity } from './activity.js';
import { queueEmail } from './email.js';
import { ensurePlatformUser, findPlatformUserId } from './identity.js';
import { listingColumns, mapListingRow } from './listings.js';
import { getMarketConfiguration } from './market.js';
import { notifyUser } from './notifications.js';
import { paymentsEnabled } from './payments.js';

/**
 * Live auctions (AUCTIONS_ENABLED=true).
 *
 * A verified seller puts one published item (stock 1 or more) up for auction with a starting bid,
 * an optional reserve and a length. Bids must beat the current bid by the increment. A bid in the
 * last 2 minutes pushes the end back to 2 minutes from then, so nobody wins by bidding at the last
 * second. When an auction ends with a bid at or over the reserve, the winner gets an order that is
 * already confirmed, and one unit comes off the stock. While an auction is open the item can't be
 * bought from the cart. Bidders are shown to others as "Bidder 1", "Bidder 2" and so on.
 */

export const auctionsEnabled = () => process.env.AUCTIONS_ENABLED === 'true';
const market = getMarketConfiguration();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const snipeWindowMs = 2 * 60_000;
const maxExtensions = 60;
const lengths = [1, 3, 6, 12, 24, 48, 72, 120, 168];
const maxBidMinor = 10_000_000_000; // K100 million
const lastBidAt = new Map<string, number>();
const sellerStaff = ['super_administrator', 'administrator', 'customer_support', 'platform_operator', 'auditor'] as const;

function money(minor: number, currency = market.currency) {
  return new Intl.NumberFormat(market.locale, { style: 'currency', currency }).format(minor / 100);
}
function zambianPhone(value: unknown) {
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\s\-().]/g, '').match(/^(?:\+?260|0)?([79][0-9]{8})$/);
  return match ? `+260${match[1]}` : null;
}
function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}
/** A sensible step between bids for the price level. */
export function defaultIncrement(minor: number) {
  if (minor < 10_000) return 500;        // under K100: K5
  if (minor < 100_000) return 2_000;     // under K1,000: K20
  if (minor < 1_000_000) return 10_000;  // under K10,000: K100
  if (minor < 10_000_000) return 50_000; // under K100,000: K500
  return 200_000;                        // K2,000
}

const auctionSelect = `
  SELECT a.*, s.display_name AS seller_name, s.user_id AS seller_user_id, ${listingColumns}, a.id AS auction_id
  FROM auctions a JOIN listings l ON l.id = a.listing_id JOIN categories c ON c.id = l.category_id JOIN sellers s ON s.id = a.seller_id
`;

function mapAuction(row: Record<string, any>) {
  const minNext = row.current_bid_minor ? Number(row.current_bid_minor) + Number(row.bid_increment_minor) : Number(row.starting_bid_minor);
  return {
    id: row.auction_id as string,
    status: row.status as string,
    currency: String(row.currency).trim(),
    startingBidMinor: Number(row.starting_bid_minor),
    currentBidMinor: row.current_bid_minor === null ? null : Number(row.current_bid_minor),
    bidIncrementMinor: Number(row.bid_increment_minor),
    minNextBidMinor: minNext,
    hasReserve: row.reserve_minor !== null,
    reserveMet: row.reserve_minor === null ? true : row.current_bid_minor !== null && Number(row.current_bid_minor) >= Number(row.reserve_minor),
    bidCount: row.bid_count as number,
    startsAt: row.starts_at, endsAt: row.ends_at, endedAt: row.ended_at,
    extensions: row.extensions as number,
    outcome: row.outcome as string | null,
    sellerId: row.seller_id as string, sellerName: row.seller_name as string,
    liveStreamId: row.live_stream_id as string | null,
    listing: mapListingRow(row),
  };
}

async function finishAuction(pool: Pool, auctionId: string) {
  const client = await pool.connect();
  let result: { kind: 'sold' | 'reserve_not_met' | 'no_bids'; auction: Record<string, any>; winner?: Record<string, any>; orderId?: string; reference?: string; losers: string[] } | null = null;
  try {
    await client.query('BEGIN');
    const auction = (await client.query(`
      SELECT a.*, l.title, l.quantity AS stock, l.status AS listing_status, s.display_name AS seller_name, s.user_id AS seller_user_id, s.verification_status, su.email AS seller_email
      FROM auctions a JOIN listings l ON l.id = a.listing_id JOIN sellers s ON s.id = a.seller_id JOIN users su ON su.id = s.user_id
      WHERE a.id = $1 AND a.status = 'live' AND a.ends_at <= NOW() FOR UPDATE OF a
    `, [auctionId])).rows[0];
    if (!auction) { await client.query('ROLLBACK'); return null; }
    const top = (await client.query(`
      SELECT b.*, u.email AS bidder_email FROM auction_bids b JOIN users u ON u.id = b.bidder_user_id
      WHERE b.auction_id = $1 AND b.status = 'active' AND u.status = 'active' ORDER BY b.amount_minor DESC, b.created_at LIMIT 1
    `, [auctionId])).rows[0];
    const losers = (await client.query(`SELECT DISTINCT bidder_user_id FROM auction_bids WHERE auction_id = $1 AND status = 'active' AND bidder_user_id <> $2`, [auctionId, top?.bidder_user_id ?? '00000000-0000-0000-0000-000000000000'])).rows.map((row) => row.bidder_user_id as string);
    const canSell = top && (auction.reserve_minor === null || Number(top.amount_minor) >= Number(auction.reserve_minor))
      && auction.stock > 0 && auction.verification_status === 'verified' && auction.listing_status === 'published';
    if (!top) {
      await client.query(`UPDATE auctions SET status = 'ended', outcome = 'no_bids', ended_at = NOW() WHERE id = $1`, [auctionId]);
      result = { kind: 'no_bids', auction, losers };
    } else if (!canSell) {
      await client.query(`UPDATE auctions SET status = 'ended', outcome = 'reserve_not_met', ended_at = NOW() WHERE id = $1`, [auctionId]);
      result = { kind: 'reserve_not_met', auction, winner: top, losers: [...losers, top.bidder_user_id] };
    } else {
      const amount = Number(top.amount_minor);
      const order = (await client.query(`
        INSERT INTO orders (buyer_user_id, seller_id, listing_id, listing_title, quantity, total_minor, currency, country_code, status,
          reference, buyer_display_name, items_total_minor, delivery_fee_minor, fulfilment, contact_phone, buyer_note, payment_method, confirmed_at,
          checkout_id, payment_status, payment_due_at)
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $10, katondo_new_order_reference(), $8, $5, 0, 'collection', $9, 'Won at auction', $11,
          CASE WHEN $11 = 'direct' THEN NOW() END, gen_random_uuid(), $12, CASE WHEN $11 = 'katondo' THEN NOW() + INTERVAL '48 hours' END)
        RETURNING id, reference
      `, [top.bidder_user_id, auction.seller_id, auction.listing_id, String(auction.title).slice(0, 200), amount, auction.currency, market.countryCode, top.bidder_name || 'Katondo buyer', top.contact_phone,
        paymentsEnabled() ? 'awaiting_payment' : 'confirmed', paymentsEnabled() ? 'katondo' : 'direct', paymentsEnabled() ? 'unpaid' : 'not_applicable'])).rows[0];
      await client.query(`INSERT INTO order_items (order_id, listing_id, title, unit_price_minor, quantity, line_total_minor) VALUES ($1, $2, $3, $4, 1, $4)`, [order.id, auction.listing_id, auction.title, amount]);
      await client.query(paymentsEnabled()
        ? `INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'awaiting_payment', 'system', 'Won at auction: waiting for payment')`
        : `INSERT INTO order_events (order_id, status, actor, note) VALUES ($1, 'pending', 'system', 'Won at auction'), ($1, 'confirmed', 'system', 'Confirmed by the auction result')`, [order.id]);
      await client.query(`UPDATE listings SET quantity = quantity - 1, updated_at = NOW() WHERE id = $1`, [auction.listing_id]);
      await client.query(`UPDATE auctions SET status = 'ended', outcome = 'sold', ended_at = NOW(), order_id = $2 WHERE id = $1`, [auctionId, order.id]);
      result = { kind: 'sold', auction, winner: top, orderId: order.id, reference: order.reference, losers };
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!result) return null;
  const { auction } = result;
  const amount = result.winner ? money(Number(result.winner.amount_minor), String(auction.currency).trim()) : '';
  const paymentNote = paymentsEnabled() ? 'Pay for it through Katondo within 48 hours. Katondo holds the money until you have the item.' : 'Pay the seller directly when you collect it, after checking it.';
  if (result.kind === 'sold') {
    await queueEmail(pool, { to: result.winner!.bidder_email, userId: result.winner!.bidder_user_id, template: 'auction_won', params: { title: auction.title, amount, reference: result.reference, orderId: result.orderId, sellerName: auction.seller_name, name: result.winner!.bidder_name, paymentNote } });
    await queueEmail(pool, { to: auction.seller_email, userId: auction.seller_user_id, template: 'auction_sold', params: { title: auction.title, amount, reference: result.reference, orderId: result.orderId, buyerName: result.winner!.bidder_name || 'the winning bidder', name: auction.seller_name, paymentNote: paymentsEnabled() ? 'We’ll tell you when the buyer has paid. Hand the item over after that.' : 'The buyer pays you directly when they collect it.' } });
  } else {
    await queueEmail(pool, { to: auction.seller_email, userId: auction.seller_user_id, template: 'auction_no_sale', params: { title: auction.title, amount, reason: result.kind, name: auction.seller_name } });
  }
  for (const userId of result.losers) {
    await notifyUser(pool, { userId, kind: 'auction_ended', title: `Auction ended: “${auction.title}”`, body: result.kind === 'sold' ? `It sold for ${amount}. Your bid didn’t win this time.` : 'It ended without a sale.', url: `/auctions/${auction.id}` });
  }
  return result.kind;
}

/** Starts scheduled auctions and finishes ended ones. Runs every few seconds. */
export async function runAuctionClock(pool: Pool) {
  const started = await pool.query(`
    UPDATE auctions a SET status = 'live' FROM listings l, sellers s
    WHERE a.status = 'scheduled' AND a.starts_at <= NOW() AND l.id = a.listing_id AND s.id = a.seller_id
    RETURNING a.id, a.seller_id, a.starting_bid_minor, a.currency, a.ends_at, l.title, s.display_name
  `);
  for (const auction of started.rows) {
    const followers = await pool.query(`SELECT u.id, u.email FROM followed_shops f JOIN users u ON u.id = f.user_id WHERE f.seller_id = $1 AND u.status = 'active'`, [auction.seller_id]);
    for (const follower of followers.rows) {
      await queueEmail(pool, { to: follower.email, userId: follower.id, template: 'auction_started', preference: 'auction_emails', params: { title: auction.title, sellerName: auction.display_name, amount: money(Number(auction.starting_bid_minor), String(auction.currency).trim()), endsAt: auction.ends_at.toISOString(), auctionId: auction.id } });
    }
  }
  const due = await pool.query(`SELECT id FROM auctions WHERE status = 'live' AND ends_at <= NOW() ORDER BY ends_at LIMIT 50`);
  for (const row of due.rows) await finishAuction(pool, row.id).catch((error) => console.error('Auction finish failed', row.id, (error as Error).message));
  return due.rowCount ?? 0;
}

export function startAuctionJobs(pool: Pool) {
  let running = false;
  setInterval(() => {
    if (running || !auctionsEnabled()) return;
    running = true;
    runAuctionClock(pool).catch((error) => console.error('Auction clock failed', (error as Error).message)).finally(() => { running = false; });
  }, Number(process.env.AUCTION_CLOCK_MS || 5000)).unref();
}

/** Whether a listing is in an open auction (it can't be bought from the cart meanwhile). */
export async function openAuctionFor(database: Pool | PoolClient, listingId: string) {
  const result = await database.query(`SELECT id FROM auctions WHERE listing_id = $1 AND status IN ('scheduled', 'live') LIMIT 1`, [listingId]);
  return result.rows[0]?.id as string | undefined;
}

export function createAuctionsRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const requireAuctions: express.RequestHandler = (_request, response, next) => {
    if (!auctionsEnabled()) return void response.status(503).json({ error: 'Auctions aren’t switched on yet.', code: 'auctions_disabled' });
    next();
  };

  /** The signed-in user's id, if any, without making them sign in: a bad or missing token just means "not signed in". */
  async function optionalUser(request: express.Request) {
    if (!request.headers.authorization) return null;
    return new Promise<string | null>((resolve) => {
      const sink = { status: () => sink, json: () => { resolve(null); return sink; }, setHeader: () => sink, set: () => sink } as unknown as express.Response;
      authenticate(request, sink, () => { findPlatformUserId(pool, (request as AuthenticatedRequest).user!).then((id) => resolve(id ?? null)).catch(() => resolve(null)); });
    });
  }

  async function bidderLabels(auctionId: string) {
    const rows = await pool.query(`SELECT bidder_user_id, MIN(created_at) AS first FROM auction_bids WHERE auction_id = $1 GROUP BY bidder_user_id ORDER BY first`, [auctionId]);
    return new Map(rows.rows.map((row, index) => [row.bidder_user_id as string, index + 1]));
  }

  router.get('/api/auctions', requireAuctions, async (request, response) => {
    const view = request.query.view === 'upcoming' ? 'upcoming' : request.query.view === 'ended' ? 'ended' : 'live';
    try {
      const where = view === 'live' ? `a.status = 'live'` : view === 'upcoming' ? `a.status = 'scheduled'` : `a.status = 'ended' AND a.ended_at > NOW() - INTERVAL '7 days'`;
      const order = view === 'live' ? 'a.ends_at' : view === 'upcoming' ? 'a.starts_at' : 'a.ended_at DESC';
      const rows = await pool.query(`${auctionSelect} WHERE ${where} AND l.status = 'published' AND s.verification_status = 'verified' ORDER BY ${order} LIMIT 100`);
      response.json({ view, serverTime: new Date().toISOString(), auctions: rows.rows.map(mapAuction) });
    } catch (error) {
      console.error('Auction list failed', error);
      response.status(503).json({ error: 'Auctions are temporarily unavailable.' });
    }
  });

  router.get('/api/listings/:listingId/auction', requireAuctions, async (request, response) => {
    const listingId = String(request.params.listingId);
    if (!uuidPattern.test(listingId)) return void response.json({ auction: null });
    const row = (await pool.query(`${auctionSelect} WHERE a.listing_id = $1 AND (a.status IN ('scheduled', 'live') OR a.ended_at > NOW() - INTERVAL '2 days') ORDER BY a.created_at DESC LIMIT 1`, [listingId]).catch(() => null))?.rows[0];
    response.json({ auction: row ? mapAuction(row) : null });
  });

  router.get('/api/auctions/:auctionId', requireAuctions, async (request, response) => {
    const auctionId = String(request.params.auctionId);
    if (!uuidPattern.test(auctionId)) return void response.status(404).json({ error: 'Auction not found.' });
    try {
      const viewer = await optionalUser(request);
      const row = (await pool.query(`${auctionSelect} WHERE a.id = $1`, [auctionId])).rows[0];
      if (!row) return void response.status(404).json({ error: 'Auction not found.' });
      const labels = await bidderLabels(auctionId);
      const bids = await pool.query(`SELECT id, bidder_user_id, amount_minor, created_at FROM auction_bids WHERE auction_id = $1 AND status = 'active' ORDER BY amount_minor DESC, created_at LIMIT 25`, [auctionId]);
      const auction = mapAuction(row);
      const leading = bids.rows[0]?.bidder_user_id;
      const mine = viewer ? bids.rows.filter((bid) => bid.bidder_user_id === viewer) : [];
      const hasPhone = viewer ? (await pool.query(`SELECT 1 FROM auction_bids WHERE bidder_user_id = $1 AND contact_phone IS NOT NULL LIMIT 1`, [viewer])).rowCount! > 0 : false;
      const isSeller = Boolean(viewer && viewer === row.seller_user_id);
      response.json({
        serverTime: new Date().toISOString(),
        paysThroughKatondo: paymentsEnabled(),
        auction: { ...auction, cancelReason: row.status === 'cancelled' ? row.cancel_reason : null },
        bids: bids.rows.map((bid) => ({ id: bid.id, label: viewer && bid.bidder_user_id === viewer ? 'You' : `Bidder ${labels.get(bid.bidder_user_id) ?? '?'}`, mine: Boolean(viewer && bid.bidder_user_id === viewer), amountMinor: Number(bid.amount_minor), at: bid.created_at })),
        viewer: viewer ? {
          isSeller, leading: leading === viewer, myTopBidMinor: mine[0] ? Number(mine[0].amount_minor) : null, needsPhone: !hasPhone,
          won: row.outcome === 'sold' && leading === viewer, orderId: row.outcome === 'sold' && (leading === viewer || isSeller) ? row.order_id : null,
        } : null,
      });
    } catch (error) {
      console.error('Auction read failed', error);
      if (!response.headersSent) response.status(503).json({ error: 'This auction is temporarily unavailable.' });
    }
  });

  router.post('/api/auctions/:auctionId/bids', authenticate, requireAuctions, async (request: AuthenticatedRequest, response) => {
    const auctionId = String(request.params.auctionId);
    const amount = Math.round(Number(request.body?.amountMinor));
    if (!uuidPattern.test(auctionId)) return void response.status(404).json({ error: 'Auction not found.' });
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > maxBidMinor) return void response.status(400).json({ error: 'Enter a bid in kwacha.' });
    const userId = await ensurePlatformUser(pool, request.user!).catch(() => null);
    if (!userId) return void response.status(403).json({ error: 'Your account isn’t ready yet. Try again in a moment.' });
    const now = Date.now();
    if (now - (lastBidAt.get(userId) ?? 0) < 1000) return void response.status(429).json({ error: 'Slow down a little, then bid again.' });
    const phoneGiven = request.body?.contactPhone !== undefined && request.body?.contactPhone !== '';
    const phone = phoneGiven ? zambianPhone(request.body.contactPhone) : null;
    if (phoneGiven && !phone) return void response.status(400).json({ error: 'Enter a Zambian mobile number, like 097 123 4567.' });

    const client = await pool.connect();
    let previousLeader: { bidder_user_id: string; email: string | null } | undefined;
    let auction: Record<string, any> | undefined;
    try {
      await client.query('BEGIN');
      auction = (await client.query(`
        SELECT a.*, l.title, s.user_id AS seller_user_id FROM auctions a JOIN listings l ON l.id = a.listing_id JOIN sellers s ON s.id = a.seller_id
        WHERE a.id = $1 FOR UPDATE OF a
      `, [auctionId])).rows[0];
      const fail = async (status: number, error: string, extra: Record<string, unknown> = {}) => { await client.query('ROLLBACK'); response.status(status).json({ error, ...extra }); };
      if (!auction) return void await fail(404, 'Auction not found.');
      if (auction.status === 'scheduled') return void await fail(409, 'Bidding hasn’t started yet.');
      if (auction.status !== 'live' || new Date(auction.ends_at).getTime() <= now) return void await fail(409, 'This auction has ended.');
      if (auction.seller_user_id === userId) return void await fail(403, 'You can’t bid in your own auction.');
      const minNext = auction.current_bid_minor ? Number(auction.current_bid_minor) + Number(auction.bid_increment_minor) : Number(auction.starting_bid_minor);
      if (amount < minNext) return void await fail(409, `Bid at least ${money(minNext, String(auction.currency).trim())}.`, { minNextBidMinor: minNext });
      const storedPhone = phone ?? (await client.query(`SELECT contact_phone FROM auction_bids WHERE bidder_user_id = $1 AND contact_phone IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [userId])).rows[0]?.contact_phone;
      if (!storedPhone) return void await fail(400, 'Add your phone number so the seller can reach you if you win.', { code: 'phone_required' });
      previousLeader = (await client.query(`SELECT b.bidder_user_id, u.email FROM auction_bids b JOIN users u ON u.id = b.bidder_user_id WHERE b.id = $1`, [auction.leading_bid_id ?? '00000000-0000-0000-0000-000000000000'])).rows[0];
      const bid = (await client.query(`
        INSERT INTO auction_bids (auction_id, bidder_user_id, amount_minor, contact_phone, bidder_name) VALUES ($1, $2, $3, $4, $5) RETURNING id
      `, [auctionId, userId, amount, storedPhone, cleanText(request.user!.displayName, 80)])).rows[0];
      const extend = new Date(auction.ends_at).getTime() - now < snipeWindowMs && auction.extensions < maxExtensions;
      const updated = (await client.query(`
        UPDATE auctions SET current_bid_minor = $2, leading_bid_id = $3, bid_count = bid_count + 1,
          ends_at = CASE WHEN $4 THEN NOW() + INTERVAL '2 minutes' ELSE ends_at END,
          extensions = extensions + CASE WHEN $4 THEN 1 ELSE 0 END
        WHERE id = $1 RETURNING ends_at, current_bid_minor, bid_increment_minor, bid_count
      `, [auctionId, amount, bid.id, extend])).rows[0];
      await client.query('COMMIT');
      lastBidAt.set(userId, now);
      if (lastBidAt.size > 50_000) lastBidAt.clear();
      response.status(201).json({ ok: true, currentBidMinor: Number(updated.current_bid_minor), endsAt: updated.ends_at, extended: extend, minNextBidMinor: Number(updated.current_bid_minor) + Number(updated.bid_increment_minor), bidCount: updated.bid_count });
      auction.ends_at = updated.ends_at;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Bid failed', error);
      if (!response.headersSent) response.status(503).json({ error: 'Your bid didn’t go through. Try again.' });
      return;
    } finally {
      client.release();
    }
    if (previousLeader && previousLeader.bidder_user_id !== userId && auction) {
      await queueEmail(pool, {
        to: previousLeader.email, userId: previousLeader.bidder_user_id, template: 'auction_outbid', preference: 'auction_emails',
        params: { title: auction.title, amount: money(amount, String(auction.currency).trim()), endsAt: new Date(auction.ends_at).toISOString(), auctionId },
        dedupe: { key: `outbid:${auctionId}:${previousLeader.bidder_user_id}`, minutes: 3 },
      });
    }
    void recordActivity(pool, request, 'buyer', 'auction.bid_placed', { subjectType: 'auction', subjectId: auctionId });
  });

  /* ---------- Sellers ---------- */

  async function sellerFor(userId: string) {
    return (await pool.query(`SELECT id, display_name, verification_status FROM sellers WHERE user_id = $1`, [userId])).rows[0] as { id: string; display_name: string; verification_status: string } | undefined;
  }

  router.get('/api/seller/auctions', authenticate, requireAuctions, async (request: AuthenticatedRequest, response) => {
    const userId = await findPlatformUserId(pool, request.user!).catch(() => null);
    const seller = userId ? await sellerFor(userId) : undefined;
    if (!seller) return void response.json({ auctions: [] });
    const rows = await pool.query(`${auctionSelect} WHERE a.seller_id = $1 ORDER BY a.created_at DESC LIMIT 100`, [seller.id]);
    response.json({ auctions: rows.rows.map((row) => ({ ...mapAuction(row), reserveMinor: row.reserve_minor === null ? null : Number(row.reserve_minor), orderId: row.order_id, cancelReason: row.cancel_reason })) });
  });

  router.post('/api/seller/auctions', authenticate, requireAuctions, async (request: AuthenticatedRequest, response) => {
    const listingId = String(request.body?.listingId ?? '');
    const starting = Math.round(Number(request.body?.startingBidMinor));
    const reserve = request.body?.reserveMinor === null || request.body?.reserveMinor === undefined || request.body?.reserveMinor === '' ? null : Math.round(Number(request.body.reserveMinor));
    const hours = Number(request.body?.durationHours);
    const startsAt = request.body?.startsAt ? new Date(String(request.body.startsAt)) : new Date();
    if (!uuidPattern.test(listingId)) return void response.status(400).json({ error: 'Choose an item to auction.' });
    if (!Number.isSafeInteger(starting) || starting < 100 || starting > maxBidMinor) return void response.status(400).json({ error: 'Set a starting bid of at least K1.' });
    if (reserve !== null && (!Number.isSafeInteger(reserve) || reserve < starting || reserve > maxBidMinor)) return void response.status(400).json({ error: 'The reserve must be at least the starting bid.' });
    if (!lengths.includes(hours)) return void response.status(400).json({ error: 'Choose how long the auction runs.' });
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() - 60_000 || startsAt.getTime() > Date.now() + 30 * 86_400_000) return void response.status(400).json({ error: 'Choose a start within the next 30 days.' });
    const increment = request.body?.bidIncrementMinor ? Math.round(Number(request.body.bidIncrementMinor)) : defaultIncrement(starting);
    if (!Number.isSafeInteger(increment) || increment < 100 || increment > starting) return void response.status(400).json({ error: 'The bid step must be between K1 and the starting bid.' });
    try {
      const userId = await findPlatformUserId(pool, request.user!);
      const seller = userId ? await sellerFor(userId) : undefined;
      if (!seller) return void response.status(403).json({ error: 'Apply to sell first.' });
      if (seller.verification_status !== 'verified') return void response.status(403).json({ error: 'You can run auctions once your seller account is approved.' });
      const listing = (await pool.query(`SELECT id, title, status, quantity, currency FROM listings WHERE id = $1 AND seller_id = $2`, [listingId, seller.id])).rows[0];
      if (!listing) return void response.status(404).json({ error: 'Item not found in your listings.' });
      if (listing.status !== 'published' || listing.quantity < 1) return void response.status(409).json({ error: 'Only items that are showing and in stock can be auctioned.' });
      if (await openAuctionFor(pool, listingId)) return void response.status(409).json({ error: 'This item already has an auction running or scheduled.' });
      const now = Date.now();
      const begin = startsAt.getTime() <= now + 60_000 ? new Date(now) : startsAt;
      const end = new Date(begin.getTime() + hours * 3_600_000);
      const created = (await pool.query(`
        INSERT INTO auctions (listing_id, seller_id, status, currency, starting_bid_minor, reserve_minor, bid_increment_minor, starts_at, ends_at, original_ends_at)
        VALUES ($1, $2, 'scheduled', $3, $4, $5, $6, $7, $8, $8) RETURNING id
      `, [listingId, seller.id, listing.currency, starting, reserve, increment, begin, end])).rows[0];
      await pool.query(`DELETE FROM cart_items WHERE listing_id = $1`, [listingId]);
      void recordActivity(pool, request, 'seller', 'auction.created', { subjectType: 'auction', subjectId: created.id, metadata: { listingId } });
      if (begin.getTime() <= now) await runAuctionClock(pool).catch(() => undefined);
      response.status(201).json({ id: created.id });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return void response.status(409).json({ error: 'This item already has an auction running or scheduled.' });
      console.error('Auction create failed', error);
      response.status(503).json({ error: 'The auction couldn’t be set up. Try again.' });
    }
  });

  async function cancel(auctionId: string, by: 'seller' | 'staff', reason: string | null) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const auction = (await client.query(`SELECT a.*, l.title FROM auctions a JOIN listings l ON l.id = a.listing_id WHERE a.id = $1 FOR UPDATE OF a`, [auctionId])).rows[0];
      if (!auction || !['scheduled', 'live'].includes(auction.status)) { await client.query('ROLLBACK'); return { error: 'Only auctions that haven’t ended can be cancelled.' }; }
      if (by === 'seller' && auction.bid_count > 0) { await client.query('ROLLBACK'); return { error: 'Once someone has bid, only Katondo can cancel the auction. Ask through Help if something is wrong.' }; }
      await client.query(`UPDATE auctions SET status = 'cancelled', cancelled_by = $2, cancel_reason = $3, ended_at = NOW() WHERE id = $1`, [auctionId, by, reason]);
      const bidders = (await client.query(`SELECT DISTINCT b.bidder_user_id, u.email FROM auction_bids b JOIN users u ON u.id = b.bidder_user_id WHERE b.auction_id = $1 AND b.status = 'active'`, [auctionId])).rows;
      await client.query('COMMIT');
      for (const bidder of bidders) await queueEmail(pool, { to: bidder.email, userId: bidder.bidder_user_id, template: 'auction_cancelled', params: { title: auction.title, reason } });
      return { ok: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  router.post('/api/seller/auctions/:auctionId/cancel', authenticate, requireAuctions, async (request: AuthenticatedRequest, response) => {
    const auctionId = String(request.params.auctionId);
    if (!uuidPattern.test(auctionId)) return void response.status(404).json({ error: 'Auction not found.' });
    const userId = await findPlatformUserId(pool, request.user!).catch(() => null);
    const seller = userId ? await sellerFor(userId) : undefined;
    const owns = seller ? (await pool.query(`SELECT 1 FROM auctions WHERE id = $1 AND seller_id = $2`, [auctionId, seller.id])).rowCount : 0;
    if (!owns) return void response.status(404).json({ error: 'Auction not found.' });
    try {
      const result = await cancel(auctionId, 'seller', 'The seller cancelled it.');
      if ('error' in result) return void response.status(409).json(result);
      void recordActivity(pool, request, 'seller', 'auction.cancelled_by_seller', { subjectType: 'auction', subjectId: auctionId });
      response.json(result);
    } catch (error) {
      console.error('Auction cancel failed', error);
      response.status(503).json({ error: 'The auction couldn’t be cancelled. Try again.' });
    }
  });

  /* ---------- Staff ---------- */

  router.get('/api/admin/auctions', authenticate, requireAnyRole([...sellerStaff]), async (request, response) => {
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    try {
      const rows = await pool.query(`${auctionSelect} WHERE ($1 = '' OR l.title ILIKE '%' || $1 || '%' OR s.display_name ILIKE '%' || $1 || '%') ORDER BY (a.status = 'live') DESC, a.created_at DESC LIMIT 50`, [query]);
      const ids = rows.rows.map((row) => row.auction_id);
      const bids = ids.length ? (await pool.query(`
        SELECT b.id, b.auction_id, b.amount_minor, b.status, b.created_at, b.bidder_name, u.email FROM auction_bids b JOIN users u ON u.id = b.bidder_user_id
        WHERE b.auction_id = ANY($1::uuid[]) ORDER BY b.amount_minor DESC
      `, [ids])).rows : [];
      response.json({ auctions: rows.rows.map((row) => ({
        ...mapAuction(row), reserveMinor: row.reserve_minor === null ? null : Number(row.reserve_minor), orderId: row.order_id, cancelReason: row.cancel_reason,
        bids: bids.filter((bid) => bid.auction_id === row.auction_id).slice(0, 10).map((bid) => ({ id: bid.id, amountMinor: Number(bid.amount_minor), status: bid.status, at: bid.created_at, bidder: bid.bidder_name || 'Bidder', email: bid.email })),
      })) });
    } catch (error) {
      console.error('Staff auction list failed', error);
      response.status(503).json({ error: 'Auctions are temporarily unavailable.' });
    }
  });

  router.post('/api/admin/auctions/:auctionId/cancel', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator']), async (request: AuthenticatedRequest, response) => {
    const auctionId = String(request.params.auctionId);
    const reason = cleanText(request.body?.reason, 500);
    if (!uuidPattern.test(auctionId)) return void response.status(404).json({ error: 'Auction not found.' });
    if (!reason || reason.length < 5) return void response.status(400).json({ error: 'Say why, in a few words. Bidders see this.' });
    try {
      const result = await cancel(auctionId, 'staff', reason);
      if ('error' in result) return void response.status(409).json(result);
      void recordActivity(pool, request, 'staff', 'auction.cancelled_by_staff', { subjectType: 'auction', subjectId: auctionId, metadata: { reason } });
      response.json(result);
    } catch (error) {
      console.error('Staff auction cancel failed', error);
      response.status(503).json({ error: 'The auction couldn’t be cancelled. Try again.' });
    }
  });

  router.post('/api/admin/auctions/bids/:bidId/remove', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator']), async (request: AuthenticatedRequest, response) => {
    const bidId = String(request.params.bidId);
    const reason = cleanText(request.body?.reason, 500);
    if (!uuidPattern.test(bidId)) return void response.status(404).json({ error: 'Bid not found.' });
    if (!reason || reason.length < 5) return void response.status(400).json({ error: 'Say why, in a few words.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const bid = (await client.query(`SELECT b.*, a.status AS auction_status FROM auction_bids b JOIN auctions a ON a.id = b.auction_id WHERE b.id = $1 FOR UPDATE OF a`, [bidId])).rows[0];
      if (!bid || bid.status !== 'active' || bid.auction_status !== 'live') { await client.query('ROLLBACK'); return void response.status(409).json({ error: 'Only active bids in a live auction can be removed.' }); }
      await client.query(`UPDATE auction_bids SET status = 'removed', removed_reason = $2 WHERE id = $1`, [bidId, reason]);
      const top = (await client.query(`SELECT id, amount_minor FROM auction_bids WHERE auction_id = $1 AND status = 'active' ORDER BY amount_minor DESC, created_at LIMIT 1`, [bid.auction_id])).rows[0];
      await client.query(`UPDATE auctions SET current_bid_minor = $2, leading_bid_id = $3, bid_count = (SELECT count(*) FROM auction_bids WHERE auction_id = $1 AND status = 'active') WHERE id = $1`, [bid.auction_id, top?.amount_minor ?? null, top?.id ?? null]);
      await client.query('COMMIT');
      void recordActivity(pool, request, 'staff', 'auction.bid_removed', { subjectType: 'auction_bid', subjectId: bidId, metadata: { auctionId: bid.auction_id, reason } });
      response.json({ ok: true });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Bid removal failed', error);
      response.status(503).json({ error: 'The bid couldn’t be removed. Try again.' });
    } finally {
      client.release();
    }
  });

  return router;
}
