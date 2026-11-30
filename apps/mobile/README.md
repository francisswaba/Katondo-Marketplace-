# Katondo mobile app

The Expo Router app for iOS and Android. It does everything the website does for buyers and sellers, using the same API:

- browse, search and filter; item and shop pages; save items and follow shops
- sign-in with Katondo’s Entra External ID tenant (the `katondo-app` registration), tokens kept in the phone’s secure storage
- cart, checkout (pay the seller directly), orders, order steps, reviews
- messages with sellers, including report and block
- help and complaints: new requests, replies, second looks
- selling: apply, listing studio with photos and video from the library or camera, manage listings (price, stock, hide, show, remove), sales with history and a CSV you can share, delivery settings
- settings: emails, phone notifications, appearance, closing and restoring the account
- live auctions (bid, watch the clock, start an auction from your listings), live video (watch with the pinned auction beside it; sellers stream with Larix Broadcaster), paying by mobile money, seller payouts, the notification list and push notifications

Staff tools, the privacy request form for people without an account, account recovery and the staff-number check open the website inside the app.

## Run it

Copy `.env.example` to `.env` and set the addresses. Start with `npm run dev:mobile` from the repository root. Sign-in needs a development build (not Expo Go), because Entra only returns to the registered `com.katondo.marketplace://auth` address.

`npm run build --workspace @katondo/mobile` checks that the iOS and Android bundles build.

## Build for phones (EAS)

`eas.json` has two profiles, both pointed at the live API and sign-in:

- `preview`: an Android APK you can install directly for testing (`npx eas build -p android --profile preview`)
- `production`: store builds (`npx eas build -p all --profile production`), then `npx eas submit`

This needs an Expo account, and for the stores a Google Play developer account and an Apple Developer account.
