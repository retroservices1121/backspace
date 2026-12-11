# Backspace Markets and Gate DexBuilder

Backspace Markets lives inside the existing social product at `/markets`.
Gate DexBuilder is the only market provider and the authority for orders,
positions, balances and fills. Backspace stores none of them.

## Current implementation

- `/markets` is public and displays Gate DexBuilder markets without requiring sign-in.
- `/api/markets` requests the live Gate catalog and does not read or write market rows.
  - Default is Prediction Markets (`/api/v4/prediction`).
  - `?product=event_contracts` returns Event Contracts (`/api/v4/event_contracts`); `?product=all` merges both.
  - Every market has a `product` field (`prediction` or `event_contracts`).
  - Gate list calls use at most `limit=100` and follow `next_cursor`.
- `/api/markets/{market_id}` requests the live Gate market definition (`?product=` optional; without it Prediction is tried first, then Event Contracts).
- `/api/markets/{market_id}/data` returns `{ product, trades, books, histories, fetchedAt }`:
  - Upstream, it reads Gate's public `GET /markets/{market_id}/trades`, which returns a
    `{ items, next_cursor }` page.
  - Backspace returns those as a plain `trades` array (no cursor), each with `id`, `trade_id`,
    `token_id`, `outcome`, `side`, `price`, `size` and `created_at` in Unix milliseconds.
  - `books` holds the order book per outcome token and `histories` holds 14-day price history per token.
- Outcome ids come from `outcomes[].token_id`. Prices come from batch `GET /tokens/prices`, then the market `best_bid`/`best_ask` midpoint or `last_trade_price`, and live from the public `pred.bbo` WebSocket channel.
- Responses use `Cache-Control: private, no-store`.
- The previous prediction-market provider, its import jobs, SDKs, wallet setup,
  and proxy endpoints have been removed. Import and snapshot jobs stay off.

## Private trading (Broker API)

- Private Gate requests are signed on the web server with the Broker API key
  (`GATE_BROKER_API_KEY`, `GATE_BROKER_API_SECRET`, server-only) using
  HMAC-SHA512, via `@backspace/markets/server`. See `apps/web/DEPLOY.md`.
- `/api/native/markets/orders` posts to `/api/v4/broker/prediction/orders`
  (or `/api/v4/broker/event_contracts/orders` with `product=event_contracts`).
  `orderMode` maps to `order_mode` (LIMIT | MARKET) and `orderType` to
  `order_type` (GTC | GTD | FOK | FAK). Market buys use MARKET + FOK + `total_cost`.
  Gate's `processing` status means accepted, not filled.
- `/api/native/markets/portfolio` reads Broker `assets` and `positions`
  (plus `balance` for Event Contracts).
- The `GATE_ACCOUNT_GATEWAY_*` placeholder gateway is removed and deprecated.

## Registration and funding

Web users open the trading wallet from Portfolio or the trade ticket. Native users open it from Portfolio. Both use a CDP embedded EOA with custom auth. Enabling trading takes one wallet signature. The funding surface shows the available Base-first route, wallet funding instructions, deposit review, and bound-wallet withdrawal confirmation. The funding API also exposes Gate status and history. Private WebSocket channels, claims, cancellation and close-position controls are future work.

## Runtime configuration

- Server Broker credentials are `GATE_BROKER_API_KEY` and `GATE_BROKER_API_SECRET`. Optional `GATE_DEXBUILDER_API_URL` overrides the production origin with a bare HTTPS origin.
- Set public `NEXT_PUBLIC_CDP_PROJECT_ID` for web and `EXPO_PUBLIC_CDP_PROJECT_ID` for native to the same CDP project.
- Reuse server-only `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`.
- Set server-only `CDP_JWT_ISS`, `CDP_JWT_AUD`, `CDP_JWT_KID`, `CDP_JWT_PRIVATE_KEY` and optionally `CDP_JWT_TTL_SECONDS` (default 600). The custom-auth flow requires no `CDP_WALLET_SECRET`.
- In CDP Portal, set the custom-auth JWKS URL to the web origin plus `/api/cdp/jwks`, configure the matching issuer and audience, and set the user ID claim to `sub` (the stable Backspace `User.uuid`). [CDP custom authentication](https://docs.cdp.coinbase.com/wallets/authentication/custom-authentication)

Nothing in this trading rollout is live until JP sets the credentials and the `GateAccount` and `GateWithdrawalAttempt` migrations are applied through the deployment process. Base availability for this Broker project remains an open launch check. See [deployment configuration](apps/web/DEPLOY.md) and [wallet design](docs/wallet-system-design.md).

## Verification

Run `corepack pnpm --filter @backspace/markets test` to exercise signing, registration, funding, JWT verification and Event Contracts order routing with fixtures and mocked transport.
