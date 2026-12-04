-- 027: live recordings are deleted at Mux after 7 days.
--
-- The privacy notice (2026-12-04) says a live video's recording is kept for 7 days.
-- Viewing stopped after 7 days already; this records when the copy held by Mux was
-- deleted too, so the clean-up job in live.ts knows what is left to do.

ALTER TABLE live_streams
  ADD COLUMN IF NOT EXISTS recording_deleted_at TIMESTAMPTZ;
