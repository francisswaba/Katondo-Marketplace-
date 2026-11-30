-- Photos and videos that sellers upload. Files live in the private storage bucket;
-- these rows say who owns each file and which listing (if any) uses it.
CREATE TABLE IF NOT EXISTS media_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  object_key TEXT NOT NULL UNIQUE,
  thumbnail_key TEXT,
  content_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  width INTEGER,
  height INTEGER,
  listing_id UUID REFERENCES listings(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS media_uploads_seller_idx ON media_uploads(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS media_uploads_unattached_idx ON media_uploads(created_at) WHERE listing_id IS NULL;

ALTER TABLE listing_media ADD COLUMN IF NOT EXISTS thumbnail_key TEXT;
ALTER TABLE listing_media ADD COLUMN IF NOT EXISTS upload_id UUID REFERENCES media_uploads(id) ON DELETE SET NULL;
