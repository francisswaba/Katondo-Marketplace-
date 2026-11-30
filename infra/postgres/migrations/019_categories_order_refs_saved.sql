-- 1. Categories are reference data: they belong in the live database, not only in demo data.
INSERT INTO categories (name, slug) VALUES
  ('Electronics', 'electronics'),
  ('Home and Living', 'home-living'),
  ('Fashion', 'fashion'),
  ('Vehicles', 'vehicles'),
  ('Property', 'property'),
  ('Food and Groceries', 'food-groceries'),
  ('Farm and Agriculture', 'farm-agriculture'),
  ('Art and Handmade', 'art-handmade'),
  ('Services', 'services'),
  ('Health and Beauty', 'health-beauty'),
  ('Baby and Kids', 'baby-kids'),
  ('Sports and Outdoors', 'sports-outdoors'),
  ('Books and Education', 'books-education'),
  ('Building and Hardware', 'building-hardware'),
  ('Other', 'other')
ON CONFLICT (slug) DO NOTHING;

-- 2. Order numbers become random with a check character (KO-7QM4-R9KX) instead of counting up.
--    Same alphabet and check as staff numbers (katondo_staff_check_char, migration 013).
CREATE OR REPLACE FUNCTION katondo_new_order_reference() RETURNS TEXT
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  alphabet CONSTANT TEXT := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  body TEXT;
  random_bytes BYTEA;
  value INT;
  i INT;
  candidate TEXT;
BEGIN
  LOOP
    body := '';
    WHILE length(body) < 7 LOOP
      random_bytes := uuid_send(gen_random_uuid());
      FOR i IN 0..15 LOOP
        CONTINUE WHEN i IN (6, 8);
        value := get_byte(random_bytes, i);
        IF value < 240 AND length(body) < 7 THEN
          body := body || substr(alphabet, (value % 30) + 1, 1);
        END IF;
      END LOOP;
    END LOOP;
    candidate := 'KO-' || substr(body, 1, 4) || '-' || substr(body, 5, 3) || katondo_staff_check_char(body);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM orders WHERE reference = candidate);
  END LOOP;
  RETURN candidate;
END $$;

UPDATE orders SET reference = katondo_new_order_reference() WHERE reference ~ '^KO-[0-9]{4}-[0-9]+$';
DROP SEQUENCE IF EXISTS order_number_seq;

-- 3. Saved items ("save for later" and favourites) and followed shops.
CREATE TABLE IF NOT EXISTS saved_listings (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  price_when_saved_minor BIGINT NOT NULL,
  last_price_alert_minor BIGINT,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, listing_id)
);
CREATE INDEX IF NOT EXISTS saved_listings_listing_idx ON saved_listings(listing_id);

CREATE TABLE IF NOT EXISTS followed_shops (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  followed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, seller_id)
);
CREATE INDEX IF NOT EXISTS followed_shops_seller_idx ON followed_shops(seller_id);

-- Optional "a saved item got cheaper / is back" emails; on by default, switchable in account settings.
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS saved_item_emails BOOLEAN NOT NULL DEFAULT TRUE;
