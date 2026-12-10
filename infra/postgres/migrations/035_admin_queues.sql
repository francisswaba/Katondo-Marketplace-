-- Faster staff-workspace counts and queues (they run on every Overview load).
CREATE INDEX IF NOT EXISTS sellers_review_queue_idx ON sellers (verification_status) WHERE verification_status IN ('pending', 'in_review');
CREATE INDEX IF NOT EXISTS refund_records_manual_idx ON refund_records (created_at) WHERE status = 'manual';
CREATE INDEX IF NOT EXISTS payout_records_attention_idx ON payout_records (status, created_at) WHERE status IN ('queued', 'on_hold', 'failed', 'submitted');
CREATE INDEX IF NOT EXISTS staff_members_name_idx ON staff_members (lower(display_name));
