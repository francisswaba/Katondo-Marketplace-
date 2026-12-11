# Staging deployment guide

This repository now has a deployment path for the web storefront on Netlify and the API on Railway. It is intended for a private staging environment and product review, not for taking real orders or processing real payments.

## 1. Create the Railway API and database

1. Create a Railway project from the GitHub repository and use the repository root as the service root. Keep the root `railway.toml` active; it builds and starts only the API workspace.
2. Add a Railway PostgreSQL service. Set the API service's `DATABASE_URL` to the database's private connection URL/reference.
3. Generate a public API domain in Railway. The API listens on Railway's injected `PORT`; `/health` checks database connectivity.
4. Set `CORS_ORIGINS` to the exact Netlify site origin, such as `https://your-staging-site.netlify.app` (no trailing slash). Add a comma-separated list only if there are multiple trusted browser origins.
5. Configure the active market (`DEPLOYMENT_COUNTRY=ZM`, `DEPLOYMENT_COUNTRY_NAME=Zambia`, `DEFAULT_CURRENCY=ZMW`, `DEFAULT_LOCALE=en-ZM`, and `SUPPORTED_LOCALES=en-ZM,en` for the first launch), then configure `AUTH_ISSUER`, `AUTH_AUDIENCE`, and `AUTH_JWKS_URL` before testing protected routes. Do not put secrets in Git or `NEXT_PUBLIC_*` variables.
6. Railway runs database migrations before each deployment through the configured pre-deploy command. Do not run the development seed against production data. For a disposable staging database only, optionally run `npm run db:seed` once after the first migration.

## 2. Create the Netlify website

1. Import the same GitHub repository as a Netlify site and select `apps/web` as the package directory. Keep the base directory at the repository root so npm workspaces and shared contracts can be installed and built.
2. Use the root `netlify.toml`. Its build command compiles shared contracts and the Next.js web workspace; Netlify's Next.js adapter handles the `.next` output.
3. Set `NEXT_PUBLIC_API_URL` to the Railway API's HTTPS origin, for example `https://katondo-api-production.up.railway.app` (no trailing slash), and deploy.
4. Copy the final Netlify site origin into Railway's `CORS_ORIGINS`, then redeploy the API if it changed.

## Required Railway variables

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Railway PostgreSQL private connection URL |
| `CORS_ORIGINS` | Exact Netlify HTTPS site origin(s), comma-separated |
| `DEPLOYMENT_COUNTRY` | ISO two-letter active market; `ZM` for the first launch |
| `DEPLOYMENT_COUNTRY_NAME` | Public country name; `Zambia` for the first launch |
| `DEFAULT_CURRENCY` | ISO currency; `ZMW` for the first launch |
| `DEFAULT_LOCALE` | BCP 47 default locale; `en-ZM` for the first launch |
| `SUPPORTED_LOCALES` | Comma-separated locale choices; `en-ZM,en` for the first launch |
| `AUTH_ISSUER` | Issuer URL for the configured identity provider |
| `AUTH_AUDIENCE` | Expected API audience, e.g. `katondo-api` |
| `AUTH_JWKS_URL` | Provider's public JWKS endpoint |
| `AUTH_ACCOUNT_URL` | Provider's approved HTTPS self-service password, recovery and MFA portal |
| `AUTH_ENABLED` | `true` only after the identity release gate passes |
| `AUTH_DATA_PROCESSING_APPROVED` | `true` only after the approved provider arrangement is recorded |
| `AUTH_REQUIRE_MFA_FOR_STAFF` | `true`; staff tokens must include an MFA authentication-method claim |
| `AUTH_PROVIDER` | `entra` for Microsoft Entra External ID (changes password-reset handling) |
| `AUTH_REQUIRED_SCOPE` | Permission every customer/staff token must carry; `access_as_user` for Entra |
| `AUTH_DEFAULT_ROLE` | Role for customers the provider assigns none to; `buyer` (default) |
| `AUTH_EMAIL_VERIFIED_BY_PROVIDER` | `true` for Entra: it verifies email at sign-up but sends no `email_verified` claim |
| `AUTH_STAFF_MFA_ENFORCED_BY_PROVIDER` | `true` for Entra when a Conditional Access policy requires MFA for staff (tokens carry no `amr`) |
| `SELLER_ONBOARDING_ENABLED` | `true` only for the approved onboarding release |
| `REVIEWS_ENABLED` | `true` (switched on 2026-11-30 with checkout) |
| `MESSAGING_ENABLED` | `false` until sign-in is live; then `true` |
| `SUPPORT_ENABLED` | `false` until sign-in is live and complaint handling is staffed; then `true` |
| `EMAIL_ENABLED` | `true` to send email notifications (off by default) |
| `EMAIL_PROVIDER` | `acs` (Azure Communication Services). `log` only for local testing; it is refused in production |
| `ACS_CONNECTION_STRING` | **Secret.** From the Azure Communication Services resource → Keys. Paste it into Railway yourself |
| `EMAIL_FROM` | Sender address from the connected email domain, e.g. `DoNotReply@<domain>` |
| `EMAIL_REPLY_TO` | Where replies go, e.g. the support inbox (optional) |
| `EMAIL_TEST_TO` | One-off check: sends one test email to this address when the API starts (at most once a day). Remove afterwards |
| `MEDIA_S3_ENDPOINT`, `MEDIA_S3_BUCKET`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`, `MEDIA_S3_REGION` | Photo and video storage. On Railway these are references to the `katondo-media` bucket's credentials (`${{katondo-media.ENDPOINT}}` and so on) |
| `MEDIA_BASE_URL` | Public address of the API's `/media` route, e.g. `https://katondoapi-production.up.railway.app/media` |
| `AUTH_STAFF_AUTH_CONTEXT` | Optional. Entra Conditional Access authentication context ID (e.g. `c1`) that the staff workspace requires; leave unset until the policy exists in Entra |
| `CHECKOUT_ENABLED` | `true` turns on cart, checkout and orders (on since 2026-11-30) |
| `PUBLIC_WEB_URL` | Website address used in email links, e.g. `https://katondo.netlify.app` |
| `PUBLIC_WEB_URL_ALT` | Optional second website address (e.g. `https://katondoweb-production.up.railway.app`). Email buttons keep `PUBLIC_WEB_URL`; each also gets a small "Link not working? Open it here instead" link to the same page at this address. |
| `ACCOUNT_RECOVERY_HOLD_HOURS` | Hours a lost-email recovery waits before staff may approve it (default `72`) |
| `PRIVACY_REQUEST_RESPONSE_DAYS` | Days to answer a personal-data request (default `30`; confirm the legal deadline with counsel) |
| `SELLER_DATA_PROCESSING_APPROVED` | `true` only after the data-processing release gate passes |
| `SELLER_TERMS_VERSION` / `SELLER_TERMS_URL` | Exact published seller terms version and HTTPS URL |
| `PRIVACY_NOTICE_VERSION` / `PRIVACY_NOTICE_URL` | Exact published privacy notice version and HTTPS URL |
| `ACTIVITY_IP_HASH_SECRET` | Long random secret required before enabling technical-context collection |
| `EXPERIMENT_UNIT_SECRET` | Optional. Long random secret for hashing A/B experiment visitors; falls back to `ACTIVITY_IP_HASH_SECRET`. Don't change it while an experiment runs (visitors would be counted twice). |

