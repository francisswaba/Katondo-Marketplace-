-- 025: daily summaries of behaviour and orders.
--
-- analytics.events (raw, 30 days) is rolled up each night into these tables. They hold
-- counts only: no user id, no session or actor key, no free text unless enough different
-- people used it (search terms need 3+). Because nobody can be picked out of them, they
-- can be kept after the raw events are deleted. Days are UTC days.

CREATE TABLE IF NOT EXISTS analytics.rollup_runs (
  day DATE PRIMARY KEY,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A day is final once it is two days old, so late events have landed.
  final BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS analytics.fact_daily_events (
  day DATE NOT NULL,
  event_name TEXT NOT NULL,
  surface TEXT NOT NULL,
  country_code CHAR(2) NOT NULL,
  events BIGINT NOT NULL,
  sessions BIGINT NOT NULL,
  actors BIGINT NOT NULL,
  PRIMARY KEY (day, event_name, surface, country_code)
);

CREATE TABLE IF NOT EXISTS analytics.fact_daily_listing (
  day DATE NOT NULL,
  listing_id UUID NOT NULL,
  seller_id UUID,
  category_id UUID,
  views BIGINT NOT NULL DEFAULT 0,
  viewers BIGINT NOT NULL DEFAULT 0,
  saves BIGINT NOT NULL DEFAULT 0,
  cart_adds BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, listing_id)
);

-- Only terms searched by at least three different people that day, and never anything that looks like a phone number or email address.
CREATE TABLE IF NOT EXISTS analytics.fact_daily_search (
  day DATE NOT NULL,
  term TEXT NOT NULL,
  searches BIGINT NOT NULL,
  zero_results BIGINT NOT NULL,
  actors BIGINT NOT NULL,
  PRIMARY KEY (day, term)
);

CREATE TABLE IF NOT EXISTS analytics.fact_daily_orders (
  day DATE NOT NULL,
  province TEXT NOT NULL,
  district TEXT NOT NULL,
  fulfilment TEXT NOT NULL,
  paid_through_katondo BOOLEAN NOT NULL,
  currency CHAR(3) NOT NULL,
  orders BIGINT NOT NULL,
  value_minor BIGINT NOT NULL,
  cancelled BIGINT NOT NULL,
  PRIMARY KEY (day, province, district, fulfilment, paid_through_katondo, currency)
);
