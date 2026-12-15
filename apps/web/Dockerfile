# Dockerfile for @backspace/web (the main social app).
# Build context: the monorepo root (so pnpm sees pnpm-workspace.yaml).
# Configure on Railway: Builder = Dockerfile, Dockerfile Path =
# apps/web/Dockerfile, Root Directory = repo root (unset).
FROM node:22-bookworm-slim

WORKDIR /app

# bookworm-slim strips most libs. Prisma's query engine binary needs
# libssl at runtime — without this the container boots, then 500s
# every DB-touching request with PrismaClientInitializationError
# "libssl.so.3: cannot open shared object file". ca-certificates is
# required for outbound HTTPS (Apple/Google keys, Resend, Stripe, R2, Gate DexBuilder).
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl libssl3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Pin pnpm via Corepack. The packageManager field in root package.json
# would normally do this, but Corepack-in-Railpack ignored it on the
# Railway build hosts we've seen, so we activate explicitly here.
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

# Pull the entire workspace in one go. Robust against pnpm's
# `workspace:*` protocol that needs every package's manifest visible
# at install time.
COPY . .

# Scope the install to @backspace/web and its workspace + npm deps.
# Skips landing-only deps like resend, and avoids reinstalling deps for
# apps/admin that this service does not run.
RUN pnpm install --frozen-lockfile --filter @backspace/web...

# Next 12's verifyTypeScriptSetup pre-flight calls require.resolve(
# '@types/react/index.d.ts'), which modern @types/react (17.0.83+)
# blocks via an `exports` map. The check runs before
# typescript.ignoreBuildErrors can suppress it, and fails the build
# with the misleading "Please install @types/react" message even when
# @types/react is fully installed. Strip the exports field as a
# post-install fixup. See script header for full background.
RUN node apps/web/scripts/fix-types-react-exports.cjs

RUN pnpm --filter @backspace/db generate

# NEXT_PUBLIC_* vars are inlined into the client bundle at `next build`
# time, reading from the build process environment. Railway exposes
# service variables to a Dockerfile build only when declared as ARG, so
# without these the bundle bakes `undefined` — e.g. the Google / Apple
# sign-in buttons stay hidden and the Solana RPC falls back to the
# public mainnet-beta endpoint (403s). Promote each ARG to ENV so
# `next build` sees it.
#
# Adding an ARG also invalidates the downstream Docker layer cache
# whenever that value changes — so a Railway env var update on any of
# these names triggers a real rebuild instead of a cache-hit no-op.
ARG NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID
ARG NEXT_PUBLIC_APPLE_WEB_SERVICE_ID
ARG NEXT_PUBLIC_APPLE_REDIRECT_URI
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_R2_PUBLIC_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_DATABASE_URL
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
# Solana — shared RPC URL for Dflow and the wallet code.
ARG NEXT_PUBLIC_SOLANA_RPC_URL
# Dflow spot trading (browser-side display values; the API key
# itself is server-only via the /api/dflow/* proxy, not declared here).
ARG NEXT_PUBLIC_DFLOW_PLATFORM_FEE_BPS
ARG NEXT_PUBLIC_CDP_PROJECT_ID
ENV NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID=$NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID \
    NEXT_PUBLIC_APPLE_WEB_SERVICE_ID=$NEXT_PUBLIC_APPLE_WEB_SERVICE_ID \
    NEXT_PUBLIC_APPLE_REDIRECT_URI=$NEXT_PUBLIC_APPLE_REDIRECT_URI \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_R2_PUBLIC_URL=$NEXT_PUBLIC_R2_PUBLIC_URL \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_FIREBASE_API_KEY=$NEXT_PUBLIC_FIREBASE_API_KEY \
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN \
    NEXT_PUBLIC_FIREBASE_DATABASE_URL=$NEXT_PUBLIC_FIREBASE_DATABASE_URL \
    NEXT_PUBLIC_FIREBASE_PROJECT_ID=$NEXT_PUBLIC_FIREBASE_PROJECT_ID \
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=$NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET \
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=$NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID \
    NEXT_PUBLIC_FIREBASE_APP_ID=$NEXT_PUBLIC_FIREBASE_APP_ID \
    NEXT_PUBLIC_SOLANA_RPC_URL=$NEXT_PUBLIC_SOLANA_RPC_URL \
    NEXT_PUBLIC_DFLOW_PLATFORM_FEE_BPS=$NEXT_PUBLIC_DFLOW_PLATFORM_FEE_BPS \
    NEXT_PUBLIC_CDP_PROJECT_ID=$NEXT_PUBLIC_CDP_PROJECT_ID

RUN pnpm --filter @backspace/web build

ENV NODE_ENV=production

# Apply additive schema migrations before accepting traffic, then start the
# web service. `migrate deploy` is idempotent and only runs pending files.
CMD pnpm --filter @backspace/db migrate:deploy && pnpm --filter @backspace/web start

