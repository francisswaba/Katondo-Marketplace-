# Katondo Marketplace

Multi-vendor marketplace (iOS, Android, web). Launch market: **Zambia** (ZMW, en-ZM), but the platform is country-configurable and built to go global. Owner: Francis Swaba (github.com/francisswaba). Work moved here from OpenAI Codex/ChatGPT in Nov 2026; `AGENTS.md` is a leftover ChatGPT mirror note and can be ignored.

## Product scope (do not drop any of these)
- Sellers: individuals (personal items), registered businesses, and Katondo's own inventory.
- Almost all product types, organised into categories. Sellers upload images and videos.
- Timed auctions **and** live-stream bidding. Bidding is decided server-side, never by the video provider.
- Delivery: buyer picks platform-managed delivery, or seller-arranged delivery if the seller offers it (buyer pays applicable charges).
- Currency/locale follow the deployment country (`apps/api/src/market.ts`, `/api/market`).
- Seller storefronts, buyer accounts, search/filter, cart/checkout, payments, seller payouts, order tracking, ratings/reviews, returns/disputes, seller verification, admin dashboards.
- UI: modern, premium; Apple system typography (San Francisco where available) via the OS font stack. No downloaded "generic AI" fonts.
- Release in phases; build the full marketplace but test feature by feature.

