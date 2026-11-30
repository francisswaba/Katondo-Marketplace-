-- Live auctions, the in-app notification list and push subscriptions (phones and browsers).

CREATE TABLE IF NOT EXISTS auctions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES sellers(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'ended', 'cancelled')),
  currency CHAR(3) NOT NULL,
  starting_bid_minor BIGINT NOT NULL CHECK (starting_bid_minor > 0),
  reserve_minor BIGINT CHECK (reserve_minor IS NULL OR reserve_minor > 0),
  bid_increment_minor BIGINT NOT NULL CHECK (bid_increment_minor > 0),
  current_bid_minor BIGINT,
  leading_bid_id UUID,
  bid_count INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  original_ends_at TIMESTAMPTZ NOT NULL,
  extensions INTEGER NOT NULL DEFAULT 0,
  outcome TEXT CHECK (outcome IN ('sold', 'reserve_not_met', 'no_bids')),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  live_stream_id UUID,
  cancelled_by TEXT CHECK (cancelled_by IN ('seller', 'staff')),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  CHECK (ends_at > starts_at)
);
-- One open auction per listing.
CREATE UNIQUE INDEX IF NOT EXISTS auctions_one_open_per_listing ON auctions(listing_id) WHERE status IN ('scheduled', 'live');
CREATE INDEX IF NOT EXISTS auctions_status_end_idx ON auctions(status, ends_at);
CREATE INDEX IF NOT EXISTS auctions_seller_idx ON auctions(seller_id, created_at DESC);

CREATE TABLE IF NOT EXISTS auction_bids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  bidder_user_id UUID NOT NULL REFERENCES users(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  contact_phone TEXT,
  bidder_name TEXT CHECK (bidder_name IS NULL OR char_length(bidder_name) <= 80),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  removed_reason TEXT CHECK (removed_reason IS NULL OR char_length(removed_reason) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auction_bids_auction_idx ON auction_bids(auction_id, amount_minor DESC, created_at);
CREATE INDEX IF NOT EXISTS auction_bids_bidder_idx ON auction_bids(bidder_user_id, created_at DESC);

ALTER TABLE auctions DROP CONSTRAINT IF EXISTS auctions_leading_bid_fk;
ALTER TABLE auctions ADD CONSTRAINT auctions_leading_bid_fk FOREIGN KEY (leading_bid_id) REFERENCES auction_bids(id) ON DELETE SET NULL;

-- What a person is told about: shown in the app's notification list and sent as a push.
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) <= 200),
  body TEXT CHECK (body IS NULL OR char_length(body) <= 400),
  url TEXT CHECK (url IS NULL OR char_length(url) <= 500),
  push_state TEXT NOT NULL DEFAULT 'pending' CHECK (push_state IN ('pending', 'sent', 'skipped', 'failed')),
  push_attempts INTEGER NOT NULL DEFAULT 0,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_push_idx ON notifications(created_at) WHERE push_state = 'pending';

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('web', 'expo')),
  endpoint TEXT NOT NULL UNIQUE CHECK (char_length(endpoint) <= 1000),
  keys JSONB,
  device_label TEXT CHECK (device_label IS NULL OR char_length(device_label) <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

-- Keys the server makes for itself (the browser-push signing key). Never sent to anyone.
CREATE TABLE IF NOT EXISTS server_keys (
  name TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS push_notifications BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS auction_emails BOOLEAN NOT NULL DEFAULT TRUE;
