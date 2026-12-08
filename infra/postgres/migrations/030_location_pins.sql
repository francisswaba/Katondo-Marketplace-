-- Map pins and landmarks: where a delivery goes, where a seller's goods are collected.
-- A pin is optional and only ever the one the person confirmed; the typed address and district stay the source of truth.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS delivery_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS delivery_landmark TEXT CHECK (delivery_landmark IS NULL OR char_length(delivery_landmark) <= 200),
  ADD CONSTRAINT orders_delivery_pin_check CHECK ((delivery_lat IS NULL) = (delivery_lng IS NULL)
    AND (delivery_lat IS NULL OR (delivery_lat BETWEEN -18.2 AND -8.1 AND delivery_lng BETWEEN 21.9 AND 33.8)));

ALTER TABLE sellers
  ADD COLUMN IF NOT EXISTS pickup_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS pickup_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS pickup_landmark TEXT CHECK (pickup_landmark IS NULL OR char_length(pickup_landmark) <= 200),
  ADD CONSTRAINT sellers_pickup_pin_check CHECK ((pickup_lat IS NULL) = (pickup_lng IS NULL)
    AND (pickup_lat IS NULL OR (pickup_lat BETWEEN -18.2 AND -8.1 AND pickup_lng BETWEEN 21.9 AND 33.8)));

ALTER TABLE delivery_jobs
  ADD COLUMN IF NOT EXISTS pickup_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS pickup_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS pickup_landmark TEXT,
  ADD COLUMN IF NOT EXISTS dropoff_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS dropoff_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS dropoff_landmark TEXT;
