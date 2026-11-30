-- Paying through Katondo (mobile money through a licensed payment company) and live video.
-- Katondo holds a buyer's payment until they confirm they have the item, then pays the seller less
-- commission. Payouts stay switched off (PAYOUTS_ENABLED) until the owner has confirmed the legal basis.

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN (
  'awaiting_payment', 'pending', 'confirmed', 'ready_for_collection', 'dispatched', 'paid', 'completed', 'cancelled', 'refunded'
));
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (payment_status IN ('not_applicable', 'unpaid', 'paid', 'refunded', 'partly_refunded')),
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refunded_minor BIGINT NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0);
CREATE INDEX IF NOT EXISTS orders_payment_idx ON orders(payment_method, payment_status, status);

ALTER TABLE payment_records
  ADD COLUMN IF NOT EXISTS country_code CHAR(2),
  ADD COLUMN IF NOT EXISTS checkout_id UUID,
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS network TEXT,
  ADD COLUMN IF NOT EXISTS payer_phone TEXT,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS refunded_minor BIGINT NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS payment_records_checkout_idx ON payment_records(checkout_id);
CREATE INDEX IF NOT EXISTS payment_records_pending_idx ON payment_records(created_at) WHERE status = 'pending';

ALTER TABLE payout_records
  ADD COLUMN IF NOT EXISTS country_code CHAR(2),
  ADD COLUMN IF NOT EXISTS order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS gross_minor BIGINT,
  ADD COLUMN IF NOT EXISTS commission_minor BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS network TEXT,
  ADD COLUMN IF NOT EXISTS payee_phone TEXT,
  ADD COLUMN IF NOT EXISTS hold_reason TEXT,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS payout_records_one_per_order ON payout_records(order_id) WHERE order_id IS NOT NULL AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS refund_records (
  id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES payment_records(id),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'completed', 'failed')),
  reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 500),
  requested_by TEXT NOT NULL CHECK (requested_by IN ('system', 'staff')),
  requested_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS refund_records_order_idx ON refund_records(order_id);

-- Where a seller is paid: their own mobile money number.
ALTER TABLE sellers
  ADD COLUMN IF NOT EXISTS payout_network TEXT CHECK (payout_network IN ('mtn', 'airtel', 'zamtel')),
  ADD COLUMN IF NOT EXISTS payout_phone TEXT,
  ADD COLUMN IF NOT EXISTS payout_updated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS live_streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES sellers(id),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'live', 'ended')),
  provider_stream_id TEXT UNIQUE,
  stream_key TEXT,
  playback_id TEXT,
  recording_playback_id TEXT,
  auction_id UUID REFERENCES auctions(id) ON DELETE SET NULL,
  listing_ids UUID[] NOT NULL DEFAULT '{}',
  ended_reason TEXT CHECK (ended_reason IS NULL OR char_length(ended_reason) <= 500),
  ended_by TEXT CHECK (ended_by IN ('seller', 'staff', 'system')),
  idle_since TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS live_streams_one_open_per_seller ON live_streams(seller_id) WHERE status IN ('waiting', 'live');
CREATE INDEX IF NOT EXISTS live_streams_status_idx ON live_streams(status, created_at DESC);
ALTER TABLE auctions DROP CONSTRAINT IF EXISTS auctions_live_stream_fk;
ALTER TABLE auctions ADD CONSTRAINT auctions_live_stream_fk FOREIGN KEY (live_stream_id) REFERENCES live_streams(id) ON DELETE SET NULL;

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS live_alerts BOOLEAN NOT NULL DEFAULT TRUE;
