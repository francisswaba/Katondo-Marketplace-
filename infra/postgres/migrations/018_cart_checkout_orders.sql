-- Cart, checkout and orders. One order per seller per checkout; its items are in order_items.
-- Payment is between buyer and seller for now ('direct'); paying through Katondo comes later.

CREATE TABLE IF NOT EXISTS cart_items (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, listing_id)
);

CREATE SEQUENCE IF NOT EXISTS order_number_seq;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN (
  'pending', 'confirmed', 'ready_for_collection', 'dispatched', 'paid', 'completed', 'cancelled', 'refunded'
));

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS reference TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS checkout_id UUID,
  ADD COLUMN IF NOT EXISTS buyer_display_name TEXT,
  ADD COLUMN IF NOT EXISTS items_total_minor BIGINT,
  ADD COLUMN IF NOT EXISTS delivery_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  ADD COLUMN IF NOT EXISTS fulfilment TEXT CHECK (fulfilment IN ('collection', 'seller_delivery', 'platform_delivery')),
  ADD COLUMN IF NOT EXISTS delivery_option_id UUID REFERENCES delivery_options(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_address TEXT CHECK (delivery_address IS NULL OR char_length(delivery_address) <= 500),
  ADD COLUMN IF NOT EXISTS contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS buyer_note TEXT CHECK (buyer_note IS NULL OR char_length(buyer_note) <= 500),
  ADD COLUMN IF NOT EXISTS payment_method TEXT CHECK (payment_method IN ('direct', 'katondo')),
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ready_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT CHECK (cancelled_by IN ('buyer', 'seller', 'staff')),
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  ADD COLUMN IF NOT EXISTS completed_by TEXT CHECK (completed_by IN ('buyer', 'seller', 'staff'));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_cancel_check;
ALTER TABLE orders ADD CONSTRAINT orders_cancel_check CHECK (status <> 'cancelled' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_delivery_check;
ALTER TABLE orders ADD CONSTRAINT orders_delivery_check CHECK (fulfilment IS DISTINCT FROM 'seller_delivery' OR delivery_address IS NOT NULL);
CREATE INDEX IF NOT EXISTS orders_checkout_idx ON orders(checkout_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  listing_id UUID REFERENCES listings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_minor BIGINT NOT NULL CHECK (line_total_minor = unit_price_minor * quantity)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('buyer', 'seller', 'staff', 'system')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events(order_id, created_at);

-- One seller-arranged delivery option per seller is enough for now; area and fee are the seller's own.
CREATE UNIQUE INDEX IF NOT EXISTS delivery_options_one_seller_arranged ON delivery_options(seller_id) WHERE delivery_mode = 'seller_arranged';
