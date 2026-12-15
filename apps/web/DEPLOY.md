# Backspace Deploy — Environment Variables

Single source of truth for env vars `apps/web` needs to run end-to-end on Railway. Grouped by subsystem; keep it in sync when you add a new var anywhere in `apps/web/src` or `packages/`.

> **Server-only** vars must NOT have the `NEXT_PUBLIC_` prefix. Anything with that prefix is baked into client bundles and visible in the browser — never put a secret there.

## Database

| Var | Notes |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. Railway-managed; same value lives in `packages/db/.env` for local migrations. |

## Backspace sign-in (first-party)

Backspace runs its own auth (`packages/auth`, routes under `pages/api/auth/`): Sign in with Apple, Google, and emailed 6-digit codes, issuing ES256 access tokens (15 min) and rotating refresh tokens (30 days, sliding). Public keys are served at `GET /api/auth/jwks`.

| Var | Notes |
| --- | --- |
| `AUTH_JWT_PRIVATE_KEY` | **Server-only. Required in production** (auth endpoints answer 503 without it). EC P-256 private key, PKCS8 PEM (literal `\n` accepted) or base64 of the PEM. Generate: `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out auth.pem` then `base64 -w0 auth.pem`. Outside production an ephemeral key is generated with a warning. Rotating it signs everyone out. |
| `AUTH_JWT_KID` | Key id published in the JWKS (e.g. `bs-2026-12`). Optional; derived from the key when unset. |
| `AUTH_OTP_PEPPER` | **Server-only.** Optional secret mixed into the stored email-code hashes (`openssl rand -hex 32`). Derived from the JWT key when unset. |
| `RESEND_API_KEY` | **Server-only. Required in production for email codes** (`/api/auth/email/start` answers 503 without it; the code is never logged in production). Outside production, codes are printed to the server log instead. |
| `EMAIL_FROM` | Sender, default `Backspace <login@backspace.to>`. The domain must be verified in Resend. |
| `APPLE_BUNDLE_ID` | Accepted Apple `aud` for the iOS app, default `to.backspace.app`. |
| `APPLE_WEB_SERVICE_ID` | Apple Services ID used by Sign in with Apple on the web (also accepted as `aud`). |
| `GOOGLE_CLIENT_IDS` | Comma-separated accepted Google `aud` values: the web client ID (used by both the website and the native SDK's `webClientId`) and the iOS client ID. Google sign-in answers 503 when empty. |
| `TRUST_PROXY` | Set on web and admin. Defaults to true in production and false elsewhere. Enable only behind an edge that overwrites forwarded IP headers. Uses the first X-Forwarded-For address, then X-Real-IP. |
| `ADMIN_PROXY_SECRET` | Optional shared server secret on web and admin. Enables per-client OTP limits for proxied admin requests when admin trusts its edge. Without it, admin shares an egress IP bucket. |
| `ADMIN_ORIGIN` | Optional exact origin (e.g. `https://admin.backspace.to`) allowed to call `/api/auth/*` cross-origin. Not needed when the admin app proxies (its default). |
| `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Web build, public. Shows the Google button on `/auth/login` (hidden when unset). |
| `NEXT_PUBLIC_APPLE_WEB_SERVICE_ID` | Web build, public. Shows "Continue with Apple" on `/auth/login` (hidden when unset). |
| `NEXT_PUBLIC_APPLE_REDIRECT_URI` | Web build, public, optional. Return URL registered on the Services ID; default `<origin>/auth/login`. |

Social accounts without a verified address use `POST /api/auth/email/start` and `POST /api/auth/email/verify` with a bearer token and `link: true` in both request bodies. Verification updates the current principal. Only a valid code can produce an ownership conflict (HTTP 409).

Concurrent refreshes can recover the same live successor for 30 seconds. Replaying an older token or retrying after that window revokes the family.

The first sign-in with a **verified** email matching an unclaimed legacy account's `Private.email` links to that account without changing `User.authId` (a `user.claim_account` audit row is written). Once a principal exists, only its verified email can match a new identity. Unverified emails never link. For people whose old sign-in hid their email, see `packages/db/scripts/import-privy-identities.cjs` (optional, run by hand from an exported user file).

### Console setup

- **Apple Developer**: enable Sign in with Apple on App ID `to.backspace.app`. For the web, create a Services ID (→ `APPLE_WEB_SERVICE_ID` / `NEXT_PUBLIC_APPLE_WEB_SERVICE_ID`), enable Sign in with Apple on it, and register the domain `backspace.to` and the return URL (`https://backspace.to/auth/login` or `NEXT_PUBLIC_APPLE_REDIRECT_URI`). For Hide My Email users to receive mail, register `login@backspace.to` (or the `EMAIL_FROM` domain) under Sign in with Apple for Email Communication.
- **Google Cloud** (OAuth consent screen + credentials): a *Web application* client (authorized JavaScript origin `https://backspace.to`) → `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, and in `GOOGLE_CLIENT_IDS`; an *iOS* client for bundle `to.backspace.app` → `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` / `EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME`, also in `GOOGLE_CLIENT_IDS`; an *Android* client (package `to.backspace.app` + signing SHA-1) if Android ships.
- **Resend**: add and verify the sending domain (SPF/DKIM DNS records, plus a DMARC record), create an API key → `RESEND_API_KEY`.

## Stripe

| Var | Notes |
| --- | --- |
| `STRIPE_SECRET` | **Server-only.** Master Stripe key (`lib/stripe.ts`). |
| `STRIPE_WEBHOOK_SECRET` | **Server-only.** Signature verification for `/api/webhooks/stripe`. Set after registering the endpoint in Stripe. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Browser publishable key for Stripe.js. (Replaces the legacy `REACT_APP_STRIPE_KEY` which Next does not expose.) |

## Realtime (Ably)

| Var | Notes |
| --- | --- |
| `ABLY_API_KEY` | **Server-only.** Master Ably credential. Used by `lib/ablyServer.ts` to publish from API routes and to sign TokenRequests for the browser via `/api/realtime/token`. The browser never holds this. Rotate any historically leaked keys before deploy. |

## Storage — primary (Cloudflare R2)

| Var | Notes |
| --- | --- |
| `R2_ACCOUNT_ID` | Cloudflare account id. |
| `R2_ACCESS_KEY_ID` | **Server-only.** R2 API token id (Account-level token, scoped to the bucket). |
| `R2_SECRET_ACCESS_KEY` | **Server-only.** R2 API token secret. |
| `R2_BUCKET` | Bucket name (e.g. `backspace-media`). |
| `R2_PUBLIC_URL` | Read origin (custom domain like `https://media.backspace.to` or `https://pub-<hash>.r2.dev`). New uploads' read URLs are `${R2_PUBLIC_URL}/${path}`. |

R2 bucket also needs a CORS rule allowing `PUT` from the app origin with `Content-Type` in `AllowedHeaders` — see Cloudflare dashboard → bucket → Settings → CORS Policy.

## Storage — legacy (kept until old Media rows are migrated)

Required only if `Media` rows with `host=FIREBASE` or `host=SUPABASE` still exist. `api2/storage.ts` lazy-imports the SDKs only on those branches, but the env vars must be present for the imports to succeed.

| Var |
| --- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` |
| `NEXT_PUBLIC_FIREBASE_DATABASE_URL` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` |
| `NEXT_PUBLIC_SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` |

## Operational secrets

| Var | Notes |
| --- | --- |
| `CRON_SECRET` | **Server-only.** Bearer token used by Railway cron services. Generate with `openssl rand -hex 32`. |
| `ADMIN_BOOTSTRAP_SECRET` | **Server-only.** One-shot token for `POST /api/admin/bootstrap` (promotes the first signed-in caller to ADMIN), sent in the `X-Bootstrap-Secret` header (the Authorization slot already carries the Backspace access token). The route refuses 409 once any admin exists; **unset this var after first admin is set** so the endpoint hard-disables. Generate with `openssl rand -hex 32`. |

## Gate DexBuilder markets

Gate DexBuilder is the exclusive market provider and the authority for all financial state. Public market data is requested live from Prediction Markets (`/api/v4/prediction`) and Event Contracts (`/api/v4/event_contracts`) on `https://api.dexbuilder.com` and is never stored in Backspace's database. `/api/markets` returns Prediction Markets by default; pass `?product=event_contracts` or `?product=all` for Event Contracts. Each market carries a `product` field.

| Variable | Scope | Purpose |
|---|---|---|
| `GATE_DEXBUILDER_API_URL` | Server-only, optional | Base URL override for a Gate sandbox. Defaults to `https://api.dexbuilder.com`. Must be a bare `https://` origin (no path). Plain `http://` is always rejected, including `localhost` / `127.0.0.1`, because every Broker request is signed. |
| `GATE_BROKER_API_KEY` | **Server-only secret** | Gate DexBuilder Broker API Key, sent as the `KEY` header on private (Broker-signed) requests. |
| `GATE_BROKER_API_SECRET` | **Server-only secret** | Broker Secret Key used to compute the HMAC-SHA512 `SIGN` header. Never sent to Gate or to clients. |

Rules for the Broker credentials:

- Set them only on the web service. Never prefix them with `NEXT_PUBLIC_` or `EXPO_PUBLIC_`, never log them, and never put them in support tickets.
- They are read only by `@backspace/markets/server`, which is imported only from API routes and server modules (`src/lib/gate/brokerAccount.ts`).
- If either is missing, private routes (`/api/native/markets/orders`, `/api/native/markets/portfolio`) fail closed with HTTP 503 and a generic message. Public market routes keep working.
- The key needs Prediction Markets (and Event Contracts, if used) read-write permission, plus `dex_builder` permission for Platform calls. If Gate applies an IP allowlist, the web service's egress IP must be on it.
- Gate requires `Timestamp` within 60 seconds of its clock; the client corrects skew with `GET /api/v4/prediction/time`.

### Gate trading wallets and CDP custom auth

Set these in addition to the Broker variables above and the Backspace sign-in configuration. The CDP JWT `sub` is `User.uuid`, independent of the sign-in method, so existing CDP wallets keep mapping.

| Var | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_CDP_PROJECT_ID` | Web build, public | Embedded wallet project ID. |
| `EXPO_PUBLIC_CDP_PROJECT_ID` | Native build, public | Same CDP project as web. |
| `CDP_API_KEY_ID` | Server only | Existing CDP API key identifier. |
| `CDP_API_KEY_SECRET` | Server only | Existing CDP API key secret. The custom wallet exchange uses the JWT settings below. |
| `CDP_JWT_ISS` | Server only | Issuer configured in the CDP Portal. |
| `CDP_JWT_AUD` | Server only | Audience configured in the CDP Portal. |
| `CDP_JWT_KID` | Server only | ID for the active signing key, published in JWKS. |
| `CDP_JWT_PRIVATE_KEY` | Server-only secret | RSA or P-256 private PEM for JWT signing. |
| `CDP_JWT_TTL_SECONDS` | Server only, optional | JWT lifetime in seconds, default 600. |

In the CDP Portal, enable custom authentication for the embedded wallet project, set the HTTPS JWKS URL to the web origin plus `/api/cdp/jwks`, configure the matching issuer and audience, and set the user ID claim to `sub`. It carries Backspace's stable `User.uuid`. Configure the web origin in the project's allowed domains. Both clients create an EVM EOA. [CDP custom authentication](https://docs.cdp.coinbase.com/wallets/authentication/custom-authentication)

Gate funding and trading activate after JP configures the keys and the database has the `GateAccount` and `GateWithdrawalAttempt` migrations. The embedded wallet flow requires no `CDP_WALLET_SECRET`. Private requests return 503 without the Broker keys and 409 (`gate_registration_required`) for a user without a registered wallet. A native development build is needed for the new native crypto dependency.

**Deprecated:** `GATE_ACCOUNT_GATEWAY_URL` and `GATE_ACCOUNT_GATEWAY_TOKEN` (the old account-gateway placeholder) are no longer read and can be removed from the environment.

No catalog-import or snapshot cron is required.

## Dflow spot trading

Solana DEX aggregator for spot swaps. See `apps/web/src/lib/dflow/`.

| Var | Notes |
| --- | --- |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | Solana mainnet RPC for the browser-side broadcast path. (Web swaps are currently disabled: the web wallet has no embedded Solana wallet.) Public RPC (`api.mainnet-beta.solana.com`) works for dev but is rate-limited; use Helius/QuickNode in prod. |
| `DFLOW_API_KEY` | **Server-only.** Required `x-api-key` for every Dflow endpoint (`/quote`, `/swap`, `/tokens`). Request from `hello@dflow.net`. Server-side proxies in `pages/api/dflow/*` inject this header so the key never reaches the client bundle. |
| `DFLOW_FEE_ACCOUNT` | **Server-only.** Backspace-controlled SPL token account that receives the `platformFeeBps` cut on every Dflow swap. Optional — without it, no platform fee is charged. |
| `NEXT_PUBLIC_DFLOW_PLATFORM_FEE_BPS` | Platform fee in basis points (e.g. `30` = 0.30%). Exposed to the client for display only; the server enforces the actual fee on every quote/swap. Defaults to `0` if unset. |


## App origin

| Var | Notes |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | Canonical app origin (e.g. `https://backspace.to`). `pages/api/billing/account` uses this for Stripe Connect onboarding redirect URLs. Falls back to the request host header if unset, but explicit is safer in prod. Must match the origin allowed in R2 CORS. |

---

## Generating secrets

```bash
openssl rand -hex 32   # ADMIN_BOOTSTRAP_SECRET
openssl rand -hex 32   # CRON_SECRET
openssl rand -hex 32   # AUTH_OTP_PEPPER
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | base64 -w0   # AUTH_JWT_PRIVATE_KEY
```

## After deploy

1. Register the Stripe webhook → set `STRIPE_WEBHOOK_SECRET`, redeploy.
2. Configure the cron service in Railway → it shares `CRON_SECRET` with the web service.
3. Sign up the first user via the app, then promote them. The route
   needs **both** a Backspace access token (so it knows _which_ user
   to promote) and the bootstrap secret (proving the operator
   authorized it). Easiest is from the signed-in browser's DevTools
   Console:
   ```js
   const { accessToken: token } = await fetch('/api/auth/refresh', {
     method: 'POST', headers: { 'X-Backspace-Client': 'web' },
   }).then(r => r.json());
   fetch('/api/admin/bootstrap', {
     method: 'POST',
     headers: {
       Authorization: `Bearer ${token}`,
       'X-Bootstrap-Secret': '<ADMIN_BOOTSTRAP_SECRET>',
     },
   }).then(async r => console.log(r.status, await r.text()));
   ```
4. **Unset `ADMIN_BOOTSTRAP_SECRET`** in Railway once the first admin is set.

## Adding a new env var

When adding a new `process.env.X` reference anywhere in `apps/web/src` or `packages/`:

1. Add a row above in the appropriate section (or create a new section).
2. Note whether it's server-only (no `NEXT_PUBLIC_`) or browser-exposed.
3. Set it in the Railway service env.
