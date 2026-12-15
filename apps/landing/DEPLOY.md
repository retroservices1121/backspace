# Landing page deployment

Create a new service in the same Railway project as `apps/web` and
`apps/admin`. The service runs Next.js 14 (newer than `apps/web`'s
Next 12 — required because Next 12's TypeScript dependency check is
incompatible with current `@types/react` packages).

We build via a Dockerfile rather than Railpack's auto-detection:
Railpack's monorepo install step bakes only `package.json` into the
install layer, which breaks pnpm's `workspace:*` resolution. The
Dockerfile copies the full workspace in one go before `pnpm install`.

| Setting | Value |
| --- | --- |
| Builder | **Dockerfile** (override Railpack) |
| Dockerfile Path | `apps/landing/Dockerfile` |
| Root Directory | `/` — repo root. **Must not** be `apps/landing/` (pnpm needs `pnpm-workspace.yaml` at root). |
| Install / Build / Start commands | **Leave blank.** The Dockerfile owns these. |
| Watch paths | `apps/landing/**`, `packages/**` |
| Port | `3001` (or set `PORT` env and Next will pick it up via the start script) |

Set NEXT_PUBLIC_SITE_URL to the public landing origin for social metadata. The page requires no database or email credentials.
