import type { Pool } from 'pg';

/** The clock the summaries are cut on. Change with ANALYTICS_TIMEZONE only before the first real day is summarised. */
export const analyticsTimeZone = process.env.ANALYTICS_TIMEZONE || 'Africa/Lusaka';

/**
 * Turns the raw behaviour events (kept 30 days) and the day's orders into daily summaries that hold no personal data
 * and can be kept. Days are Zambia (CAT) days, so the nightly run starts just after midnight in Lusaka. Safe to run any number of times: each day is rebuilt from scratch in one transaction.
 * A day stays "open" until it is two days old, so late events still count, then it is closed for good.
 */
export async function rollUpDay(pool: Pool, day: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const range = [day, analyticsTimeZone];
    const window = `occurred_at >= ($1::date)::timestamp AT TIME ZONE $2 AND occurred_at < ($1::date + 1)::timestamp AT TIME ZONE $2`;

    await client.query(`DELETE FROM analytics.fact_daily_events WHERE day = $1`, [day]);
    await client.query(`
      INSERT INTO analytics.fact_daily_events (day, event_name, surface, country_code, events, sessions, actors)
      SELECT $1::date, event_name, surface, country_code, COUNT(*), COUNT(DISTINCT session_key), COUNT(DISTINCT actor_key)
      FROM analytics.events WHERE ${window} GROUP BY event_name, surface, country_code
    `, range);

    await client.query(`DELETE FROM analytics.fact_daily_listing WHERE day = $1`, [day]);
    await client.query(`
      INSERT INTO analytics.fact_daily_listing (day, listing_id, seller_id, category_id, views, viewers, saves, cart_adds)
      SELECT $1::date, listing_id, MAX(seller_id::text)::uuid, MAX(category_id::text)::uuid,
             COUNT(*) FILTER (WHERE event_name = 'listing.viewed'), COUNT(DISTINCT actor_key) FILTER (WHERE event_name = 'listing.viewed'),
             COUNT(*) FILTER (WHERE event_name = 'listing.saved'), COUNT(*) FILTER (WHERE event_name = 'cart.item_added')
      FROM analytics.events WHERE ${window} AND listing_id IS NOT NULL AND event_name IN ('listing.viewed', 'listing.saved', 'cart.item_added')
      GROUP BY listing_id
    `, range);

    // A search term can hold anything a person typed, so it is only kept when three or more different people used it.
    await client.query(`DELETE FROM analytics.fact_daily_search WHERE day = $1`, [day]);
    await client.query(`
      INSERT INTO analytics.fact_daily_search (day, term, searches, zero_results, actors)
      SELECT $1::date, properties->>'termNormalised', COUNT(*), COUNT(*) FILTER (WHERE event_name = 'search.zero_results'), COUNT(DISTINCT COALESCE(actor_key, session_key))
      FROM analytics.events
      WHERE ${window} AND event_name IN ('search.performed', 'search.zero_results') AND properties->>'termNormalised' IS NOT NULL
        AND properties->>'termNormalised' !~ '[0-9]{5,}' AND properties->>'termNormalised' NOT LIKE '%@%'
      GROUP BY properties->>'termNormalised' HAVING COUNT(DISTINCT COALESCE(actor_key, session_key)) >= 3
    `, range);

    await client.query(`DELETE FROM analytics.fact_daily_orders WHERE day = $1`, [day]);
    await client.query(`
      INSERT INTO analytics.fact_daily_orders (day, province, district, fulfilment, paid_through_katondo, currency, orders, value_minor, cancelled)
      SELECT $1::date, COALESCE(p.province, 'Unknown'), COALESCE(p.district, 'Unknown'), COALESCE(o.fulfilment, 'unknown'),
             o.payment_method = 'katondo', o.currency, COUNT(*), COALESCE(SUM(o.total_minor), 0), COUNT(*) FILTER (WHERE o.status = 'cancelled')
      FROM orders o LEFT JOIN analytics.places p ON p.id = o.delivery_place_id
      WHERE o.created_at >= ($1::date)::timestamp AT TIME ZONE $2 AND o.created_at < ($1::date + 1)::timestamp AT TIME ZONE $2 AND o.payment_method IS NOT NULL
      GROUP BY 2, 3, 4, 5, 6
    `, [day, analyticsTimeZone]);

    await client.query(`
      INSERT INTO analytics.rollup_runs (day, final) VALUES ($1::date, $1::date <= (NOW() AT TIME ZONE $2)::date - 2)
      ON CONFLICT (day) DO UPDATE SET ran_at = NOW(), final = EXCLUDED.final
    `, [day, analyticsTimeZone]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Rolls up every day in the last 28 that has no summary yet or is still open, then returns the days it did. */
export async function runAnalyticsRollup(pool: Pool) {
  const lock = await pool.connect();
  const done: string[] = [];
  try {
    // One instance at a time, if the API is ever run in more than one place.
    if (!(await lock.query(`SELECT pg_try_advisory_lock(727001) AS ok`)).rows[0].ok) return done;
    const days = await pool.query(`
      SELECT to_char(d::date, 'YYYY-MM-DD') AS day FROM generate_series((NOW() AT TIME ZONE $1)::date - 28, (NOW() AT TIME ZONE $1)::date - 1, INTERVAL '1 day') d
      LEFT JOIN analytics.rollup_runs r ON r.day = d::date
      WHERE r.day IS NULL OR (r.final = FALSE AND (d::date <= (NOW() AT TIME ZONE $1)::date - 2 OR r.ran_at < NOW() - INTERVAL '6 hours'))
      ORDER BY d
    `, [analyticsTimeZone]);
    for (const row of days.rows) { await rollUpDay(pool, row.day); done.push(row.day); }
    return done;
  } finally {
    await lock.query(`SELECT pg_advisory_unlock(727001)`).catch(() => undefined);
    lock.release();
  }
}

/** Checks every 30 minutes (and at start-up), so a restart or a missed night catches up on its own. */
export function scheduleAnalyticsRollup(pool: Pool) {
  const run = () => runAnalyticsRollup(pool).then((days) => { if (days.length) console.log(`Analytics rolled up: ${days.join(', ')}`); }).catch((error) => console.error('Analytics rollup failed', (error as Error).message));
  setTimeout(() => void run(), 20_000).unref();
  const timer = setInterval(() => void run(), 30 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
