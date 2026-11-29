# Google Play Store Publication Guide — Sainik Canteen Barharia

## 1. App Identity
- **App Name**: Sainik Canteen
- **Business Name**: Sainik Canteen Barharia
- **Tagline**: Your Local Store, Delivered to Your Door.
- **Primary Location**: Barharia, Siwan, Bihar, India (841232)
- **Package ID (Recommended for TWA/AAB)**: `in.sainikcanteen.barharia`

## 2. Trusted Web Activity (TWA) to Android App Bundle (AAB)
Once deployed on your production HTTPS domain (or Firebase Hosting), wrap the verified PWA into a signed Android App Bundle (`.aab`) using Google's official **Bubblewrap CLI**:

```bash
npm install -g @bubblewrap/cli
bubblewrap init --manifest=https://your-production-domain.com/manifest.webmanifest
bubblewrap build
```

1. Host the generated Digital Asset Links file at `https://your-production-domain.com/.well-known/assetlinks.json` using the SHA-256 fingerprint from your Play App Signing keystore so Android launches Sainik Canteen in full standalone mode without browser URL bars.
2. Output file `app-release-bundle.aab` is ready to upload to Google Play Console (Internal Testing -> Closed Testing -> Production).

## 3. Store Listing Assets & Disclosures
- **App Icon**: `512x512` (`public/pwa-512x512.png`) + Maskable adaptive icon (`public/pwa-maskable-512x512.png`).
- **Privacy Policy URL**: `/privacy-policy.html` (hosted at `https://your-production-domain.com/privacy-policy.html`).
- **Data Safety Declarations**:
  - Account info (Name, Email): Collected for authentication and order ownership.
  - Contact & Location (Phone number, Barharia street address, Landmark): Collected solely for order fulfillment; isolated in Firestore private subcollections and accessible only to the assigned delivery boy, customer, and admin.
  - App Activity (Order history, cart items): Encrypted in transit via TLS; stored in Cloud Firestore.
- **Permission Disclosures**:
  - `POST_NOTIFICATIONS` (Android 13+): Optional, used for order confirmation, delivery partner broadcast alerts, and live status updates.
  - `RECORD_AUDIO` (Optional): Requested only when the user explicitly taps Voice Search or starts a Live Voice Store Assistant session.
  - `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` (Foreground Only, Strictly Limited):
    - **Customers**: Requested ONLY when a customer explicitly taps **"Use Current GPS"** inside Address Selection / Checkout to drop an optional doorstep delivery pin (manual address entry always works without location permission).
    - **Delivery Partners**: Requested ONLY while an assigned order is actively in **`Out for Delivery`** status to share real-time delivery progress with that order's customer. Location tracking is strictly OFF while Offline, Online without orders, Accepted, Preparing, or Picked Up, and shuts down automatically the instant the order is marked `Delivered`, `Cancelled`, or reassigned. No background or 24/7 location tracking is used.

## 4. Production Release Readiness Checklist
- [ ] Replace any demo Google Maps API key with a billing-enabled, HTTP-referrer-restricted production Maps API key.
- [ ] Review and deploy hardened `firestore.rules` and `storage.rules` in Firebase Console.
- [ ] Optionally deploy `functions/src/index.ts` on Firebase Blaze plan for background FCM push notifications when the app is closed.
- [ ] Complete Google Play Console closed testing (12 testers / 14 days for personal developer accounts) and submit signed `.aab` for Play Store review.

