-- Paying by card (Visa/Mastercard) as well as mobile money.
-- Card details are typed into the payment company's own form and never reach Katondo.
ALTER TABLE payment_records
  ADD COLUMN IF NOT EXISTS method TEXT NOT NULL DEFAULT 'mobile_money' CHECK (method IN ('mobile_money', 'card'));

-- A card refund is sent back to the card by staff in the payment company's dashboard, so it waits as 'manual' until they confirm.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_records_status_check') THEN
    ALTER TABLE refund_records DROP CONSTRAINT refund_records_status_check;
  END IF;
  ALTER TABLE refund_records ADD CONSTRAINT refund_records_status_check CHECK (status IN ('submitted', 'completed', 'failed', 'manual'));
END $$;