`PORT` is supplied by Railway. `API_PORT` is only a local-development fallback. The public web build also needs `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AUTH_AUTHORITY`, `NEXT_PUBLIC_AUTH_CLIENT_ID`, `NEXT_PUBLIC_AUTH_ACCOUNT_URL`, and the registered callback/logout URLs set in Netlify. `AUTH_ACCOUNT_URL` and `NEXT_PUBLIC_AUTH_ACCOUNT_URL` must identify the same provider-controlled HTTPS self-service account page where human users can update passwords, recovery methods, MFA and verified contact details. Register `https://<site>/auth/callback` as the OIDC callback and `https://<site>/sell` as the post-logout URL. Public OIDC client settings are not client secrets; never place a confidential client secret in a `NEXT_PUBLIC_*` variable.

## Staff and AI access

Employees open `/admin` and use the same OIDC callback. The provider must issue server-managed staff roles; bootstrap the first `super_administrator` in the identity provider, never through a public registration flow. Require verified work contact details and MFA. Other supported roles are `administrator`, `seller_reviewer`, `customer_support`, `finance_operator`, `fulfilment_operator`, `platform_operator`, and `auditor`.

All human users open `/account` to manage Katondo preferences and follow the provider's secure account-management link for password, recovery, MFA and contact changes. Katondo must never receive or store current or replacement passwords. AI agents have no personal account page; rotate their confidential credentials in the identity provider or secret manager.

AI agents use separate confidential machine clients. Their tokens must carry `service_agent` and a `client_id` or `azp` matching an active record created by a top administrator in Katondo. Do not put machine client secrets in Netlify, source code, logs, or the agent registry. See `docs/operations/STAFF_AND_AGENT_ACCESS.md`.

Activity collection starts disabled in migration `004_staff_agents_activity.sql`. If technical context is approved, set a long random `ACTIVITY_IP_HASH_SECRET` in Railway before enabling that option. Enabling any category requires the documented purpose, lawful basis, notice, retention and hosting approval for the exact events collected.

Migrations `006_release_controls.sql` and `007_country_configuration.sql` create the fail-closed, country-scoped release register. A top administrator records the external approving authority, evidence reference, optional expiry and notes in `/admin`; an auditor can inspect the result. This record does not replace counsel, regulator, security or vendor approval. Seller onboarding opens only when every release record for the active country is effective and all environment checks pass. Revoking any record closes new applications immediately.

