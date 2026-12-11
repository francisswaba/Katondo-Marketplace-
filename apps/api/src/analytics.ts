import express, { type Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { AuthenticatedRequest } from './access.js';
import { findPlatformUserId } from './identity.js';
import { getMarketConfiguration } from './market.js';

/**
 * Behavioural event capture, and the Zambian place list used for delivery geography.
 *
 * Two rules govern everything here:
 *
 * 1. Nothing is recorded unless the matching flag in `activity_collection_settings`
 *    is on. Those flags are off by default and only a top administrator can change
 *    them in /admin. This module never changes them.
 * 2. Rows live 30 days, which is what the privacy notice already tells people about
 *    optional activity. The daily rollup reads them and keeps aggregates that hold
 *    no personal data; those can be kept for good because nobody is in them.
 *
 * Search is the reason this exists. A search that is not logged is gone, and
 * zero-result searches are the clearest signal of what Katondo should be stocking.
 */

const market = getMarketConfiguration();

export type EventTier = 'essential' | 'functional' | 'analytics';

type TrackInput = {
  name: string;
  tier: EventTier;
  surface: 'web' | 'app' | 'api';
  userId?: string | null;
  actorKey?: string | null;
  sessionKey?: string | null;
  listingId?: string | null;
  sellerId?: string | null;
  orderId?: string | null;
  categoryId?: string | null;
  appVersion?: string | null;
  properties?: Record<string, unknown>;
};

/** Which collection flag governs an event, by the area its name starts with. */
function settingFor(eventName: string): 'collect_buyer_activity' | 'collect_seller_activity' {
  return eventName.startsWith('seller.') ? 'collect_seller_activity' : 'collect_buyer_activity';
}

/**
 * The settings row is read on every event, which at search volume would be a query
 * per keystroke-ish request. Cached for 30 seconds: short enough that switching
 * collection off in /admin takes effect while the administrator is still looking at
 * the screen, long enough that the database is not asked the same question all day.
 */
let settingsCache: { at: number; row: Record<string, unknown> | null } = { at: 0, row: null };

async function collectionSettings(pool: Pool) {
  if (Date.now() - settingsCache.at < 30_000) return settingsCache.row;
  const result = await pool.query('SELECT * FROM activity_collection_settings WHERE singleton = TRUE');
  settingsCache = { at: Date.now(), row: result.rows[0] ?? null };
  return settingsCache.row;
}

/** Only for tests and for the /admin settings handler, so a change is visible at once. */
export function clearAnalyticsSettingsCache() {
  settingsCache = { at: 0, row: null };
}

/**
 * Each person's own switch, from `user_preferences.activity_measurement`.
 *
 * On to begin with, and it stays on until they turn it off in their account
 * settings. Somebody who is not signed in has no account to hold a choice, so
 * nothing here stops their browsing being counted — the marketplace-wide setting is
 * the only gate then, and the privacy notice says so plainly rather than implying a
 * choice that cannot exist before sign-in.
 *
 * Cached for a minute so a search does not cost an extra query per keystroke. The
 * account settings handler clears the person's entry on save, so turning it off
 * takes effect at once rather than up to a minute later.
 */
const measurementCache = new Map<string, { at: number; allowed: boolean }>();

export async function personAllowsMeasurement(pool: Pool, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return true;
  const cached = measurementCache.get(userId);
  if (cached && Date.now() - cached.at < 60_000) return cached.allowed;
  try {
    const result = await pool.query('SELECT activity_measurement FROM user_preferences WHERE user_id = $1', [userId]);
    const allowed = result.rows[0]?.activity_measurement !== false;
    // A plain cap rather than a real LRU: this only exists to stop the map growing
    // without bound, and losing the whole cache costs one query per active person.
    if (measurementCache.size > 5000) measurementCache.clear();
    measurementCache.set(userId, { at: Date.now(), allowed });
    return allowed;
  } catch (error) {
    console.error('Activity measurement choice lookup failed', error);
    // If the choice cannot be read, record nothing. Better to lose a measurement
    // than to record someone who may have asked us not to.
    return false;
  }
}

/**
 * Both switches at once (the marketplace one in /admin and the person's own), for
 * stores other than analytics.events that follow the same rules, such as experiments.
 */
export async function measurementAllowed(pool: Pool, side: 'buyer' | 'seller', userId: string | null | undefined): Promise<boolean> {
  try {
    const settings = await collectionSettings(pool);
    if (!settings?.[side === 'seller' ? 'collect_seller_activity' : 'collect_buyer_activity']) return false;
  } catch (error) {
    console.error('Activity collection settings lookup failed', error);
    return false;
  }
  return personAllowsMeasurement(pool, userId);
}

/** Called when someone changes the setting, so it takes effect immediately. */
export function forgetMeasurementChoice(userId: string) {
  measurementCache.delete(userId);
}

function limitProperties(properties: Record<string, unknown> = {}) {
  const serialised = JSON.stringify(properties);
  if (serialised.length > 4096) return { truncated: true };
  return properties;
}

/**
 * Record one event. Never throws: analytics must not be able to fail a request that
 * a buyer or seller is waiting on.
 */
export async function track(pool: Pool, input: TrackInput): Promise<void> {
  try {
    const settings = await collectionSettings(pool);
    if (!settings?.[settingFor(input.name)]) return;
    if (!(await personAllowsMeasurement(pool, input.userId))) return;

    await pool.query(`
      INSERT INTO analytics.events (
        event_name, tier, surface, actor_key, session_key, user_id,
        listing_id, seller_id, order_id, category_id, country_code, app_version, properties
      ) VALUES ($1, $2, $3, $4, $5, $6::uuid, $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11, $12, $13)
    `, [
      input.name,
      input.tier,
      input.surface,
      input.actorKey ?? null,
      input.sessionKey ?? null,
      input.userId ?? null,
      input.listingId ?? null,
      input.sellerId ?? null,
      input.orderId ?? null,
      input.categoryId ?? null,
      market.countryCode,
      input.appVersion?.slice(0, 40) ?? null,
      limitProperties(input.properties),
    ]);
  } catch (error) {
    console.error('Analytics event failed', error);
  }
}

/**
 * Searches are only comparable once they are normalised: "Chitenge", "chitenge ",
 * "chitenges" and "  CHITENGE" are one demand signal, not four.
 *
 * Deliberately conservative. It lower-cases, collapses whitespace, strips
 * punctuation and removes a trailing plural "s" on words of four letters or more.
 * Synonyms and local spellings belong in a table that whoever runs the catalogue
 * maintains, not in code, because which words mean the same thing is a
 * merchandising decision rather than a technical one.
 */
export function normaliseSearchTerm(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word) => (word.length >= 5 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
    .join(' ')
    .slice(0, 120);
}

/**
 * A rotating pseudonym for someone who is not signed in. Derived from the day, a
 * server secret and the client's own session key, so it cannot be turned back into a
 * person, does not follow anyone across days, and still lets one visit be read as
 * one visit.
 */
export function actorKeyFor(sessionKey: string | null | undefined): string | null {
  if (!sessionKey) return null;
  const secret = process.env.ACTIVITY_IP_HASH_SECRET ?? 'katondo-analytics';
  const day = new Date().toISOString().slice(0, 10);
  return createHash('sha256').update(`${day}:${secret}:${sessionKey}`).digest('hex').slice(0, 32);
}

/**
 * Events the website and the phone app may send. Anything not on this list is
 * refused, so a stray call cannot write arbitrary names into the store.
 */
const clientEvents: Record<string, { tier: EventTier }> = {
  'listing.viewed': { tier: 'analytics' },
  'search.result_clicked': { tier: 'analytics' },
  'cart.item_added': { tier: 'analytics' },
  'cart.item_removed': { tier: 'analytics' },
  'checkout.started': { tier: 'functional' },
  'catalogue.browsed': { tier: 'analytics' },
  'shop.viewed': { tier: 'analytics' },
  'listing.saved': { tier: 'analytics' },
  'app.screen_viewed': { tier: 'analytics' },
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (value: unknown) => (typeof value === 'string' && uuidPattern.test(value) ? value : null);

export function createAnalyticsRouter(pool: Pool, optionalAuthenticate: express.RequestHandler): Router {
  const router = express.Router();

  /**
   * The place list, for the district picker at checkout and on a seller's shop.
   * Public and cacheable: it is the published administrative map of Zambia, and it
   * changes about once every several years.
   */
  router.get('/api/places', async (_request, response) => {
    try {
      const result = await pool.query(
        `SELECT id, province, district FROM analytics.places
         WHERE country_code = $1 AND is_active = TRUE
         ORDER BY province, district`,
        [market.countryCode],
      );
      response.set('Cache-Control', 'public, max-age=86400');
      response.json({
        places: result.rows.map((row) => ({ id: row.id, province: row.province, district: row.district })),
      });
    } catch (error) {
      console.error('Place list failed', error);
      response.status(503).json({ places: [] });
    }
  });

  /**
   * Client events, sent in small batches so a browsing session is a handful of
   * requests rather than one per tap. Accepts signed-out traffic, because most
   * browsing happens before anybody signs in and a funnel that starts at sign-in
   * measures the wrong thing.
   */
  router.post('/api/analytics/events', optionalAuthenticate, async (request: AuthenticatedRequest, response) => {
    const batch = Array.isArray(request.body?.events) ? request.body.events.slice(0, 20) : [];
    if (!batch.length) return void response.status(202).json({ recorded: 0 });

    const sessionKey = typeof request.body?.sessionKey === 'string' ? request.body.sessionKey.slice(0, 64) : null;
    const surface = request.body?.surface === 'app' ? 'app' : 'web';
    const appVersion = typeof request.body?.appVersion === 'string' ? request.body.appVersion : null;
    const userId = request.user ? await findPlatformUserId(pool, request.user) : null;
    const actorKey = actorKeyFor(sessionKey);

    let recorded = 0;
    for (const item of batch) {
      const definition = clientEvents[item?.name];
      if (!definition) continue;
      const properties = item?.properties && typeof item.properties === 'object' && !Array.isArray(item.properties)
        ? item.properties as Record<string, unknown>
        : {};
      await track(pool, {
        name: item.name,
        tier: definition.tier,
        surface,
        userId,
        actorKey,
        sessionKey,
        appVersion,
        listingId: asUuid(item?.listingId),
        sellerId: asUuid(item?.sellerId),
        categoryId: asUuid(item?.categoryId),
        properties,
      });
      recorded += 1;
    }
    response.status(202).json({ recorded });
  });

  return router;
}

/**
 * Raw events live 30 days. The daily rollup turns them into aggregates that hold no
 * personal data long before that, so 30 days only has to be long enough to re-run a
 * failed rollup and look into a discrepancy.
 */
export function scheduleAnalyticsRetention(pool: Pool) {
  const removeExpired = async () => {
    try {
      await pool.query(`DELETE FROM analytics.events WHERE occurred_at < NOW() - INTERVAL '30 days'`);
    } catch (error) {
      console.error('Analytics retention cleanup failed', error);
    }
  };
  void removeExpired();
  const timer = setInterval(removeExpired, 24 * 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

/** Used by the catalogue handler so a search and its result count are one row. */
export async function trackSearch(
  pool: Pool,
  input: { raw: string; resultCount: number; productType: string | null; surface: 'web' | 'app' | 'api'; userId?: string | null; sessionKey?: string | null },
) {
  const term = normaliseSearchTerm(input.raw);
  if (!term) return;
  await track(pool, {
    name: input.resultCount === 0 ? 'search.zero_results' : 'search.performed',
    tier: 'analytics',
    surface: input.surface,
    userId: input.userId ?? null,
    sessionKey: input.sessionKey ?? null,
    actorKey: actorKeyFor(input.sessionKey),
    properties: {
      termNormalised: term,
      termLength: term.length,
      resultCount: input.resultCount,
      productType: input.productType,
      searchId: randomUUID(),
    },
  });
}
