-- 023: each person's own switch for activity measurement.
--
-- The privacy notice tells people they can stop Katondo using their activity this
-- way. This is that switch: it lives on the account, it is on to begin with, and it
-- stays on until the person turns it off themselves.
--
-- Two things have to be true before anything is recorded:
--   1. activity_collection_settings says the marketplace is measuring at all
--      (set in /admin, off by default), and
--   2. this person has not turned it off.
--
-- It covers buyer and seller activity only. Security records -- sign-ins, staff
-- actions, changes to accounts -- are not optional, because they are how an account
-- is protected and how misuse is investigated, and the notice says so separately.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS activity_measurement BOOLEAN NOT NULL DEFAULT TRUE;