## Current staging limitations

- The web storefront, catalogue API, and gated seller sign-in/application flow are implemented. The seller flow remains closed until an approved OIDC provider, published policies, data-processing approval flags, and migration are configured.
- Payment, payout, seller verification provider, delivery, media storage, and livestream integrations are not implemented. Do not collect real money or promise real fulfilment.
- The current product listing media fields are not connected to uploads or object storage.
- The dependency audit has 5 high advisories, all in Expo SDK 58's mobile CLI/code-signing toolchain; see `SECURITY.md`. The compatible API runtime fix was applied. Native build/signing still needs its own security gate.
- Complete a controlled staging smoke test after deployment: `/health`, `/api/catalogue`, web catalogue rendering, CORS from the deployed site, and one deploy with a schema migration. Seed data is demo-only.

## Seller onboarding readiness

Use `docs/compliance/SELLER_ONBOARDING_RELEASE.md` for the approval-to-launch sequence and release checks.

The API provides authenticated seller-application and administrator-review endpoints. Applications are deliberately disabled unless all of these Railway variables are reviewed and configured: `SELLER_ONBOARDING_ENABLED=true`, `SELLER_DATA_PROCESSING_APPROVED=true`, `SELLER_TERMS_VERSION`, and `PRIVACY_NOTICE_VERSION`. Do not enable data processing approval until qualified Zambian privacy counsel and the Data Protection Commission have confirmed Katondo's registration, hosting/data-location, cross-border transfer, notice, and retention requirements. The starter form stores only legal name, storefront name, seller type, city, optional business registration number, accepted policy versions, and account contact claims marked verified by the identity provider. It does not collect identity-document images, financial account details, or proof-of-address documents.

The identity provider is not selected. Signed JWTs must use a Zambian-approved provider/hosting arrangement and issue `sub`, an email or phone claim plus its corresponding `email_verified` or `phone_number_verified` claim, and only server-assigned roles. The administrator role must only be granted to trusted staff. Authenticated API routes remain disabled unless `AUTH_ENABLED=true` and `AUTH_DATA_PROCESSING_APPROVED=true`, as well as issuer/audience/JWKS values. Reviewers can move applications into review or reject them; this starter flow cannot mark a seller verified. A verified seller state must not be used as a substitute for provider-backed KYC, PACRA checks, or legal approval where those are required. Existing listings and authentication-provider configuration must be reviewed before enabling seller selling permissions.

See `docs/compliance/ZAMBIA_DATA_PROTECTION_READINESS.md` for the data map. The owner reported on 2026-11-27 that Katondo is registered with the Data Protection Commissioner (reference in the privacy notice) and that the authorisation covers storage outside Zambia (Railway in the Netherlands, Entra in Europe). Legal documents (privacy notice and seller terms `2026-12-04`, terms of use `2026-12-01`) are in `docs/legal` and shown at `/privacy`, `/terms` and `/seller-terms`. Set `PRIVACY_NOTICE_VERSION=2026-12-04`, `PRIVACY_NOTICE_URL=<site>/privacy`, `SELLER_TERMS_VERSION=2026-12-04`, `SELLER_TERMS_URL=<site>/seller-terms`. When a document changes, raise its version; signed-in people are asked to accept the new privacy notice and terms on their next visit. Everyone must be 18 or over.

The application is country-configurable; see `docs/architecture/COUNTRY_CONFIGURATION.md`. Zambia's requirements apply to the Zambia environment and remain mandatory for the first launch. Every later country requires its own environment, providers, policies, and release approvals.

## Hosting split

Use Netlify for the Next.js web storefront and Railway for the long-running Express API and PostgreSQL. Deploy iOS/Android separately through Expo's native build and app-store release workflow; hosting these web services does not publish mobile apps.

## Reviews

Buyers and sellers can review each other once per completed order, within 14 days of completion (migration `009_orders_reviews.sql`, `apps/api/src/reviews.ts`). Each review stays hidden until the other side has reviewed or the window has closed. A seller can reply publicly once to a buyer's review. Staff with the administrator, super administrator or customer support role can hide and restore reviews from the staff workspace; every change is written to `audit_events` with a reason.

