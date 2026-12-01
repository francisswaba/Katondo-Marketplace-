-- 022: analytics event capture and structured geography.
--
-- Two gaps that lose information permanently once trading starts:
--   1. nothing records what people search for, and
--   2. delivery addresses are free text, so they cannot be aggregated by place.
--
-- analytics.events is a behavioural store with 30-day retention, to match what the
-- privacy notice already tells people about optional activity. It is written only
-- when the matching flag in activity_collection_settings is on, exactly like
-- activity_events. Nothing here changes those settings; they stay off until the
-- owner turns them on in /admin.

CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS analytics.events (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('essential', 'functional', 'analytics')),
  surface TEXT NOT NULL CHECK (surface IN ('web', 'app', 'api')),
  -- Pseudonymous, rotating, and never the user id: it stitches a signed-out
  -- journey together within a session without identifying anybody.
  actor_key TEXT,
  session_key TEXT,
  -- Nulled rather than cascaded on account deletion, so yesterday's counts do not
  -- change when somebody closes their account.
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  listing_id UUID,
  seller_id UUID,
  order_id UUID,
  category_id UUID,
  country_code CHAR(2) NOT NULL DEFAULT 'ZM',
  app_version TEXT,
  properties JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object')
);

CREATE INDEX IF NOT EXISTS analytics_events_occurred_idx ON analytics.events (occurred_at);
CREATE INDEX IF NOT EXISTS analytics_events_name_occurred_idx ON analytics.events (event_name, occurred_at);
CREATE INDEX IF NOT EXISTS analytics_events_user_idx ON analytics.events (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_events_listing_idx ON analytics.events (listing_id) WHERE listing_id IS NOT NULL;

-- Zambia's ten provinces and 116 districts, as of the 2018 district reorganisation.
-- District is the level people choose at checkout; the street and area stay free
-- text beside it, so no detail is lost for the person making the delivery.
CREATE TABLE IF NOT EXISTS analytics.places (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code CHAR(2) NOT NULL DEFAULT 'ZM',
  province TEXT NOT NULL,
  district TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE NOT NULL DEFAULT DATE '2018-04-01',
  UNIQUE (country_code, province, district)
);

CREATE INDEX IF NOT EXISTS analytics_places_active_idx ON analytics.places (country_code, is_active);

INSERT INTO analytics.places (country_code, province, district) VALUES
  ('ZM', 'Central', 'Chibombo'),
  ('ZM', 'Central', 'Chisamba'),
  ('ZM', 'Central', 'Chitambo'),
  ('ZM', 'Central', 'Kabwe'),
  ('ZM', 'Central', 'Kapiri Mposhi'),
  ('ZM', 'Central', 'Luano'),
  ('ZM', 'Central', 'Mkushi'),
  ('ZM', 'Central', 'Mumbwa'),
  ('ZM', 'Central', 'Ngabwe'),
  ('ZM', 'Central', 'Serenje'),
  ('ZM', 'Central', 'Shibuyunji'),
  ('ZM', 'Copperbelt', 'Chililabombwe'),
  ('ZM', 'Copperbelt', 'Chingola'),
  ('ZM', 'Copperbelt', 'Kalulushi'),
  ('ZM', 'Copperbelt', 'Kitwe'),
  ('ZM', 'Copperbelt', 'Luanshya'),
  ('ZM', 'Copperbelt', 'Lufwanyama'),
  ('ZM', 'Copperbelt', 'Masaiti'),
  ('ZM', 'Copperbelt', 'Mpongwe'),
  ('ZM', 'Copperbelt', 'Mufulira'),
  ('ZM', 'Copperbelt', 'Ndola'),
  ('ZM', 'Eastern', 'Chadiza'),
  ('ZM', 'Eastern', 'Chama'),
  ('ZM', 'Eastern', 'Chasefu'),
  ('ZM', 'Eastern', 'Chipangali'),
  ('ZM', 'Eastern', 'Chipata'),
  ('ZM', 'Eastern', 'Kasenengwa'),
  ('ZM', 'Eastern', 'Katete'),
  ('ZM', 'Eastern', 'Lumezi'),
  ('ZM', 'Eastern', 'Lundazi'),
  ('ZM', 'Eastern', 'Lusangazi'),
  ('ZM', 'Eastern', 'Mambwe'),
  ('ZM', 'Eastern', 'Nyimba'),
  ('ZM', 'Eastern', 'Petauke'),
  ('ZM', 'Eastern', 'Sinda'),
  ('ZM', 'Eastern', 'Vubwi'),
  ('ZM', 'Luapula', 'Chembe'),
  ('ZM', 'Luapula', 'Chienge'),
  ('ZM', 'Luapula', 'Chifunabuli'),
  ('ZM', 'Luapula', 'Chipili'),
  ('ZM', 'Luapula', 'Kawambwa'),
  ('ZM', 'Luapula', 'Lunga'),
  ('ZM', 'Luapula', 'Mansa'),
  ('ZM', 'Luapula', 'Milenge'),
  ('ZM', 'Luapula', 'Mwansabombwe'),
  ('ZM', 'Luapula', 'Mwense'),
  ('ZM', 'Luapula', 'Nchelenge'),
  ('ZM', 'Luapula', 'Samfya'),
  ('ZM', 'Lusaka', 'Chilanga'),
  ('ZM', 'Lusaka', 'Chongwe'),
  ('ZM', 'Lusaka', 'Kafue'),
  ('ZM', 'Lusaka', 'Luangwa'),
  ('ZM', 'Lusaka', 'Lusaka'),
  ('ZM', 'Lusaka', 'Rufunsa'),
  ('ZM', 'Muchinga', 'Chinsali'),
  ('ZM', 'Muchinga', 'Isoka'),
  ('ZM', 'Muchinga', 'Kanchibiya'),
  ('ZM', 'Muchinga', 'Lavushimanda'),
  ('ZM', 'Muchinga', 'Mafinga'),
  ('ZM', 'Muchinga', 'Mpika'),
  ('ZM', 'Muchinga', 'Nakonde'),
  ('ZM', 'Muchinga', 'Shiwang''andu'),
  ('ZM', 'Northern', 'Chilubi'),
  ('ZM', 'Northern', 'Kaputa'),
  ('ZM', 'Northern', 'Kasama'),
  ('ZM', 'Northern', 'Lunte'),
  ('ZM', 'Northern', 'Lupososhi'),
  ('ZM', 'Northern', 'Luwingu'),
  ('ZM', 'Northern', 'Mbala'),
  ('ZM', 'Northern', 'Mporokoso'),
  ('ZM', 'Northern', 'Mpulungu'),
  ('ZM', 'Northern', 'Mungwi'),
  ('ZM', 'Northern', 'Nsama'),
  ('ZM', 'Northern', 'Senga Hill'),
  ('ZM', 'North-Western', 'Chavuma'),
  ('ZM', 'North-Western', 'Ikelenge'),
  ('ZM', 'North-Western', 'Kabompo'),
  ('ZM', 'North-Western', 'Kalumbila'),
  ('ZM', 'North-Western', 'Kasempa'),
  ('ZM', 'North-Western', 'Manyinga'),
  ('ZM', 'North-Western', 'Mufumbwe'),
  ('ZM', 'North-Western', 'Mushindamo'),
  ('ZM', 'North-Western', 'Mwinilunga'),
  ('ZM', 'North-Western', 'Solwezi'),
  ('ZM', 'North-Western', 'Zambezi'),
  ('ZM', 'Southern', 'Chikankata'),
  ('ZM', 'Southern', 'Chirundu'),
  ('ZM', 'Southern', 'Choma'),
  ('ZM', 'Southern', 'Gwembe'),
  ('ZM', 'Southern', 'Itezhi-Tezhi'),
  ('ZM', 'Southern', 'Kalomo'),
  ('ZM', 'Southern', 'Kazungula'),
  ('ZM', 'Southern', 'Livingstone'),
  ('ZM', 'Southern', 'Mazabuka'),
  ('ZM', 'Southern', 'Monze'),
  ('ZM', 'Southern', 'Namwala'),
  ('ZM', 'Southern', 'Pemba'),
  ('ZM', 'Southern', 'Siavonga'),
  ('ZM', 'Southern', 'Sinazongwe'),
  ('ZM', 'Southern', 'Zimba'),
  ('ZM', 'Western', 'Kalabo'),
  ('ZM', 'Western', 'Kaoma'),
  ('ZM', 'Western', 'Limulunga'),
  ('ZM', 'Western', 'Luampa'),
  ('ZM', 'Western', 'Lukulu'),
  ('ZM', 'Western', 'Mitete'),
  ('ZM', 'Western', 'Mongu'),
  ('ZM', 'Western', 'Mulobezi'),
  ('ZM', 'Western', 'Mwandi'),
  ('ZM', 'Western', 'Nalolo'),
  ('ZM', 'Western', 'Nkeyema'),
  ('ZM', 'Western', 'Senanga'),
  ('ZM', 'Western', 'Sesheke'),
  ('ZM', 'Western', 'Shang''ombo'),
  ('ZM', 'Western', 'Sikongo'),
  ('ZM', 'Western', 'Sioma')
ON CONFLICT (country_code, province, district) DO NOTHING;

-- Structured delivery geography. The old free-text column stays: existing orders
-- keep their address, and nothing is backfilled, because parsing free text into a
-- district is unreliable and a wrong district is worse than no district.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_place_id UUID REFERENCES analytics.places(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_line TEXT CHECK (delivery_line IS NULL OR char_length(delivery_line) <= 500);

CREATE INDEX IF NOT EXISTS orders_delivery_place_idx ON orders (delivery_place_id) WHERE delivery_place_id IS NOT NULL;

-- Where a shop is based, so supply density can be compared with demand in the
-- same geography.
ALTER TABLE sellers
  ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES analytics.places(id) ON DELETE SET NULL;

-- Where a seller delivers to, in place of the free-text service area. The text
-- column stays and is still what the buyer is shown.
ALTER TABLE delivery_options
  ADD COLUMN IF NOT EXISTS place_id UUID REFERENCES analytics.places(id) ON DELETE SET NULL;
