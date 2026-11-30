-- Staff roles given inside Katondo by a top administrator (super_administrator stays in Entra).
-- A person's staff roles are the roles their sign-in token carries plus their active grant here.
CREATE TABLE IF NOT EXISTS staff_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  roles TEXT[] NOT NULL CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['platform_operator', 'administrator', 'seller_reviewer', 'customer_support', 'finance_operator', 'fulfilment_operator', 'auditor']::text[]
  ),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  granted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  removed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at TIMESTAMPTZ,
  CHECK ((status = 'removed') = (removed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_access_one_active_per_email ON staff_access(email) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS staff_access_user_idx ON staff_access(user_id) WHERE status = 'active';