Reviews are switched off with `REVIEWS_ENABLED=false` until checkout creates orders. While off, the public shop endpoint reports `enabled: false` and the web app shows no ratings. Buyer ratings (sellers' reviews of buyers) are shown only to sellers with an order from that buyer, never publicly. Confirm this with privacy counsel before switching on.

## Messaging

Buyers message a seller from a listing (one conversation per buyer per listing; migration `010_messaging.sql`, `apps/api/src/messaging.ts`, web `/messages`). Phone numbers and emails are never shown by Katondo; if someone types one, or a link, or asks for payment outside Katondo (mobile money, bank transfer, deposits), the message is still delivered but the recipient sees a safety warning. Either side can block the other or report the conversation. Sending is rate-limited (30 messages per 10 minutes, 20 new conversations per day).

Staff with the administrator, super administrator or customer support role see reported conversations in the staff workspace. The report list shows no message text; opening a reported conversation, removing a message and resolving a report are each written to `audit_events`. Message text is never copied into the activity ledger.

Messaging is switched off with `MESSAGING_ENABLED=false` until sign-in is live. `GET /api/features` tells the web and mobile apps which optional features are on. Decide a message retention period with privacy counsel before switching on.

## Help and complaints

People open a request from `/help` (signed in) or report a listing, shop or review from its Report link. Each request gets a reference such as `KT-2026-00001`, a status (received, being looked at, waiting for your reply, resolved), and a two-way conversation with staff (`migration 011_support_cases.sql`, `apps/api/src/support.ts`). Personal-data requests can also be sent from `/help/privacy` without an account; that form is rate-limited in memory (addresses are never stored) and has a hidden field to catch bots. Replies to people without an account are recorded on the case but must be sent by email until email notifications exist.

Target times by priority: urgent (scam or banned-item reports) first reply in 4 hours, decision in 2 days; high (order problems, other reports, privacy) 24 hours and 5 days; normal 48 hours and 10 days. Privacy requests use `PRIVACY_REQUEST_RESPONSE_DAYS`. The staff queue puts overdue cases first. Staff can reply, add internal notes, assign, change priority with a reason, decide, and reopen; each action is written to `audit_events` and shown in the case history. Staff can't handle their own request. A requester can ask once, within 30 days, for a decision to be looked at again; the original decision-maker can't handle that second look.

Switched off with `SUPPORT_ENABLED=false` until sign-in is live and someone is assigned to answer requests. Before switching on: confirm response deadlines (consumer protection and data protection) with counsel, decide how to verify identity for privacy requests, and set up email so people without an account get replies.

## Sign-in with Microsoft Entra External ID

Tenant `c43c8626-8450-43f8-9448-f6480da89b89` (external tenant "katondo", billed through the PMCS subscription). App registrations: `katondo-api` (`1d5c628b-8e5b-41a0-b586-1ab76ebda581`, exposes `access_as_user`, defines the app roles, access token version 2), `katondo-web` (`7121f258-85d9-4d20-aa92-f5532142f568`, single-page app) and `katondo-app` (`04b0ef17-8aea-4cd5-b300-51f103d8409f`, mobile, redirect `com.katondo.marketplace://auth`). These IDs are public identifiers, not secrets. User flow `signup_signin` (email with password; Google; Facebook in development mode).

| Where | Variable | Value |
|---|---|---|
| Railway API | `AUTH_PROVIDER` | `entra` |
| Railway API | `AUTH_ISSUER` | `https://c43c8626-8450-43f8-9448-f6480da89b89.ciamlogin.com/c43c8626-8450-43f8-9448-f6480da89b89/v2.0` |
| Railway API | `AUTH_JWKS_URL` | `https://c43c8626-8450-43f8-9448-f6480da89b89.ciamlogin.com/c43c8626-8450-43f8-9448-f6480da89b89/discovery/v2.0/keys` |
| Railway API | `AUTH_AUDIENCE` | `1d5c628b-8e5b-41a0-b586-1ab76ebda581` |
| Railway API | `AUTH_REQUIRED_SCOPE` | `access_as_user` |
| Railway API | `AUTH_EMAIL_VERIFIED_BY_PROVIDER`, `AUTH_REQUIRE_MFA_FOR_STAFF`, `AUTH_STAFF_MFA_ENFORCED_BY_PROVIDER` | `true` |
| Netlify | `NEXT_PUBLIC_AUTH_PROVIDER` | `entra` |
| Netlify | `NEXT_PUBLIC_AUTH_AUTHORITY` | `https://c43c8626-8450-43f8-9448-f6480da89b89.ciamlogin.com/c43c8626-8450-43f8-9448-f6480da89b89/v2.0` |
| Netlify | `NEXT_PUBLIC_AUTH_CLIENT_ID` | `7121f258-85d9-4d20-aa92-f5532142f568` |
| Netlify | `NEXT_PUBLIC_AUTH_SCOPE` | `openid profile email offline_access api://1d5c628b-8e5b-41a0-b586-1ab76ebda581/access_as_user` |
| Netlify | `NEXT_PUBLIC_AUTH_ENABLED` | `false` until the data-protection approval; the website offers no sign-in while false |

`AUTH_ENABLED` and `AUTH_DATA_PROCESSING_APPROVED` stay `false` until Zambia's data protection office approves storing sign-in data with Microsoft (EMEA). Sellers' roles come from Katondo's database (a verified seller record), not from Entra; staff roles are assigned in Entra under Enterprise applications → katondo-api → Users and groups. In katondo-api → Token configuration, add the optional claim `email` to the access token so the API receives the customer's email.

## Closing accounts, lost-email recovery and staff numbers

**Closing an account** (`/account`, migration `012_account_lifecycle_staff_ids.sql`, `apps/api/src/account.ts`): the person types CLOSE; open orders block it; staff accounts can't be closed this way. The account, shop and listings are hidden at once and every other API route answers `account_pending_deletion`. Signing in within 30 days and choosing **Restore my account** brings everything back. The API checks every 6 hours for accounts past 30 days and anonymises them (contact details, preferences, blocks, sent message text removed; shop renamed "Closed shop", listings removed; orders, payments and help cases kept), then opens a help case asking staff to delete the person's sign-in account in Entra by its object ID.

**Lost email** (`/help/recover`, no sign-in): creates an `account_recovery` help case. Staff see the matching Katondo account, the hold (no approval for `ACCOUNT_RECOVERY_HOLD_HOURS`, default 72) and step-by-step guidance. One staff member records how they checked identity; a different staff member must approve or decline (enforced in the API and the database). After approving, staff change the person's sign-in email in Entra (Users → the person → edit), and the person sets a new password with **Forgot password?**. Recovery of a staff account must be handled by a top administrator. Email notifications don't exist yet, so staff contact the person by email themselves.

**Staff numbers**: every staff record gets a random number with a check character, such as `S-7QM4-R9K` (no 0, 1, I, L, O or U; a mistyped character is caught before lookup), shown with their first name on replies to customers ("Mwila, S-7QM4-R9K, Katondo") and in case histories. Top administrators set job title and department in the staff directory. Anyone can check a number at `/help/check-staff`; only first name and job title of active staff are shown. Recommended: copy each staff number into the Entra user's **Employee ID** field so the two match.

## Email notifications

Code: `apps/api/src/email.ts`, migration `015_email_outbox.sql`. Emails are queued in `email_outbox` and sent every 20 seconds by the API through Azure Communication Services, with retries (after 1, 5, 15, 60 and 180 minutes, then marked failed). Open tracking is switched off. Sent rows are deleted after 30 days, failed ones after 90; a closed account's rows are deleted when it is anonymised. Nothing is queued while `EMAIL_ENABLED` is off.

Emails sent: help-request replies and decisions (people without an account get the full text, signed-in people get a link); confirmation of personal-data and account-recovery requests; a warning to the old address on an account when someone asks to recover it; new messages (no message text, at most one per conversation every 30 minutes, can be switched off under Account settings → Message emails); account closing and restored; seller application received and declined.

Setup in Azure (PMCS subscription): create an **Email Communication Services** resource and add a domain (the free Azure-managed domain for testing; your own domain with its DNS records for launch), create a **Communication Services** resource and connect the domain to it, then copy its connection string into Railway as `ACS_CONNECTION_STRING`.

Current setup (2026-11-27): Azure-managed domain, sender `DoNotReply@738dd467-8d3f-4d88-b0cb-1cbdb0e84509.azurecomm.net` (Europe). Move to an own domain before launch.

## Photos and videos

Code: `apps/api/src/media.ts`, migration `016_media_uploads.sql`, web `apps/web/app/sell/studio/MediaUploader.tsx`. Storage: Railway bucket `katondo-media` (Amsterdam, private). Sellers who have applied (any status except declined or suspended) upload through `POST /api/seller/media`:
- **Photos** (JPEG, PNG, WebP; HEIC is converted to JPEG in the browser where it can be read; up to 15 MB) are turned upright, shrunk to at most 1600 px, saved as WebP with a 480 px thumbnail, and stripped of hidden details such as GPS location. The browser also shrinks large photos before sending, to save the seller's data.
- **Videos** (MP4, MOV, WebM, up to 60 MB) are stored as sent; their location details are not removed, and the upload screen says so.
- Up to 10 photos and 1 video per listing, 200 uploads per seller per day.

Files are shown through `GET /media/<key>`, which redirects to a signed link valid for an hour, so the bucket stays private and viewing costs nothing extra (Railway bucket downloads are free). Uploads not used on a listing within a day are deleted hourly; files removed from a listing are deleted when it's saved; a closed account's files are deleted when it's anonymised. Live streaming is separate and not built yet (see the live-streaming comparison sheet).

## Staff access

Code: `apps/api/src/staffAccess.ts`, migration `017_staff_access.sql`, web `apps/web/app/admin/StaffAccessPanel.tsx`. A top administrator adds people in /admin → Staff access by email and roles (administrator, seller reviewer, customer support, finance, delivery, platform operations, auditor); the person signs in with that email (verified by Entra) and gets the roles at once; changes and removals apply on their next request. Every change is audited and emailed. **Super administrator is only given in Entra** (katondo-api → Users and groups). Roles from Entra still work; a person's roles are Entra's plus Katondo's. Nobody can change their own access.

Two-step sign-in for the staff workspace: create an authentication context in Entra (Conditional Access → Authentication contexts, e.g. `c1`), a Conditional Access policy for All users targeting that authentication context that requires multifactor authentication, then set `AUTH_STAFF_AUTH_CONTEXT=c1` on Railway. The staff workspace then sends staff back through Entra for the second step; customers and staff browsing the shop are unaffected.

## Cart, checkout and orders

Code: `apps/api/src/orders.ts`, migration `018_cart_checkout_orders.sql`, web `/cart`, `/checkout`, `/orders`, `/orders/[orderId]`, `/sell/orders`, staff `admin/OrdersPanel.tsx`. Switched on by `CHECKOUT_ENABLED=true`.

- Signed-in buyers add items to a cart (server-side, up to 50 lines). Checkout makes **one order per seller** (random reference with a check character, e.g. `KO-7QM4-R9KX`), with the items in `order_items`.
- Each order is collected from the seller (free) or delivered by the seller if they've set delivery in /sell/orders (one area, fee and delivery time per seller; the fee is added once per order). Katondo-managed delivery isn't built yet.
- Payment is **direct**: the buyer pays the seller in cash or mobile money on collection or delivery, and confirms they understand this at checkout (matching the terms of use). Paying through Katondo comes with a payment provider; don't describe it as escrow.
- Stock is taken when an order is placed and put back if it's cancelled. Orders: waiting for the seller → confirmed → ready to collect or on its way → complete; or cancelled with a reason. Buyers can cancel until the seller marks it ready or sends it; sellers until it's complete. Orders not confirmed within 3 days are cancelled automatically (hourly check).
- Emails go out at every step (not optional). Completed orders open reviews when `REVIEWS_ENABLED` is on. Staff can find orders by reference, buyer email or shop name.


## Saved items, listing management and history (migration 019)

- Migration `019_categories_order_refs_saved.sql` runs in the pre-deploy step. It inserts the 15 standard categories (safe to re-run), switches order references to random `KO-XXXX-XXXX` codes and rewrites old ones, and adds saved items and followed shops.
- Buyers save items and follow shops (`/saved`). They're emailed when a saved item drops in price or comes back in stock, unless they turn off "Saved item emails" in account settings.
- Sellers manage listings at `/sell/listings`: price, stock, hide/show, remove. Stock 0 hides an item from browsing.
- Buyers' purchase history is on `/orders`; sellers' sales summary, history and CSV download are on `/sell/orders`.
- Not built yet: emails to followers when a followed shop lists something new; favouriting buyers.

## Phone app

Built with Expo (`apps/mobile`); see its README. Before the first build, in Entra (katondo tenant → App registrations → katondo-app):

- Authentication: a "Mobile and desktop applications" platform with the redirect URI `com.katondo.marketplace://auth`, and "Allow public client flows" on.
- API permissions: `katondo-api` → `access_as_user` (delegated), with admin consent granted.
- Enterprise applications → katondo-app → Users and groups is not needed for customers; staff roles come from the katondo-api app as on the web.

Then `npx eas build -p android --profile preview` makes an installable test APK. Store builds use the `production` profile. The Railway services `@katondo/mobile` and `@katondo/web` are not used.

## Auctions, notifications, payments and live video (migrations 020 and 021)

Everything below is off until its switch is set on the Railway API service. Turn them on one at a time.

| Variable | What it does |
| --- | --- |
| `AUCTIONS_ENABLED` | `true` turns on live auctions (no outside company needed) |
| `PUSH_ENABLED` | `true` sends notifications to phones and browsers. The in-app notification list works either way |
| `EXPO_ACCESS_TOKEN` | Secret, optional: only if "enhanced push security" is on in the Expo project |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional. Without them the server makes its own browser-push key pair once and keeps it in `server_keys` |
| `PAYMENTS_ENABLED` | `true` lets buyers pay through Katondo by mobile money (needs the Lenco or pawaPay key) |
| `PAYMENTS_PROVIDER` | `lenco` (default when `LENCO_API_TOKEN` is set) or `pawapay` |
| `LENCO_API_TOKEN` | Secret, from Lenco. Paste it into Railway yourself |
| `LENCO_ACCOUNT_ID` | The Lenco account payouts and refunds are paid from. With the token set and this empty, the API log lists your account IDs at start-up |
| `LENCO_PUBLIC_KEY` | Lenco's *public* key (not secret). Setting it switches on **Visa/Mastercard** at checkout alongside mobile money. Cards need Lenco; pawaPay is mobile money only. Card details are typed into Lenco's own form, never into Katondo. Card refunds are sent by staff from the Lenco dashboard, then confirmed in /admin → Payments |
| `LENCO_WIDGET_URL` | Only for testing; defaults to Lenco's live card form (`pay.lenco.co`), or the sandbox one when `LENCO_BASE_URL` is a sandbox |
| `LENCO_BASE_URL` | Only for Lenco's test environment; defaults to `https://api.lenco.co/access/v2` |
| `PAWAPAY_API_TOKEN` | Secret, from the pawaPay dashboard. Paste it into Railway yourself |
| `PAWAPAY_ENV` | `sandbox` (default) or `production` |
| `PAYMENTS_COMMISSION_PERCENT` | Katondo's commission on the items' price (default 0, at most 30) |
| `PAYMENT_WINDOW_MINUTES` | How long a buyer has to pay before the order is cancelled (default 120) |
| `PAYOUTS_ENABLED` | `true` sends sellers their money. Until then payouts wait "on hold" and finance staff can see them |
| `LIVE_ENABLED` | `true` turns on live video (needs the keys of at least one provider below) |
| `LIVE_PROVIDER` | Optional. `mux` (default), `cloudflare` or `livekit`: the provider used until staff choose one in /admin → Live video |
| `RATE_LIMIT_PER_MINUTE` / `RATE_LIMIT_WRITES_PER_MINUTE` | Optional. Requests per address per minute for reads (default 600) and for changes (default 120); `RATE_LIMIT_ENABLED=false` turns the limits off. Health checks and webhooks are never limited |
| `CACHE_SECONDS` | Optional. How long browse and listing data is reused (default 30; `0` turns it off). Any successful change clears it |
| `SELLER_CODE_SECRET` | Secret that keys the seller confirmation-code hash (falls back to the database URL if unset) |
| `SELLER_REVIEW_ALERT_EMAILS` | Comma-separated emails that get the in-review alerts and the daily 24-hour digest, in addition to staff reviewers |
| `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` | Secret, from Mux → Settings → Access tokens (Mux Video: read and write). Live streams need a card on the Mux account (the free plan refuses them) |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_TOKEN`, `CLOUDFLARE_STREAM_CODE` | Cloudflare Stream. Token (secret) needs Stream: Edit; the code is the `customer-xxxx` part of Stream playback addresses. Stream needs a paid plan or storage purchase |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit Cloud project (URL like `wss://yourproject.livekit.cloud`; secret is the API secret). No recordings |

**Live video providers (migration 031).** /admin → Live video (top administrators and administrators change it; platform operators and auditors can view) picks the provider for *new* sessions. A provider can be chosen only when its keys are set. Each session records its provider, so switching never ends an open session or loses a recording. Keys stay in Railway. Mux and Cloudflare also allow sellers to send the video on to YouTube, Facebook or TikTok (off until staff allow it in the same screen; viewers there cannot bid). Cloudflare and LiveKit let sellers go live from a web page; LiveKit viewers watch in the browser player (the phone app opens the website for them). Mux, Cloudflare and LiveKit are processors for live video: name each one in the privacy notice before it is used by real sellers.

**Lenco setup.** In the Lenco dashboard set the webhook URL to `https://katondoapi-production.up.railway.app/api/payments/lenco/webhook`. Webhooks must carry Lenco's `X-Lenco-Signature` (HMAC-SHA512 keyed with the SHA-256 of the API token); the server also looks each payment up with Lenco before acting, and checks pending payments every 30 seconds. Lenco has no refund call, so refunds are sent as a transfer back to the number the buyer paid from. Keep enough money in the Lenco account for payouts and refunds.

**pawaPay setup (alternative).** In the pawaPay dashboard set the callback URL for deposits, payouts and refunds to `https://katondoapi-production.up.railway.app/api/payments/pawapay/callback`. The server never trusts a callback: it looks each payment up with pawaPay before acting. It also checks pending payments every 30 seconds, so payments complete even if callbacks fail.

**Money flow.** One payment per checkout. Orders wait as "Waiting for payment" and reach the seller only once paid. Katondo holds the money until the buyer marks the order received (or 5 days after hand-over with no open complaint), then pays the seller less commission. Cancelling a paid order refunds it automatically. A refund after the seller has been paid needs the money recovered from the seller first. Never call this "escrow" in public text.

**Before switching payments or live video on for the public**, the privacy notice and terms must be updated and their versions raised: name Lenco (payments), Mux (live video), and Expo / Google / Apple (push notifications) as processors, and add terms for holding payments, refunds, commission, payouts and auctions (a winning bid is a promise to buy). Ask your lawyer whether holding buyers' money before paying sellers needs Bank of Zambia approval; keep `PAYOUTS_ENABLED` off until that's settled.

**Phone app.** Push notifications on Android need Firebase Cloud Messaging credentials uploaded to the Expo project (`npx eas credentials`), and `npx eas init` writes the Expo project ID into `app.json`, which the app uses to get push tokens.

## Delivery partners (migration 029, `DELIVERY_ENABLED`)

A separate driver and dispatch app (`apps/delivery`, Next.js, installable on a phone) that uses the same API and database. Off until `DELIVERY_ENABLED=true` on Railway; nothing in checkout changes, and the marketplace only hands over an order.

- **How it works:** dispatch staff (roles fulfilment_operator, platform_operator, administrator, super_administrator) add drivers by email at `/dispatch`, create a job from an order reference (or jobs appear by themselves for orders with fulfilment `platform_delivery` once the seller confirms them; checkout doesn't offer that option yet), and give it to a driver, or drivers on duty take open jobs themselves. The driver accepts, picks up (order becomes "dispatched"), then delivers with the buyer's 6-digit code and a photo (order becomes "completed"). Five wrong codes lock the job until staff unlock it.
- **Delivery code:** never stored; worked out from the job id with `DELIVERY_CODE_SECRET` (falls back to `SELLER_CODE_SECRET`, then the database URL). Buyers read it from `GET /api/orders/:orderId/delivery` (the order page doesn't show it yet).
- **Cash and pay:** cash-on-delivery amounts are tracked per driver (cash held = collected minus handed in); driver pay is tracked as earned minus paid. Recording cash received or a payment is limited to finance_operator, administrator and super_administrator.
- **Photos:** private in the media bucket under `delivery/<job>/proof.webp`, re-encoded without GPS, shown to staff through a 15-minute link.
- **Variables (Railway):** `DELIVERY_ENABLED`, `DELIVERY_CODE_SECRET` (set a long random value), `DELIVERY_DRIVER_SHARE_PERCENT` (default 80 of the delivery fee), `DELIVERY_PHOTO_REQUIRED` (default true), `DELIVERY_AUTO_JOBS` (default true).
- **Hosting the app (not done yet):** create a second Netlify site from the same repo, base directory repo root, build command `npm run build:delivery`, publish `apps/delivery/.next`. Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AUTH_ENABLED`, `NEXT_PUBLIC_AUTH_AUTHORITY`, `NEXT_PUBLIC_AUTH_CLIENT_ID`, `NEXT_PUBLIC_AUTH_SCOPE` as for the website. In Entra, add `https://<delivery-site>/auth/callback` as a redirect URI on the web app registration, add the site to `CORS_ORIGINS` on Railway, and the driver sign-in works with the same Entra accounts.
- **Sellers' pickup place:** sellers save it under Sales → "Where goods are collected from" (web and app): address, phone, optional map pin and landmark. If it's missing, dispatch types it when creating a job.
- **Pins and maps (migration 030):** no keys or variables. Web map tiles come from OpenFreeMap; the phone app loads MapLibre from unpkg inside a WebView. Both need the phone app to be rebuilt (expo-location, react-native-webview). The privacy notice 2026-12-09 describes this; set `PRIVACY_NOTICE_VERSION=2026-12-09` in Railway when you deploy it.

## Analytics capture and delivery geography

Migration `022_analytics_events_places.sql`, code in `apps/api/src/analytics.ts`.

**No new environment variables.** The feature reuses `ACTIVITY_IP_HASH_SECRET` (already set) to derive the daily rotating pseudonym for signed-out visitors. If it is unset, a fixed fallback is used, which still prevents a key from being reversed but makes it less distinct — set it in Railway if it is not already there.

### What switches it on

Nothing records until a top administrator turns collection on in **/admin → Activity**:

| Setting | Governs |
|---|---|
| `collect_buyer_activity` | `search.performed`, `search.zero_results`, `listing.viewed`, `cart.*`, `checkout.started`, `catalogue.browsed`, `shop.viewed`, `app.screen_viewed` |
| `collect_seller_activity` | `seller.*` events |

Both are off by default. The settings are cached for 30 seconds, so a change takes effect within half a minute. Retention for `analytics.events` is fixed at 30 days in code, matching what the privacy notice tells people about optional activity; it is not configurable, deliberately.

### Search

`GET /api/catalogue?q=<term>&type=<productType>&s=<sessionKey>` now searches server-side across title, description, seller name and category name. The term is normalised (lower case, punctuation stripped, simple plural trimmed) and every word must appear, so "phones" matches a phone and "samsung galaxy" matches in either order.

The website never serves a search from the Next.js cache (`lib/catalogue.ts`), because a cached answer is a search the API never counts.

### Places

`GET /api/places` returns Zambia's 10 provinces and 116 districts, cached for a day. Seeded by migration 022 from the 2018 district reorganisation. The table carries `is_active` and `effective_from`, so a future boundary change adds rows rather than rewriting history.

Delivery orders now require `deliveryPlaceId` at checkout. The street and area stay in free text beside it (`orders.delivery_line`), so nothing the seller needs is lost. Existing orders are **not** backfilled: parsing free-text addresses into districts is unreliable, and a wrong district is worse than no district. Geography reporting starts from the day this shipped.

### Still to do

- One sentence in `docs/legal/PRIVACY_NOTICE.md` saying that statistics which identify nobody are kept indefinitely, plus a version bump. The owner's call.
- The nightly rollup into `fact_daily_*` tables. The raw store and the retention job exist; the aggregation does not yet.
