# Backspace Native

The new iOS and Android Backspace app. This is a native Expo Router application (Expo SDK 57, React Native 0.86) with a new app identity:

- iOS bundle identifier: `to.backspace.app`
- Android package: `to.backspace.app`
- Expo slug: `backspace-native`

It does not wrap the existing website. Screens are built with React Native components and follow the current Backspace mobile design.

## Current foundation

- Backspace's own sign-in (Sign in with Apple, Google, emailed 6-digit code) with tokens in `expo-secure-store`
- Sign-in is required: every tab and screen sits behind one auth gate
- Onboarding (profile photo, username, display name, date of birth) for people without a Backspace profile
- Home feed (For you / Discover / Following / Communities), post threads with replies, a composer, likes, reposts, bookmarks, views and share
- Home, Communities, compose (+), Messages and Profile tabs, plus an account sheet from the Home avatar
- Profile reads the Backspace user from `GET /api/user/self`
- Shared brand tokens (`@backspace/shared`) and typed API client (`@backspace/api-client`)
- Gate markets and portfolio, behind a feature flag (off by default)
- Settings: account summary and edit profile, appearance (dark or light), security (sign out, account removal by email), read-only wallet addresses with copy, legal links and app version

## Tabs and routes

Routes live in `src/app/` (Expo Router):

| Route | What it is |
| --- | --- |
| `index.tsx` | Gate entry and fallback (never protected). Forwards to `/sign-in`, `/onboarding` or `/(tabs)/home`; otherwise shows the branded loading state or a retry state |
| `sign-in.tsx` | Heading is the Backspace wordmark with "Sign in to Backspace". "Continue with Apple" (iOS), "Continue with Google" (only when configured and Apple is available on iOS), and email + 6-digit code. Android offers email only. No close/back control |
| `onboarding.tsx` | First-run profile setup (photo, username, display name, date of birth). No tab bar, no back control |
| `(tabs)/home/` | Home tab (own Stack): top bar (wordmark + avatar → account sheet), feed filter strip (For you · Discover · Following · Communities, plus Markets with the flag), infinite post list with pull-to-refresh |
| `(tabs)/communities/` | Communities tab (own Stack; placeholder) |
| `(tabs)/new-post.tsx` | Route behind the centre "+" tab; its button opens `/compose` instead (a direct link redirects to Home) |
| `(tabs)/messages/` | Messages tab (own Stack; placeholder) |
| `(tabs)/profile/` | Profile tab (own Stack): name, @username, sign out |
| `post/[uuid].tsx` | Post thread: the post, replies (like; long-press your own to delete) and a docked reply box. Records a view |
| `compose.tsx` | Composer modal: text (12,000 characters), one image, audience (timeline or a community channel you can write to), replies toggle. `?edit=<uuid>` edits your own post |
| `bookmarks.tsx` | Your bookmarked posts |
| `settings.tsx` | Settings placeholder (account email, sign out) |
| `u/[username].tsx` | Profile stub for @mentions and post authors |
| `(tabs)/markets.tsx`, `(tabs)/portfolio.tsx`, `market/[id].tsx` | Thin routes for the markets feature; redirect to `/` when the flag is off |
| `(tabs)/communities/` | Communities tab (own Stack) |
| `(tabs)/messages/` | Messages tab (own Stack) |
| `(tabs)/profile/` | Profile tab (own Stack): name, @username, Settings, sign out |
| `bookmarks.tsx` | Read-only list of the latest 50 bookmarked posts with pull-to-refresh (`GET /users/me/bookmarks`) |
| `settings/index.tsx` | Settings list: Account (display name, username, email, Edit profile), Appearance, Security, Wallet, Billing note, Terms/Privacy, Sign out, app version |
| `settings/profile.tsx` | Edit display name and bio (`PATCH /api/user`) |
| `settings/appearance.tsx` | Dark (default) or Light theme; saved on the device and applied after a restart |
| `settings/security.tsx` | Passwordless sign-in copy, sign out of this device, account removal via `mailto:support@backspacethat.com` (+ copy account id) |
| `settings/wallet.tsx` | Read-only wallet addresses (`GET /wallets` plus the CDP wallet address even when trading is inactive from `GET /native/markets/account`, ordered by `GET /users/me/primary-wallet`) with copy; Gate copy and Trading wallet/Portfolio links only when the markets flag is on |
| `(tabs)/markets.tsx`, `(tabs)/portfolio.tsx`, `market/[id].tsx`, `market/funding.tsx` | Thin routes for the markets feature; redirect to `/` when the flag is off |

