-- 028: automatic checks on seller applications.
--
-- A person still decides every approval. What is automatic is the groundwork:
--   * the applicant confirms their contact with a code that lasts 15 minutes,
--   * the application is compared with others for the same NRC number, phone number or
--     registration number (flagged for staff, never rejected automatically),
--   * a confirmed application with no matches moves to "in review" by itself, and reviewers are told,
--   * reviewers get a daily list of applications that have waited more than 24 hours.
--
-- The code is stored only as a keyed hash. Wrong guesses and re-sends are counted.

ALTER TABLE seller_applications
  ADD COLUMN IF NOT EXISTS contact_code_hash TEXT,
  ADD COLUMN IF NOT EXISTS contact_code_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contact_code_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contact_code_last_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contact_code_send_window_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contact_code_sends INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contact_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contact_confirmed_via TEXT CHECK (contact_confirmed_via IS NULL OR contact_confirmed_via IN ('email', 'sms')),
  ADD COLUMN IF NOT EXISTS duplicate_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS checks_ran_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewers_alerted_at TIMESTAMPTZ;

-- Matching is done on the stored, normalised values.
CREATE INDEX IF NOT EXISTS seller_applications_nrc_idx ON seller_applications (nrc_number) WHERE nrc_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS seller_applications_phone_idx ON seller_applications (contact_phone) WHERE contact_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS seller_applications_registration_idx ON seller_applications (upper(regexp_replace(business_registration_number, '[^A-Za-z0-9]', '', 'g'))) WHERE business_registration_number IS NOT NULL;

-- Applications made before this change are not held back: staff move them to review by hand, as before.
UPDATE seller_applications SET checks_ran_at = NOW() WHERE checks_ran_at IS NULL;
