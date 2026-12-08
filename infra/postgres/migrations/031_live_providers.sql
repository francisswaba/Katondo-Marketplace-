-- 031: choose the live video provider in the admin area.
--
-- Each live session remembers the provider that ran it, so switching provider never
-- breaks a session that is already open or a recording that is still watchable.
-- provider_data holds what only that provider needs (for example the private browser
-- broadcast address); it is cleared when the session ends or its recording is deleted.

ALTER TABLE live_streams
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'mux' CHECK (provider IN ('mux', 'cloudflare', 'livekit')),
  ADD COLUMN IF NOT EXISTS provider_data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- A small key/value table for settings that staff change in /admin.
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 80),
  value JSONB NOT NULL,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Who changed what, and from what.
CREATE TABLE IF NOT EXISTS platform_setting_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL,
  previous_value JSONB,
  new_value JSONB NOT NULL,
  actor_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS platform_setting_events_key_idx ON platform_setting_events(key, created_at DESC);