The tab bar mirrors the web mobile bar: **Home · Communities · + · Messages · Profile**. With the markets flag on it is **Home · Markets · + · Portfolio · Profile**, and Communities and Messages move to the account sheet. The centre **+** opens the composer modal. The Profile tab shows your avatar. Tab bar height and padding follow the device safe-area insets. Android hardware back uses the default tab `backBehavior` (`firstRoute`; `(tabs)/_layout.tsx` does not override it):

- Inside a tab, back first pops that tab's own stack.
- At the root of any other tab, back switches to the Home tab instead of exiting.
- At the root of Home, back exits the app.

## Settings

Tap the initial in any tab header to open the account sheet. It links to Profile, Communities, Messages, Bookmarks, Settings and Wallet, with sign out and flag-gated Markets and Portfolio entries.

Screens live in `src/features/settings/` (route files in `src/app/settings/` only import them). They follow the web settings pages (`apps/web/src/pages/settings/*`):

- **Account**: display name, @username and sign-in email (read-only). "Edit profile" opens `/settings/profile` to change the display name and bio (`PATCH /api/user`; the server identifies the user from the session). Photo and banner editing are not in this screen yet.
- **Notifications**: omitted. Web's notifications page is a placeholder with no real settings.
- **Appearance**: Dark (default) and Light, as on web. The choice is stored with `expo-secure-store` and read synchronously at launch by `src/constants/theme.ts`, which exports the matching palette (`src/lib/appearance-core.ts`: dark tokens from `@backspace/shared`, light tokens from the web light theme with the purple brand). Screens build their styles from `colors` at module load, so changing the theme offers "Restart now" (`expo-updates` reload). The navigation theme, status bar and system UI follow the mode. Use `colors.*` tokens only (no hard-coded colours) so both themes work.
- **Security**: passwordless sign-in copy, "Sign out of this device" (revokes the session with `POST /api/auth/logout`). There is no "sign out everywhere" endpoint. Account deletion mirrors web: an email to `support@backspacethat.com` (subject "Account removal", account id in the body) plus a copy-account-id row. **App Store guideline 5.1.1(v) requires in-app account deletion; a server endpoint for that still needs to be built.**
- **Wallet**: read-only list of the account's addresses (chain, embedded/linked, primary), tap to copy (`expo-clipboard`): stored `Wallet` rows plus the Coinbase CDP embedded wallet even when trading is inactive (kept in `GateAccount`, read from `GET /native/markets/account`), deduplicated by address. No sends, swaps or token trades. With the markets flag on, the web Gate copy and links to the trading wallet (`market/funding`) and Portfolio are shown; with it off, no market wording appears.
- **Billing / Creator**: Stripe subscriptions and creator payouts are not offered in the app (App Store rules). A neutral "not available in the app" note is shown, with no purchase button or external payment link.
- **Legal**: Terms and Privacy open in the in-app browser (`expo-web-browser`), same URLs as web. The footer shows the app version and build (`expo-application`).

Settings data uses `getWallets` / `getPrimaryWalletAddress` from `@backspace/api-client` and the Gate account endpoint, with keys in `src/features/settings/query-keys.ts`. Pure helpers (mailto, address formatting, wallet merge/ordering, profile draft validation, version label) are in `settings-core.ts` and covered by `test/settings-core.test.cjs`.

## Auth gate

