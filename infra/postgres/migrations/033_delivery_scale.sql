-- Dispatch lists are paged and searched, so the common orderings and lookups get indexes.
CREATE INDEX IF NOT EXISTS delivery_jobs_created_idx ON delivery_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_jobs_driver_created_idx ON delivery_jobs(driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_jobs_delivered_idx ON delivery_jobs(delivered_at) WHERE status = 'delivered';
CREATE INDEX IF NOT EXISTS delivery_jobs_locked_idx ON delivery_jobs(code_locked_at) WHERE code_locked_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_driver_payments_driver_idx ON delivery_driver_payments(driver_id);
CREATE INDEX IF NOT EXISTS drivers_name_idx ON drivers(lower(full_name));
