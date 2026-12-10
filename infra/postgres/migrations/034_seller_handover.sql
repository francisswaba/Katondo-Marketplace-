-- A seller can hand the delivery of a confirmed order to Katondo for a fee. The fee is recorded on the job
-- so dispatch can deduct it from what is paid to the seller (settled by hand for now).
ALTER TABLE delivery_jobs
  ADD COLUMN IF NOT EXISTS seller_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (seller_fee_minor >= 0),
  ADD COLUMN IF NOT EXISTS handed_over_by_seller BOOLEAN NOT NULL DEFAULT FALSE;