Signed-out people cannot open any tab. `AuthGateProvider` (`src/auth/auth-gate.tsx`) sits inside both the session provider and `QueryClientProvider` in `src/app/_layout.tsx`, and derives a single status from `useSession()` and `useMe()`:

| Status | When | Reachable routes |
| --- | --- | --- |
| `loading` | Session restoring, or `useMe` has not answered yet | `index` only (branded wordmark + spinner; the tabs never flash) |
| `signed-out` | No session (including when sign-in is not configured) | `/sign-in` |
| `needs-onboarding` | `useMe()` succeeded with JSON `null` (no User row), or with a User row missing any of avatar, username, display name or date of birth (`isOnboardingComplete()` in `src/lib/onboarding-core.ts`) | `/onboarding` |
| `ready` | Signed in with a complete Backspace profile (avatar, username, display name and date of birth saved) | `(tabs)` (Home, Communities, Messages, Profile, and Markets/Portfolio when flagged), `post/[uuid]`, `compose`, `bookmarks`, `settings`, `u/[username]` and `market/[id]` |
| `ready` | Signed in with a complete Backspace profile (avatar, username, display name and date of birth saved) | `(tabs)` (Communities, Messages, Profile, and Markets/Portfolio when flagged), `bookmarks`, `settings/*`, `market/[id]` and `market/funding` |
| `error` | `useMe()` failed with anything other than 401 | `index` only, with "Try again" and "Use a different account" (never the onboarding form) |
| `expired` | `useMe()` returned 401 and clearing the session failed | `index` only, with "Sign in again" |

A 401 from `/user/self` signs the person out automatically, so they land on sign-in.

The root `Stack` wraps each group of routes in `Stack.Protected` keyed on that status. `index` is listed first and is never protected. Whenever a guard denies a route (cold start, deep link, hardware/system back, or a guard flipping), Expo Router falls back to `index`, which forwards to the right place. When a guard turns false, Expo Router also drops that route's history. So after sign-out, back cannot return to the tabs, and back cannot skip onboarding. A deep link opened while signed out or mid-onboarding is not resumed afterwards: the person lands on Home.

- Sign-in has no close control. After sign-in succeeds, the sign-in guard turns off and the gate sends the person to onboarding or Home. A signed-in person who opens `/sign-in` is forwarded the same way.
- Sign out (Profile, the account sheet, Settings, or "Use a different account" on onboarding/error) calls the gate's `signOut()`, which revokes the server session (`POST /api/auth/logout`), clears the stored tokens and the query cache, then replaces to `/sign-in`.
- Sign-in has no close control. After sign-in succeeds, the sign-in guard turns off and the gate sends the person to onboarding or Communities. A signed-in person who opens `/sign-in` is forwarded the same way.
- Sign out (Profile, Settings, Settings → Security, or "Use a different account" on onboarding/error) calls the gate's `signOut()`, which revokes the server session (`POST /api/auth/logout`), clears the stored tokens and the query cache, then replaces to `/sign-in`.

## Onboarding

`src/app/onboarding.tsx` is based on the web onboarding (`apps/web/src/pages/auth/onboarding.tsx`, `hooks/useOnboarding.ts`, `components/Auth/OnboardingForm.tsx`). Onboarding is required: the tabs stay unreachable until the avatar, username, display name and date of birth are all saved, and there is no way to skip a step.

Form:

- **Profile photo** (optional, `src/components/onboarding/avatar-picker.tsx`): picked from the photo library with `expo-image-picker` (square crop, no camera), previewed, and removable so the default avatar is still available. Files over 10 MB (web `MAX_BYTES`) are rejected.
- **Username**: validated locally with `@backspace/usernames` (3–20 characters, starts with a letter, letters/numbers/single underscores, not on that package's reserved or trademark lists).
- **Display name**: required, max 50.
- **Date of Birth** (required, `src/components/onboarding/date-of-birth-field.tsx`): the SDK 57 `@expo/ui/community/datetime-picker` drop-in (inline wheel on iOS, Material 3 dialog on Android; a `YYYY-MM-DD` text field on web). `validateDateOfBirth()` requires a real calendar date strictly before today and no more than 121 years back. There is no minimum-age rule.

Submit (`completeOnboarding()` in `@backspace/api-client`, in this order):

1. `POST /api/user` with `{ username, name, authId, uuid }` (`name` is the display name, `uuid` from `expo-crypto`; the server takes `authId` from the session and ignores any sent value).
2. Avatar, now that the User row exists (`/media/upload-url` looks the caller up):
   - Photo picked: `POST /api/media/upload-url` with `{ type: 'AVATAR', id: uuid, fileName, contentType }`, then a `PUT` of the bytes to the returned presigned R2 URL with only `Content-Type` set (no Bearer token, not through the API client; `src/lib/media/avatar-upload.ts`), then `POST /api/media` with `{ type: 'AVATAR', host: 'R2', path, fileExtension, avatarUser: { connect: { authId } } }`.
   - No photo: `POST /api/media` with `path: default/user/<1–16>.png` and `fileExtension: 'PNG'` (web `defaultAvatar()`), with no upload.
   - **Deliberate difference from web:** if any step of the photo upload fails, native writes the default avatar row instead and, once that write succeeds, shows "Photo not uploaded". Web writes no Media row in that case.
   - If no Media row could be written at all (photo and default both failed), nothing else runs and the screen stays on onboarding (step 5).
3. `POST /api/private` saves the name, email, and date of birth on the caller's own row. The app writes `onboarded: true` to `/api/userstate` last, after the avatar, profile, and private details are saved. It uses POST to create the state or PATCH to update it. Both routes return HTTP errors on failed writes.
4. After all required writes succeed, the app refetches `['me']` from `GET /api/user/self`. The auth gate opens the tabs only when the refetched profile is complete, including `hasDateOfBirth` and `state.onboarded`. If the profile is still incomplete, missing writes become outstanding again. If the refetch fails, "Try again" reloads it.
5. Retry: if any required write failed after `POST /api/user` succeeded, the screen keeps the created user, shows the failure inline, locks what is already saved, and turns the button into "Try again", which calls `runOnboardingFollowUps()` with only the outstanding writes (media first). `POST /api/user` is never repeated, and the person cannot leave until every required write succeeds.
6. Resume: if the app restarts, or the person signs out and back into the same account, before every required write succeeded, `/user/self` returns an incomplete User row, so the gate sends them back to onboarding. `onboardingStepsFor()` lists the missing writes: `media` (no avatar), `profile` (blank username or display name: `PATCH /api/user`, with those fields editable and prefilled), `private` (no private row: `POST /api/private`) or `dateOfBirth` (private row without a date of birth: `PATCH /api/private`), and `userstate` (no onboarded flag). Saved details are locked, the row's `uuid` (and the session's `authId`) are reused, and the button ("Finish setup") runs only `runOnboardingFollowUps()` with those writes.

The server decides whether a profile can be created. If `POST /api/user` fails, the server's `message` is shown inline, except that a `403` shows "We can't finish setting up this account yet. Please contact support at backspace.to." and a `409` shows "That username isn't available. Try another." (`createProfileErrorMessage()`). "Use a different account" signs out and returns to sign-in.

Known gaps compared with web:

- The photo picker and date picker are native modules (`expo-image-picker`, `@expo/ui`), so they need a development build, not Expo Go.

### Permissions

- iOS: only `NSPhotoLibraryUsageDescription` ("Backspace uses your photo library so you can choose a profile photo."), set by the `expo-image-picker` plugin in `app.json`. Camera and microphone are disabled in the plugin, so no camera or microphone strings are added.
- Android: no new permissions. `blockedPermissions` keeps `RECORD_AUDIO` and also blocks `CAMERA` and the legacy `READ_EXTERNAL_STORAGE`/`WRITE_EXTERNAL_STORAGE` that the image-picker library manifest adds. The system photo picker needs none of them, and the app never calls `requestMediaLibraryPermissionsAsync`.

## Feature flags

