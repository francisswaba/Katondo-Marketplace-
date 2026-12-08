-- Delivery partners: drivers, delivery jobs, proof of delivery, cash held and driver pay.
-- The marketplace only hands over an order (a job) and gets status back; everything else lives here.

ALTER TABLE sellers
  ADD COLUMN IF NOT EXISTS pickup_address TEXT CHECK (pickup_address IS NULL OR char_length(pickup_address) <= 500),
  ADD COLUMN IF NOT EXISTS pickup_phone TEXT CHECK (pickup_phone IS NULL OR char_length(pickup_phone) <= 30);

-- A driver is added by email by dispatch staff (like staff access) and linked on first sign-in.
CREATE TABLE IF NOT EXISTS drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL CHECK (email = lower(email) AND char_length(email) <= 254),
  full_name TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  phone TEXT NOT NULL CHECK (char_length(phone) BETWEEN 7 AND 30),
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('motorbike', 'car', 'van', 'bicycle', 'on_foot')),
  plate TEXT CHECK (plate IS NULL OR char_length(plate) <= 20),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'removed')),
  on_duty BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS drivers_email_active_idx ON drivers(email) WHERE status <> 'removed';

CREATE TABLE IF NOT EXISTS delivery_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'unassigned' CHECK (status IN ('unassigned', 'assigned', 'accepted', 'picked_up', 'delivered', 'failed', 'cancelled')),
  driver_id UUID REFERENCES drivers(id) ON DELETE SET NULL,
  pickup_name TEXT,
  pickup_address TEXT,
  pickup_phone TEXT,
  dropoff_name TEXT,
  dropoff_address TEXT,
  dropoff_phone TEXT,
  dropoff_place_id UUID,
  item_summary TEXT CHECK (item_summary IS NULL OR char_length(item_summary) <= 300),
  currency CHAR(3) NOT NULL,
  delivery_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  driver_pay_minor BIGINT NOT NULL DEFAULT 0 CHECK (driver_pay_minor >= 0),
  cod_amount_minor BIGINT NOT NULL DEFAULT 0 CHECK (cod_amount_minor >= 0),
  cod_collected_minor BIGINT NOT NULL DEFAULT 0 CHECK (cod_collected_minor >= 0),
  code_attempts INTEGER NOT NULL DEFAULT 0,
  code_locked_at TIMESTAMPTZ,
  proof_key TEXT,
  failure_reason TEXT CHECK (failure_reason IS NULL OR char_length(failure_reason) <= 300),
  assigned_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_jobs_driver_check CHECK (status IN ('unassigned', 'cancelled') OR driver_id IS NOT NULL OR status = 'failed')
);
CREATE INDEX IF NOT EXISTS delivery_jobs_status_idx ON delivery_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS delivery_jobs_driver_idx ON delivery_jobs(driver_id, status);

CREATE TABLE IF NOT EXISTS delivery_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES delivery_jobs(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('driver', 'staff', 'system')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  note TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS delivery_events_job_idx ON delivery_events(job_id, created_at);

-- Cash the driver handed in to Katondo (cash-on-delivery) and pay Katondo paid out to the driver.
CREATE TABLE IF NOT EXISTS delivery_cash_handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  received_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS delivery_driver_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS delivery_cash_driver_idx ON delivery_cash_handovers(driver_id, created_at);
CREATE INDEX IF NOT EXISTS delivery_pay_driver_idx ON delivery_driver_payments(driver_id, created_at);
