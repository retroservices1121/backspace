# Backspace trading wallet design

**Decision recorded 28 Nov 2026.** Gate DexBuilder is the sole market provider. The first release supports Prediction Markets and Event Contracts, including order placement through the same Broker API entry point.

## Wallet ownership and identity

Backspace uses Coinbase Developer Platform (CDP) embedded EVM externally owned accounts (EOAs). Users authorize the signatures and onchain sends in their client. Backspace never holds wallet keys or moves user funds. Users keep signing in to Backspace with Privy. After sign-in, the web server issues a short-lived custom-auth JWT for CDP with the immutable Backspace `User.uuid` in `sub`. Web and native use the same CDP project so the user opens the same wallet on both. [CDP custom authentication](https://docs.cdp.coinbase.com/wallets/authentication/custom-authentication)

Web uses the CDP SDK alongside the existing CDP hooks and wagmi integration. Native uses the officially supported Expo integration with `@coinbase/cdp-core` and `@coinbase/cdp-hooks`. The entry point loads structured clone, quick crypto and random values before Expo Router. The native dependencies also include AsyncStorage and Expo SecureStore. [CDP React Native quickstart](https://docs.cdp.coinbase.com/wallets/client-side-development/react-native)

## Gate registration and trading

The client requests Gate's registration challenge and signs it with EIP-191 personal signing. The server verifies address recovery, commits a reservation of that wallet with a short in-flight marker, submits the registration (never inside a database transaction), and checks Gate's resolve result. A different wallet can replace an unregistered reservation only after the marker lapses and Gate's resolve confirms the reserved wallet is not registered; if resolve reports it registered, that first binding is kept. `GateAccount` stores only the user's EVM wallet binding, Gate identifiers, status and timestamps. Gate remains the authority for balances, orders, positions and fills.

The web server signs private Broker requests using its Broker credentials and supplies the registered wallet in `X-User-Wallet-Address`. The order route selects Prediction Markets or Event Contracts from the requested product. Gate's processing status means it accepted the order for processing. Import and snapshot jobs stay off.

## Funding

Gate's OpenAPI `OpenAPIChainId` includes `base`, `bsc`, `ethereum`, `arbitrum` and `solana`. The first release is EVM only. Runtime availability comes from Gate's `GET /networks`. Prefer Base, then Arbitrum, Ethereum and BNB Smart Chain. The app flags when Base is unavailable. BNB Smart Chain can be listed for Gate funding, with embedded deposit broadcast disabled there because the SDK send API lacks BSC support.

- **Deposit.** The user sends the displayed asset and native gas to their embedded wallet. The app fetches Gate's fee and Vault calldata, shows a review, then sends an ERC-20 approval and the Vault transaction from the user's wallet. The approval must confirm before the Vault transaction is sent.
- **Withdrawal.** The user reviews the amount, asset, network, bound destination, fee and Gate limits. A `GateWithdrawalAttempt` row records the in-flight withdrawal (reviewed terms, Gate timestamp, EIP-712 digest, event id; never balances), and each user can have only one active row. While a row is active, or while Gate's history shows a pending or confirming withdrawal, no other tab or device can start a review or fetch signing data. The server checks that Gate's sign data encodes the reviewed terms, then returns a sign binding (a MAC over the attempt, the terms, Gate's timestamp and the typed-data digest). Submit must present that binding. The server recovers the EIP-712 signer to the bound wallet and sends the bound payload with an idempotency key derived from the attempt. If Gate rejects the first send outright, the attempt closes; a rejected replay after an unknown outcome does not, and an attempt with a Gate event id is settled only by that event's status. If the outcome is unknown, the same signed payload can be replayed until the binding expires. The server polls the event status or matches Gate's history (only rows created at or after the first submit). Once the replay window ends, and if Gate shows nothing pending and no matching withdrawal, the user can discard the attempt and start a new review. Only the bound signing wallet can receive a withdrawal.
- **Activity.** The authenticated funding API provides Gate's deposit and withdrawal history and status.

## Pricing checked 28 Nov 2026

A free CDP Portal account is enough to start with non-custodial user wallets, without business verification for that wallet setup. The public documentation reviewed publishes no per-MAU embedded-wallet price. Coinbase has described embedded-wallet billing in terms of wallet operations. Privy publishes MAU tiers and signature fees. Confirm project billing and any usage or verification conditions in CDP Portal before launch. [CDP React Native prerequisites](https://docs.cdp.coinbase.com/wallets/client-side-development/react-native) · [CDP business onboarding](https://docs.cdp.coinbase.com/api-reference/v2/business-onboarding) · [Coinbase embedded wallet launch](https://www.coinbase.com/en-nl/developer-platform/discover/launches/embedded-wallets-ga) · [Privy pricing](https://www.privy.io/pricing)

Optional Base-only Paymaster sponsorship is estimated as `actualGasUsed × ETH USD × 1.07` (using the ETH-denominated gas cost). Confirm the formula and project terms in the portal. This release uses EOA signatures and user-paid native gas. [Coinbase Paymaster](https://www.coinbase.com/developer-platform/products/paymaster)

## Open questions before launch

- Confirm KYC/AML responsibilities, geographic restrictions, travel rule obligations and tax reporting.
- Define how users export or leave their CDP wallet and recover access. Gate withdrawals return only to the bound address, so loss of wallet access can strand funds.
- Check whether EIP-7702 could sponsor gas later while preserving Gate's required EOA signing behavior.
- Verify Base is enabled on the actual Broker project once credentials are available.
- Confirm CDP Portal billing for this project.