| Variable | Default | Effect |
| --- | --- | --- |
| `EXPO_PUBLIC_FEATURE_MARKETS` | `false` | `true` shows the Markets and Portfolio tabs and enables `market/[id]` and `market/funding`. Any other value hides them, those routes redirect to `/`, and the Coinbase CDP wallet provider is not mounted. |

Flags are read in `src/lib/flags.ts`. `EXPO_PUBLIC_*` values are inlined at bundle time, so restart Metro (or rebuild) after changing them.

All Gate and market UI lives in `src/features/markets/` (screens, cards, chart, trade ticket, live socket hook, trading wallet/funding screen, the Coinbase CDP embedded wallet in `gate-wallet.tsx`, and the `/native/markets/*` calls in `api.ts`, which go through the shared API client). The Gate REST and WebSocket client is `src/lib/gate.ts`. No social screen imports either one.

## Workspace packages

- **`packages/shared` (`@backspace/shared`)**: brand colour, radius and spacing tokens, matching the "new design tokens" in `apps/web/tailwind.config.js`. It is source-only TypeScript and stays TS 4.6 compatible so `apps/web` can use it. `src/constants/theme.ts` re-exports it.
- **`packages/api-client` (`@backspace/api-client`)**: `createApiClient({ baseUrl, getToken, fetch })` with `request<T>(path, { method, body, schema, auth, headers })`, zod response schemas, and endpoints such as `getSelf` and the onboarding helpers (`completeOnboarding`, `runOnboardingFollowUps`, `createUser`, `updateUser`, `createPrivate`, `updatePrivate`, `createUserState`) and avatar media helpers (`createUploadUrl`, `createAvatarMedia`, `createDefaultAvatarMedia`, `MAX_AVATAR_BYTES`). It throws `ApiError(status, message, code?)` (`401` → `unauthorized`) and never logs tokens or bodies. It has no React or Expo imports.

In the app, `src/lib/api/client.ts` builds the singleton client from `EXPO_PUBLIC_BACKSPACE_API_URL` (default `https://backspace.to/api`) and `expo/fetch`. `ApiSessionBridge` supplies the session's access token. Query keys are in `src/lib/api/query-keys.ts`. `useMe()` (`src/hooks/use-me.ts`) loads the signed-in user under the key `['me']`. `null` means the person is signed in but has not created a Backspace profile yet; that, or an incomplete profile (see `isOnboardingComplete()`), makes the auth gate route them to onboarding. Username rules come from the `@backspace/usernames` workspace package.

Metro resolves both packages through the pnpm workspace with the default Expo SDK 57 monorepo support. `metro.config.js` keeps a small custom `resolveRequest` for `isows`, `zustand` and `jose`. It also adds the markets flag to Metro's `cacheVersion`, because Metro's transform cache does not otherwise notice `EXPO_PUBLIC_*` changes and would reuse modules built with the old flag value. If you add another build-time flag, add it there too.

## Run locally

```bash
pnpm install
pnpm dev:native
```