## Listings, product types and display styles
- Product types, display styles and shop layouts are defined once in `packages/contracts` (`productTypes`, `displayStyles`, `storefrontLayouts`). Add a type or style there, then extend the SQL check constraints in a new migration.
- Each listing stores `product_type`, `display_style` and `attributes` (JSON, validated against the type's fields in `apps/api/src/listings.ts`).
- Web cards render per style in `apps/web/components/ListingCard.tsx`; artwork per type in `PatternArt.tsx`. Seller flow: `/sell/studio`.
- Logo: the "Live" mark, a rounded K with an orange live dot (`apps/web/components/BrandMark.tsx`; tab icon `apps/web/app/icon.svg`; app icons in `apps/mobile/assets/`). The K follows the theme colour; the dot is always live orange. App icons have no ring. A ring pulses from the dot only in live moments (`BrandMark live`, page loading, live badges, header while an auction runs via `SiteHeader live`). Reduced-motion settings freeze it.
- Reviews: two-way (buyer rates seller, seller rates buyer), one per side per completed order, 14-day window, hidden until both have reviewed or the window closes, one public seller reply, staff hide/restore with audited reason. API `apps/api/src/reviews.ts`; web `components/ShopReviews.tsx`, `/orders/[orderId]/review`, staff `admin/ReviewModerationPanel.tsx`. Gated by `REVIEWS_ENABLED`. Buyer ratings are never public. Orders now come from checkout (see Cart, checkout and orders).
- Messaging: buyer messages seller from a listing (one conversation per buyer per listing), safety warnings on phone numbers/emails/links/off-platform payment, block, report, rate limits; staff read only reported conversations, every read/removal/resolution audited; message text never in activity logs. API `apps/api/src/messaging.ts`; web `/messages`, `components/MessagesBadge.tsx`, staff `admin/ConversationReportsPanel.tsx`; app's listing screen links to the website's messages. Gated by `MESSAGING_ENABLED` (keep **off** until sign-in is live). `GET /api/features` reports which gated features are on.
- Help and complaints: cases with reference `KT-YYYY-NNNNN`, categories (order problem, report listing/shop/review, account, seller decision, personal data, other), status, two-way conversation, staff internal notes, priority-based target times, overdue-first staff queue, one appeal ("second look") handled by a different staff member, all staff actions audited. Personal-data requests also work without an account (`/help/privacy`). API `apps/api/src/support.ts`; web `/help`, `/help/new`, `/help/privacy`, `/help/cases/[reference]`, Report links on listings/shops/reviews, staff `admin/SupportQueuePanel.tsx`. Gated by `SUPPORT_ENABLED` (keep **off** until sign-in is live and requests are staffed).
- Design system (in `apps/web/app/styles.css`): malachite green brand, orange only for live/bidding, Apple system type (rounded for prices), chitenge-inspired patterns until real photos exist. Avoid generic AI-UI looks.

## Stack and layout
- npm workspaces monorepo, Node 24.
- `apps/web` Next.js storefront + `/admin` staff workspace + `/account` settings + `/sell` onboarding.
- `apps/api` Express API (OIDC/JWT auth boundary, roles, activity tracking, release controls).
- `apps/mobile` Expo (iOS/Android), id `com.katondo.marketplace`. Native screens: home (`app/index.tsx`), listing (`app/listing/[id].tsx`), shop with reviews (`app/shop/[id].tsx`). Shared theme/logo/artwork/stars in `components/kit.tsx`. Browse, search, sell, account and order reviews still open the website until in-app sign-in exists.
- `apps/delivery` Next.js driver app (`/`) and staff dispatch screen (`/dispatch`), installable on a phone; same API, own build (see Delivery partners).
- `packages/contracts` shared TypeScript types. Must build before web/api.
- `infra/postgres/migrations` 001–031 (latest: 031 live providers and platform settings; 030 map pins and landmarks; 029 delivery partners; 027 live recording clean-up (`live_streams.recording_deleted_at`); 025 daily analytics summaries; 024 card payments: `payment_records.method`, refund status `manual`). `infra/keycloak` scaffold (not deployed).

## Commands
- `npm run typecheck`, `npm run build`
- `npm run build:web` (Netlify), `npm run build:api` / `npm run start:api` (Railway)
- `npm run db:migrate:deploy` (Railway pre-deploy), `npm run db:seed` (dev only; never seed production)

## Deployment (staging, live)
- Web: Netlify, `apps/web` package dir, repo root as base. The production site katondo.netlify.app is **public** (only previews need Netlify team login); the owner chose to keep it public during the private sign-in test (2026-11-27).
- API + PostgreSQL: Railway (`railway.toml`, health check `/health`). Pushing to `main` auto-deploys both.
- Last deployed commit: see `git log` on main and the Railway deployments list (this line went stale; don't maintain it by hand).
- See `DEPLOYMENT.md` for env vars.

## Safety rules for working on this project
- Feature gates change only on the owner's say-so, never to make something "work". Currently on (2026-11-30): sign-in, messaging, help, email, `CHECKOUT_ENABLED`, `REVIEWS_ENABLED`. Seller sign-up flags are on; the owner records the six release approvals in /admin.
- Legal docs in `docs/legal` (privacy notice and seller terms version 2026-12-04 effective 4 Dec 2026; terms of use version 2026-12-01) were written from the owner's answers on 2026-11-27 and are shown at `/privacy`, `/terms`, `/seller-terms`. The owner reports DPC registration and authorisation for storage outside Zambia. Everyone must be 18+ (Zambian law needs parental consent under 18). Signed-in customers must confirm 18+ and accept the current version (`PRIVACY_NOTICE_VERSION`) before using the API. Change a document → raise its version.
- Don't call payments "escrow" until Zambian counsel / Bank of Zambia confirm.
- Activity measurement needs **two** switches on: the marketplace one in /admin (`activity_collection_settings`, off by default) and the person's own (`user_preferences.activity_measurement`, on by default, in account settings). Either one off means nothing is recorded for that person. Security records are not optional and are described separately in the notice. Retention is 30 days and raw IPs are never stored.
- AI agents use machine identities with narrow scopes and cannot approve/reject sellers.
- Don't run `npm audit fix --force` (it downgrades Expo/React Native). Remaining advisories are documented in `SECURITY.md`.
- Ask before committing, pushing, or changing hosting/billing.

## Current status and next step
**2026-11-27: private sign-in test by the owner.** Switched on by the owner's decision: `AUTH_ENABLED`, `AUTH_DATA_PROCESSING_APPROVED`, `MESSAGING_ENABLED`, `SUPPORT_ENABLED`, `EMAIL_ENABLED` (Railway) and `NEXT_PUBLIC_AUTH_ENABLED` (Netlify); policy versions 2026-12-01 set. Seller onboarding and reviews stay off.

**Earlier: sign-in.** Zambian data-protection law defaults to in-country storage; offshore hosting needs DPC authorisation (see `docs/compliance/ZAMBIA_DATA_PROTECTION_READINESS.md`).
- Option A (compliance-safe): Keycloak + PostgreSQL on SwiftCloud Zambia (app-3 + db-1, ~K766.50/month). Org "Katondo Marketplace" created; not yet funded.
- Option B (cheapest/easiest): Microsoft Entra External ID (free < 50k MAU; ~US$35/month extra for a branded login domain). Stores data in EMEA, so needs cross-border approval before real users.
- Owner's last direction: build global-first, keep Zambia features; was setting up Entra. Blocked on creating an Azure subscription (owner must do payment/verification).
- Entra tenant `c43c8626-…` set up by the owner (2026-11-27): app registrations katondo-api/web/app, 12 app roles, `signup_signin` flow, Google (and Facebook in dev mode). Values and variables are in `DEPLOYMENT.md` → "Sign-in with Microsoft Entra External ID".
- Code done for Entra: scope check, default buyer role, seller role from database, email verified by provider, staff MFA via Conditional Access, Entra password wording, `NEXT_PUBLIC_AUTH_ENABLED` web switch, safe return paths. Phone app sign-in built 2026-11-30 (katondo-app registration, see below). Still to do: service-agent client-credential test, owner to add `email` optional claim on katondo-api.

## Account lifecycle (decided by the owner 2026-11-27)
- Closing an account: hidden at once, restorable for 30 days, then anonymised; legal records kept. Lost email: `/help/recover`, 72-hour hold, identity check by one staff member and approval by a different one. Staff numbers (random with a check character, e.g. `S-7QM4-R9K`; migration 013) shown on replies and checkable at `/help/check-staff`. Details in `DEPLOYMENT.md`.

## Email notifications
- Built 2026-11-27 (`apps/api/src/email.ts`): queued outbox, Azure Communication Services, retries, 30-day retention, no open tracking. Off until `EMAIL_ENABLED=true` and the owner has created the Azure resources and put `ACS_CONNECTION_STRING` in Railway. Details in `DEPLOYMENT.md` → Email notifications.

## Cart, checkout and orders
- Built 2026-11-30 (`apps/api/src/orders.ts`): server-side cart, one order per seller (random, e.g. `KO-7QM4-R9KX`), collection or seller delivery, buyer pays the seller directly for now, stock reserved on order, 3-day auto-cancel if unconfirmed, emails at each step. Gated by `CHECKOUT_ENABLED`. Details in `DEPLOYMENT.md`.

## Staff access
- Built 2026-11-30: top administrators give and remove staff roles in /admin by email (`apps/api/src/staffAccess.ts`); super_administrator stays Entra-only. Optional staff-workspace step-up via Entra authentication context (`AUTH_STAFF_AUTH_CONTEXT`), off until the owner sets up the policy.

## Photos and videos
- Built 2026-11-30 (`apps/api/src/media.ts`): Railway bucket `katondo-media` (Amsterdam), uploads through the API, photos re-encoded to WebP without GPS, `/media/<key>` redirects to signed links. Sellers under review can save drafts with photos; only approved sellers publish. Live streaming is a separate, later piece (compare Amazon IVS and Cloudflare Stream from Lusaka before choosing). Details in `DEPLOYMENT.md`.

## Still to build (after sign-in)
Payments through Katondo + payouts (shortlist: Lenco/BroadPay + a second licensed provider; mobile money and cards), seller identity/business verification, delivery (Lusaka pilot with courier panel), auctions + live bidding, livestream (prototype Amazon IVS behind an adapter), returns/disputes/refunds, SMS notifications, monitoring, backup/restore tests, security review, app-store releases.

## Saved items, listing management, history (2026-11-30, migration 019)
- 019 adds the 15 standard categories in production (they used to be seed-only), random order references `KO-XXXX-XXXX` (old ones rewritten), `saved_listings`, `followed_shops`, `user_preferences.saved_item_emails`.
- `apps/api/src/saved.ts`: save items, follow shops, cart "save for later". `alertSavers` emails savers on a price drop or when an item is back in stock (12-hour dedupe, opt-out in account settings). Web `/saved`, `components/SaveButton.tsx`.
- Sold-out items (`quantity = 0`) are hidden from browsing and shops; the item page still opens. The seller gets `listing_sold_out` when checkout takes the last unit.
- `/sell/listings`: sellers edit price and stock, Hide (paused) / Show, Remove. Showing needs a verified seller.
- History: buyers see Purchase history with totals on `/orders`; sellers see a sales summary and history on `/sell/orders`, with CSV download (`GET /api/seller/orders/export`, formula-injection guarded).
- Emails added: welcome, review received, review hidden, listing sold out, saved price drop, saved back in stock.

## Phone app (2026-11-30)
- `apps/mobile` now matches the website for buyers and sellers: tabs Home, Saved, Messages, Cart, You; browse, item, shop, checkout, orders, reviews, messages, help, sell (apply, studio with photo/video picker, listings, sales with CSV share, delivery), settings. Staff tools, account recovery, privacy requests without an account and the staff-number check open the website in an in-app browser.
- Sign-in: `lib/auth.tsx` (expo-auth-session, PKCE, refresh tokens, `com.katondo.marketplace://auth`), tokens in expo-secure-store. Config `EXPO_PUBLIC_AUTH_*` in `eas.json` profiles.
- Shared UI in `components/ui.tsx`. Same API, same wording as the web; keep them in step when either changes.
- Browser preview for testing: `expo export --platform web` (react-native-web is a dev dependency); session key `katondo.session` in localStorage on web only.

## Auctions, notifications, payments, live video (2026-11-30, migrations 020 and 021)
- `apps/api/src/auctions.ts` (AUCTIONS_ENABLED): reserve, bid step, 2-minute anti-snipe extension (max 60), bidders anonymised as "Bidder N", winner gets an order (confirmed, or awaiting_payment when payments are on). Clock job every 5 s. Items in an open auction can't go in the cart.
- `apps/api/src/notifications.ts`: `queueEmail()` also writes a `notifications` row (title/body/url from the email via `summarizeEmail`). Push worker (PUSH_ENABLED) sends to Expo tokens and web-push subscriptions; web-push endpoints limited to known push hosts.
- `apps/api/src/payments.ts` (PAYMENTS_ENABLED + LENCO_API_TOKEN/LENCO_ACCOUNT_ID, or PAWAPAY_API_TOKEN): provider layer (`startCollection`, `collectionStatus`, `startTransfer`, `transferStatus`) for Lenco v2 (default) and pawaPay v2; Lenco refunds are transfers back to the payer; Lenco webhook signature checked; callbacks re-verified by lookup; payouts held unless PAYOUTS_ENABLED. Order status `awaiting_payment`, `orders.payment_status`. Sellers can't mark Katondo-paid orders complete. **Cards** (migration 024): with `LENCO_PUBLIC_KEY` set and Lenco active, checkout offers Visa/Mastercard through Lenco's hosted form (web: inline widget; phone: `GET /api/payments/:id/card?t=` signed 20-minute page in the browser). Katondo never sees card numbers. Success is only ever decided by the server asking Lenco, and the amount Lenco reports must be at least the order total (a short payment fails and releases nothing). Card refunds can't be sent by API: they wait as `manual` in `refund_records` until finance confirms at `POST /api/admin/refunds/:id/complete`, which emails the buyer.
- `apps/api/src/live.ts` (LIVE_ENABLED + a provider's keys): live streams through the provider staff pick in /admin → Live video (`liveProviders.ts` holds the Mux, Cloudflare Stream and LiveKit adapters and the `platform_settings` storage; migration 031 adds `live_streams.provider` and `provider_data`). Written for Mux first: status polled every 10 s, followers alerted, recordings watchable 7 days then deleted at Mux by `purgeOldRecordings` (every 30 min, migration 027), staff takedown. Sellers stream from the phone camera inside the app (`apps/mobile/components/LiveBroadcaster.native.tsx`, react-native-nitro-rtmp-publisher; Android can keep streaming in the background through a foreground-service notification); OBS from a computer also works. Privacy notice 2026-12-04 and seller terms 2026-12-04 (section 10, live-selling rules) cover camera/microphone, recording and staff viewing.
- `apps/api/src/sellerOnboarding.ts` (migration 028): after a seller applies, a 6-digit code is emailed (HMAC-SHA256 keyed by SELLER_CODE_SECRET, 15-minute life, 5 wrong guesses lock, 60 s resend wait, 5 sends/hour). Duplicate NRC, phone or normalised PACRA numbers (other sellers only) are flagged. A confirmed application with no flags moves to `in_review` automatically and reviewers are emailed (active staff roles seller_reviewer/administrator/super_administrator plus SELLER_REVIEW_ALERT_EMAILS). A digest of applications waiting over 24 hours goes to reviewers daily from 08:00 Zambia time (advisory lock 727002). No SMS provider yet, so email only. Release-control expiry is entered in Zambia time (UTC+2).
- `apps/api/src/traffic.ts`: per-address rate limits on `/api` (reads 600/min, changes 120/min, 429 with Retry-After; `/health` and webhooks exempt; tighter limits on the seller confirmation-code routes) and a 30-second shared cache for `/api/catalogue` and `/api/listings/:id` (the database read only; activity and searches are still recorded on every request; any successful change clears it). In memory, one API server. `trust proxy` is set to 1 for Railway.
- Web: `/auctions`, `/auctions/[id]`, `/live`, `/live/[id]`, `/sell/live`, `/pay/[checkoutId]`, `/notifications`, `public/sw.js`; staff `AuctionsPanel`, `PaymentsPanel`. App: same screens under `apps/mobile/app/`.
- Legal documents must be updated (processors: Lenco, Mux, Expo/Google/Apple push) before these go public.

## Delivery partners (2026-12-08, migration 029)
- `apps/api/src/delivery.ts` (`DELIVERY_ENABLED`, off): drivers (added by email by dispatch staff, linked on first sign-in, no new Entra role), delivery jobs (unassigned → assigned → accepted → picked_up → delivered, or failed/cancelled), events, buyer 6-digit delivery code (HMAC of the job id, not stored; 5 wrong tries lock it), private proof photo, cash-on-delivery and driver-pay ledgers. Picking up sets the order to `dispatched`, delivering sets it `completed`. Jobs are created by dispatch from an order reference, or automatically for confirmed `platform_delivery` orders (checkout doesn't offer that yet; don't change checkout without the owner's say-so). Tested end to end on a local database (claim race, code lock, cash and pay limits, permissions).
- `apps/delivery`: driver app `/` (jobs, accept, pick up, deliver with code and photo, earnings and cash) and `/dispatch` (job board, assign, unlock, cancel, drivers, cash and pay). Not hosted yet; needs a second Netlify site and an Entra redirect URI (see DEPLOYMENT.md). Not yet looked at on a phone.
- Still to build: native driver app (later), driver location, route and distance pricing.

## Location pins and landmarks (2026-12-08, migration 030)
- Optional pin (`lat`/`lng`, checked to lie inside Zambia in `apps/api/src/location.ts` and by database constraints) plus a typed landmark on `orders.delivery_*`, `sellers.pickup_*` and copied onto `delivery_jobs`. The typed address and district stay the source of truth; a pin never replaces them. Only a pin the person confirmed is stored; nothing tracks movement.
- Checkout accepts `deliveryPin` and `deliveryLandmark` per seller (seller delivery only). `GET/PUT /api/seller/pickup` saves the seller's pickup address, phone, pin and landmark. Order detail returns `deliveryPin` and `deliveryLandmark`.
- Web: `components/LocationPicker.tsx` (browser geolocation, MapLibre map with free OpenFreeMap tiles, tap or drag the pin, landmark box) at checkout and in `/sell/orders` ("Where goods are collected from"). Order page shows the landmark, a maps link, and (buyer) Katondo delivery status, driver first name and the delivery code.
- App: `components/LocationField.tsx` (expo-location "Use my current location", map in a WebView with MapLibre loaded from unpkg, landmark box) at checkout and in sales settings; order screen matches the web. Needs a new EAS build (new native modules expo-location and react-native-webview). Not run on a device yet.
- Driver and dispatch screens open the exact pin in Google Maps when there is one.
- Privacy notice text for location and delivery drivers is in `docs/legal/PRIVACY_NOTICE.md` as version 2026-12-09. It is not binding until the owner sets `PRIVACY_NOTICE_VERSION=2026-12-09` in Railway (everyone then re-accepts).
- Not done: typed place-name search or turning a pin into a street address (needs a geocoding provider chosen for Zambian coverage).

## Analytics capture and geography (2026-12-01, migration 022)
- **Why**: searches were never logged and delivery addresses were free text. Both lose information permanently once trading starts, so they were fixed before launch rather than after. Full reasoning in the analytics blueprint doc.
- `apps/api/src/analytics.ts`: `analytics.events` (behavioural store, 30-day retention to match the privacy notice), `track()`, `normaliseSearchTerm()`, `GET /api/places`, `POST /api/analytics/events` (allowlisted event names, accepts signed-out traffic through `optionalAuthenticate`).
- **Nothing is recorded unless `activity_collection_settings.collect_buyer_activity` (or `collect_seller_activity`) is on in /admin.** They are off by default and this code never changes them. Settings are cached 30 seconds, so a change in /admin takes effect within half a minute.
- Search now runs in the API (`GET /api/catalogue?q=`), matching on normalised words so "phones" finds a phone, instead of filtering the first 120 listings in the browser. Searches are never served from the Next.js cache, or a cached answer would be a search nobody hears about. Zero-result searches are recorded as `search.zero_results`.
- Geography: `analytics.places` holds Zambia's 10 provinces and 116 districts (2018 reorganisation). District is required for seller delivery; `orders.delivery_place_id` plus `orders.delivery_line`, with the old free-text `delivery_address` kept and **not** backfilled. `sellers.place_id` and `delivery_options.place_id` added for supply-side geography.
- Web: `lib/analytics.ts` (sessionStorage key, batched send), `components/TrackListingView.tsx`, district `<select>` at checkout. App: `components/DistrictPicker.tsx` (filter box, no new dependency).
- Privacy notice raised to **2026-12-02** (migration 023): activity measurement is described as it actually works, with each person able to switch it off under "How Katondo uses your activity" in account settings, plus a Counts and summaries paragraph for the de-identified aggregates. `PRIVACY_NOTICE_VERSION=2026-12-02` is set in Railway, so the amended notice (Mux, Expo/Google/Apple named; no payment provider yet) is binding. Name the payment provider, and add that card details go to its form, before payments go public; that raises the version again.
- `/api/catalogue` runs behind `optionalAuthenticate` so a signed-in search is attributed to the person; without it their search was recorded as anonymous and slipped past their own opt-out.
- Processors named in notice 2026-12-02: Mux (live video), Expo/Google/Apple (notifications), and the cross-border sentence covers them. **No payment provider is named**, on purpose: Lenco approval is pending and the choice may change, so the notice promises to name one before it handles any money. Naming it is the only legal change left before payments go public.

- `apps/api/src/analyticsRollup.ts` (migration 025): every 30 min (and at start-up) it rebuilds missing or still-open Zambia (CAT) days (`ANALYTICS_TIMEZONE`, default Africa/Lusaka) of the last 28 into `analytics.fact_daily_events`, `fact_daily_listing`, `fact_daily_search` (terms need 3+ different people, never phone/email-like) and `fact_daily_orders` (by province and district). They hold counts only, so they are kept after the 30-day raw events are deleted. A day closes at 2 days old. Advisory lock 727001 keeps it to one instance. Staff read them in /admin → Daily summaries (`GET /api/admin/analytics/summary?days=`, super_administrator and auditor).

## Live video providers (2026-12-08, migration 031)
- `apps/api/src/liveProviders.ts`: one adapter per provider (create, status, stop, purge, playback and poster addresses, optional send-on destinations). `platform_settings` (`live.provider`, `live.simulcast`) and `platform_setting_events` (who changed what) hold the choice; cached 15 seconds. API `GET/PUT /api/admin/settings/live` (view: super_administrator, administrator, platform_operator, auditor; change: super_administrator, administrator; only configured providers can be chosen). Web panel `admin/LiveProviderPanel.tsx`.
- Every session stores its provider, so a switch affects only new sessions. Server addresses live in `provider_data` (`server`, `secureServer`, plus the room for LiveKit and the private WHIP address for Cloudflare, cleared when the recording is purged).
- Cloudflare: RTMPS ingest, recording turned into a video a minute after the signal stops (we delete it at 7 days), HLS playback from `customer-<code>.cloudflarestream.com`, web-page broadcast by WHIP (`POST /api/seller/live/:id/browser`). LiveKit: RTMP ingress (OBS and the phone app work), room-based playback (`GET /api/live/:id/watch-token`, `components/LiveKitPlayer.tsx`), web-page broadcast with a publish pass, no recordings; the phone app opens the website to watch.
- Sending on to YouTube/Facebook/TikTok: Mux simulcast targets and Cloudflare outputs, per session, entered by the seller (the stream keys are handed to the provider and never stored by Katondo). Off until staff tick it in /admin. Web only so far.
- Tested against fake Mux, Cloudflare and LiveKit servers (create, status, browser passes, switching with a session open, recordings purge, permissions). Not tried with real accounts yet.
- Privacy notice names only Mux for live video; add Cloudflare and LiveKit (and the send-on option) before they are used by real sellers; that raises the notice version.

## Staff workspace and money checks (2026-12-10, migration 035)
- `/admin` is split into tabs (Overview, Sellers, Orders, Money, Live and auctions, Help and reviews, People, Platform); only the open tab mounts and loads its data. Overview shows "Needs attention" counts from `GET /api/admin/summary` (`adminSummary.ts`, only the groups a person's roles can see; refreshed every 30 s while the page is visible). Seller applications and the staff directory are paged and searched on the server (`sellerQueue.ts`, `admin.ts`). Shared helpers: `apps/web/app/admin/adminKit.tsx`.
- Money checks: `apps/api/src/reconciliation.ts`, 12 read-only SQL rules at `GET /api/admin/finance/reconciliation` (cached 60 s, `?fresh=1` to rerun), shown on the Money tab. Thresholds are constants at the top of the file.
- `mobileMoney.ts` reads MTN/Airtel/Zamtel confirmation texts (reads only, never marks anything paid; wordings are guesses until real samples are added to the tests). `photoQuality.ts` adds advisory `quality` warnings to the seller photo upload response (thresholds untuned on real photos; apps don't show them yet).
- Tests: `apps/api/tests/*.test.ts`, run with `node --import tsx --test tests/*.test.ts` from `apps/api`; the database ones need `DATABASE_URL` (a database with all migrations) and are skipped without it.

## A/B experiments (2026-12-11, migration 036)
- Experiments are defined in code in `packages/contracts/src/experiments.ts` (`experimentTemplates`, `experimentMetrics`, `assignVariant`). Staff run them in /admin → Experiments (`ExperimentsPanel.tsx`): draft (traffic share, 7–28 days, weights, today's rate and smallest change worth finding → planned visitors per variant), start, pause/resume (paused time added to the end), raise traffic (only up once started), stop with a decision and note. Only one live copy per experiment. View: super_administrator, administrator, platform_operator, auditor; change: the first three. Every change goes to `audit_events`.
- Only experiments with `wired: true` can start. Wired now: `home_category_choices` (Hick's law; web `components/TypeRail.tsx`, app home), `add_to_cart_feedback` (vibration + tick; web/app `AddToCart`), `checkout_wait_messages` (step messages; web/app checkout). Not built yet: `home_fresh_listings`, `listing_trust_cues`, `delivery_fee_upfront`, `seller_photo_retake`. To wire one: read `useVariant(key)` where the versions differ, call `markExposed(key)` where the difference shows, then set `wired: true`.
- Assignment is a hash of experiment id + a random visitor key on the device (web localStorage `katondo.exp.visitor`, app SecureStore), so web, app and API agree without storing assignments. Outside the traffic share, or if anything fails, people see control.
- API `apps/api/src/experiments.ts`: `GET /api/experiments?surface=`, `POST /api/experiments/events` (exposure/conversion; conversions count only after exposure, once per visitor per metric), admin routes under `/api/admin/experiments`. Stored only when activity collection is on in /admin and for the person (`measurementAllowed` in analytics.ts). Visitors stored as an HMAC per experiment (`EXPERIMENT_UNIT_SECRET`, falls back to `ACTIVITY_IP_HASH_SECRET`); rows deleted after 30 days; results frozen in `results_snapshot` when an experiment stops (auto-stop at its end date, every 10 min, advisory lock 727003).
- Stats `apps/api/src/experimentStats.ts`: two-proportion z-test, Bonferroni across variants, 95% ranges, sample size (95%/80%), sample-ratio check (p < 0.001 = broken), plain-English verdict that won't call a winner before the planned sample. Tests in `apps/api/tests/experiments.test.ts`.
- Privacy notice does not yet mention testing different versions of screens; add a sentence under activity measurement (raises the notice version) before starting a real experiment.