Copy `.env.example` to `.env.local`. Email-code and Apple sign-in need no app-side keys (Apple uses the bundle ID `to.backspace.app`). For Google, set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` and `EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME` (`app.config.ts` adds the Google Sign-In config plugin only when the URL scheme is set). See "Sign-in" below.

Private Gate access is deliberately routed through the web API (`/api/native/markets/*`). The web server signs Gate DexBuilder Broker requests with the server-only `GATE_BROKER_API_KEY` and `GATE_BROKER_API_SECRET`; the app never receives a Gate key, secret or signature, and those names must never be added as `EXPO_PUBLIC_*` variables. The old `GATE_ACCOUNT_GATEWAY_URL` / `GATE_ACCOUNT_GATEWAY_TOKEN` gateway is deprecated and no longer read. The trading wallet is a Coinbase CDP embedded EOA signed in with a custom-auth JWT from `/api/native/markets/cdp/token`; set the public `EXPO_PUBLIC_CDP_PROJECT_ID` to enable it (see `MARKETS-LAUNCH.md` for the server-side CDP settings). Wallet registration, deposits and withdrawals run through `market/funding`.

## Sign-in

Backspace runs its own auth (`packages/auth`, web routes under `apps/web/src/pages/api/auth/`):

- `src/auth/auth-provider.tsx` implements the `Session` context (`src/auth/session.tsx`): `sendEmailCode`, `verifyEmailCode`, `signInWithApple`, `signInWithGoogle`, `getAccessToken`, `logout`.
- `src/auth/token-store.ts` keeps the access token (15 min) and rotating refresh token (30 days, sliding) in `expo-secure-store`. Access tokens are refreshed a minute before expiry, and the API client (`src/lib/api/client.ts`) retries once after a 401 with a freshly rotated token. Refreshes are single-flight.
- Apple (`src/auth/social/apple.ts`): `expo-apple-authentication`, with a random nonce from `expo-crypto`; Apple gets `sha256(nonce)` and the server checks it. `ios.usesAppleSignIn` is on in `app.json`.
- Google (`src/auth/social/google.ts`): `@react-native-google-signin/google-signin`.
- Existing accounts are linked server-side by verified email at sign-in.

## Checks

Run from the repository root. If pnpm fails on the corepack cache, export `COREPACK_HOME=/tmp/corepack` first.

```bash
pnpm install
pnpm --filter @backspace/native typecheck
pnpm --filter @backspace/native lint
pnpm --filter @backspace/native test
(cd packages/shared && npx -p typescript@4.6 tsc --noEmit -p .)   # prefix npm_config_cache=/tmp/... if npm's cache is read-only
(cd packages/api-client && ../../apps/native/node_modules/.bin/tsc --noEmit -p .)
(cd apps/native && npx expo-doctor)
(cd apps/native && npx expo config --type public --json > /tmp/bs-p0-config.json)
(cd apps/native && npx expo export --platform ios --output-dir /tmp/bs-p0-export-ios)
(cd apps/native && npx expo export --platform android --output-dir /tmp/bs-p0-export-android)
(cd apps/native && EXPO_PUBLIC_FEATURE_MARKETS=true npx expo export --platform android --output-dir /tmp/bs-p0-export-markets)
```

Configure native behaviour in `app.json` only. Do not commit `ios/` or `android/` (no `expo prebuild`).

## Build

EAS project: `@retroservices1121/backspace-native` (ID `086bd9b2-f220-4751-87bb-9176c7ef4b1e`, created for this app; no older mobile project is reused). `eas.json` defines three profiles, each with its own EAS Update channel and EAS environment:

| Profile | Distribution | Channel / environment |
| --- | --- | --- |
| `development` | internal dev client (`expo-dev-client`) | `development` |
| `preview` | internal | `preview` |
| `production` | App Store / TestFlight, remote build number, auto-increment | `production` |

- **Environment variables** come from EAS environment variables (not `.env`, which is git-ignored and never uploaded). Builds and updates need the `EXPO_PUBLIC_*` values listed in `.env.example`. Google sign-in needs the `EXPO_PUBLIC_GOOGLE_*` values; without them the Google button is hidden (Apple and email still work).
- **EAS Update**: `runtimeVersion` uses the `fingerprint` policy, so any native change gets a new runtime. Publish with an explicit channel and environment, e.g. `eas update --channel production --environment production`.
- **Submit**: `submit.production.ios` targets App Store Connect app `6826413100` on team `CT8B647USS`.
- **Export compliance**: `ITSAppUsesNonExemptEncryption` is `false`. The app uses HTTPS (OS TLS) and cryptography only for authentication and wallet digital signatures (`react-native-quick-crypto` / Coinbase CDP, markets flag only). Apple treats both as exempt. Re-check this if the app adds encryption of user data for any other purpose.
- **Universal links**: `applinks:backspace.to` is declared. Links only open the app once `https://backspace.to/.well-known/apple-app-site-association` serves an entry for `CT8B647USS.to.backspace.app`. That route is not live yet.
