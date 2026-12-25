# Supabase — agent handbook

**Audience:** coding agents  
**Root rules:** project `AGENTS.md` (secrets, `pnpm types:gen`, no `VITE_*` secrets)

---

## Purpose

Schema lives in `supabase/migrations/`. Privileged network and secret handling live in `supabase/functions/`. The desktop client uses the anon key + user JWT only.

---

## Edge function catalog

| Function | Auth | Role | Key files |
|----------|------|------|-----------|
| `get-upload-url` | user JWT | R2 PUT presign (`profile`/`bbp`); owner or `has_workspace_access`. Optional `byteSize` (max 20 MB) is signed as the exact length | `functions/get-upload-url/index.ts`, `_shared/r2.ts` |
| `get-download-url` | user JWT | R2 GET presign; key must match owned profile shape | `functions/get-download-url/index.ts` |
| `firstcrack-mcp` | independent opaque MCP bearer; disabled by default, `verify_jwt=false` | Selected-workspace reads; inventory/production writes require new write scope and separate default-off gate. Migration/activation requires verification and approval | `functions/firstcrack-mcp/`, `_shared/mcp-oauth/`, `../docs/agent/firstcrack-mcp.md`, `../docs/agent/mcp-inventory-production.md` |
| `firstcrack-oauth` | public S256 PKCE endpoints; internal consent/grant routes verify native first-party JWT; disabled by default, `verify_jwt=false` | Independent opaque access/rotating refresh tokens, private grants and user revocation; never exports native tokens | `functions/firstcrack-oauth/`, `_shared/mcp-oauth/` |
| `firstcrack-api` | Open API key `fcsk_live_…` (SHA-256 only in DB); disabled by default (`FIRSTCRACK_API_ENABLED`), `verify_jwt=false`; GET only, `Origin` → 403 | Public read REST `/v1/*` via `private.api_key_hit` then `private.api_read` (gateway LOGIN `FIRSTCRACK_API_DATABASE_URL`); curves from R2 with a read-only token | `functions/firstcrack-api/` (`CONTRACT.md`, `README.md`), `_shared/mcp-oauth/postgres.ts` |
| `channel-connect` | user JWT | Validate Naver/Shopify creds; store connection + secrets (service role) | `functions/channel-connect/` |
| `channel-disconnect` | user JWT | Delete connection (orders kept) | `functions/channel-disconnect/` |
| `delete-account` | user JWT + typed email | Delete the caller's own account: R2 `profiles/{uid}/`, Storage `{uid}/` in every bucket, then the auth user (rows cascade). Refuses with 409 while a subscription runs or the caller owns a team with members. R2 token needs list and delete | `functions/delete-account/` |
| `channel-products` | user JWT | List a connection's platform catalog for SKU mapping (#131); secrets stay server-side, Naver returns `[]` | `functions/channel-products/` |
| `cafe24-oauth-start` | user JWT | Signed OAuth state → authorize URL | `functions/cafe24-oauth-start/` |
| `cafe24-oauth-callback` | public redirect | Code exchange → parks the grant in `cafe24_oauth_pending` and shows a code (old apps: connection + secrets) | `functions/cafe24-oauth-callback/` |
| `cafe24-oauth-confirm` | user JWT of the starter + that code | Parked grant → connection + secrets | `functions/cafe24-oauth-confirm/` |
| `order-sync` | user JWT **or** `x-cron-secret` (`verify_jwt = false`) | Pull/upsert orders; token refresh | `functions/order-sync/`, `_shared/channels/*` |
| `order-webhook` | platform signature (**`verify_jwt = false` — deploy `--no-verify-jwt`**) | Push ingest; topic-routed, idempotent per `X-Shopify-Webhook-Id` | `functions/order-webhook/`, `_shared/webhook-auth.ts`, `_shared/channels/shopify-webhook.ts` |
| `order-dispatch` | user JWT (+ workspace/org rules) | Mark shipped on platform (connection must have the order's owner and platform); `order_dispatches`; takes the `order_sync_runs` run lock (`trigger='dispatch'`) | `functions/order-dispatch/`, `_shared/channels/run-lock.ts` |
| `create-polar-checkout` | user JWT | Polar checkout URL | `functions/create-polar-checkout/` |
| `polar-webhook` | Polar HMAC | **Only** path that mutates `subscriptions` / plan fields; Slack payment notify; Sentry on error | `functions/polar-webhook/`, `_shared/slack.ts`, `_shared/sentry.ts` |
| `notify-signup` | DB webhook secret | Slack new-user | `functions/notify-signup/`, `_shared/slack.ts` |
| `notify-machine-incident` | first-party user JWT + verified workspace owner | Korean machine incident status; service-only durable claims/rate limits; separately provisioned server-only `MACHINE_SLACK_WEBHOOK_URL` to `#machine-alerts` (`C0CS2KJDA4W`) | `functions/notify-machine-incident/`, `../docs/agent/sentry.md` |
| `notify-roast` | DB webhook secret | Slack on every completed roast save; asynchronous and nonblocking | `functions/notify-roast/`, `../docs/agent/roast-slack-notifications.md` |
| `coffee-futures` | public | Yahoo `KC=F` proxy (short cache) | `functions/coffee-futures/` |
| `get-cupping-session` | invite token | Public cupping payload; own scorecards only with the `participantId` from `claim` | `functions/get-cupping-session/` |
| `submit-cupping` | invite/owner | Claim seat / batch publish / legacy sample upsert. A seat resumes only by `participantId`; a taken name returns 409 `name_taken` | `functions/submit-cupping/` |
| `get-cupping-results` | results/invite token | Aggregated results. An invite the owner revoked, other than by ending the session, returns 410 `revoked` | `functions/get-cupping-results/` |

Secrets: `SLACK_WEBHOOK_URL` (signup + payment + roast saves), separate `MACHINE_SLACK_WEBHOOK_URL` (machine incidents only; provisioned separately for `#machine-alerts`, never overwritten by Edge deployment or copied from release/shared webhooks), optional `SENTRY_DSN` for Edge.

Shared modules: `functions/_shared/auth.ts`, `r2.ts`, `channels/*`, `webhook-auth.ts`, `cupping-score.ts`, `slack.ts`.

---

## Auth emails

Hosted Auth still sends the default GoTrue bodies unless templates are patched. HTML lives in `supabase/templates/` (ox tokens, English). Local `config.toml` `[auth.email.template.*]` points at those files.

```bash
node scripts/auth-email-templates.mjs          # rewrite HTML from the script SSoT
SUPABASE_ACCESS_TOKEN=… node scripts/auth-email-templates.mjs --apply
```

`--apply` PATCHes project `vjdgdolfxvnxushxrmff` subjects + HTML and sets `uri_allow_list` to localhost callbacks + `firstcrack://auth/callback` + `https://firstcrackiscoming.com/**`. It does not touch SMTP.

Hosted SMTP (2026-11-04): Resend `smtp.resend.com:465`, user `resend`, From `First Crack <noreply@mail.firstcrackiscoming.com>`. Sending domain `mail.firstcrackiscoming.com` (Tokyo `ap-northeast-1`), DNS via Cloudflare Domain Connect. Password is the Resend sending API key in the Auth SMTP settings — never commit it.

## Env secrets (names only — never commit values)

| Area | Env names (typical) |
|------|---------------------|
| R2 | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` |
| Open API | `FIRSTCRACK_API_ENABLED`, `FIRSTCRACK_API_DATABASE_URL`, `FIRSTCRACK_API_CURSOR_SECRET`, `FIRSTCRACK_API_R2_ACCESS_KEY_ID`, `FIRSTCRACK_API_R2_SECRET_ACCESS_KEY` |
| Channels | `ORDER_SYNC_CRON_SECRET`, `CAFE24_CLIENT_ID`, `CAFE24_CLIENT_SECRET`, `CAFE24_REDIRECT_URI`, `CAFE24_OAUTH_STATE_SECRET`, Shopify/Cafe24 webhook secrets |
| Billing | `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET` |
| Ops | `MACHINE_SLACK_WEBHOOK_URL` (server-only `#machine-alerts` incoming webhook; workspace `T0B5C2586RX`, channel `C0CS2KJDA4W`; provision separately, no deploy-time overwrite or fallback), `NOTIFY_ROAST_SECRET` (also guards notify-signup; same value as Vault `notify_roast_secret`; URL in Vault `notify_roast_url`) |
| Platform | `SUPABASE_SERVICE_ROLE_KEY` (server only) |

Presign expiry: **300s** (`_shared/r2.ts`). Profile keys: `profiles/{uuid}/{uuid}(.bbp)?.tsv`.

---

## Write authority (do not invent)

| Data | Allowed writers |
|------|-----------------|
| R2 objects | Client PUT/GET only via presigned URLs from get-*-url EFs |
| `sales_channel_secrets`, `cafe24_oauth_pending` | Edge service role only (RLS on, no authenticated grant) |
| `subscriptions`, billing columns on `profiles` | `polar-webhook` (client write locked by migrations) |
| `profiles.simulator_enabled`, `created_at` (trial start), `country_code` | service role only (client values are ignored, frozen with billing columns) |
| `profiles` delete | none directly: no client policy or grant, the row cascades from `auth.users` |
| `auth.users` delete (account deletion) | `delete-account` only; every user-owned table cascades from `auth.users` or `profiles` (`20261219120000_*`) |
| Multi-ledger stock | RPCs: `save_roast_op`, `insert_stock_events_batch`, `upsert_roasted_inbound`, `insert_packaging_op`, `insert_roasted_stock_events_batch`, `fulfill_order`, `cancel_order` |
| Channel orders upsert | `order-sync` / `order-webhook` adapters |
| Cupping public | Invite/results tokens via cupping EFs — do not open anon table RLS |

---

## Migration themes

Filenames under `supabase/migrations/` (group by prefix):

- **Inventory / stock:** `*stock*`, `*inventory*`, `*roasted_stock*`, `*products_and_stock*`
- **Orders / channels:** `*orders*`, `*sales_channel*`, `*order_dispatch*`
- **Workspaces / org:** `*workspace*`, `*org_*`
- **Plan / schedule:** `*plan*`, `*rrule*`, `*recurrence*`
- **Billing / gates:** `*polar*`, `*subscription*`, `*batch_gate*`, `*readonly*`, `*trial*`
- **Cupping:** `*cupping*`
- **RLS / grants:** `*rls*`, `*grant*`, `workspace_security`

## Local apply (before commit)

Docker is for this check only. App dev stays on the hosted project (`VITE_SUPABASE_URL`). CI does not run this reset.

A new or edited file under `supabase/migrations/` is applied on the local Supabase stack before commit:

1. Docker is running.
2. From the repo root: `supabase start`. `config.toml`: API `54321`, Postgres `54322`, `major_version = 15`.
3. `supabase db reset --local` replays every file in `supabase/migrations/` onto an empty local database.
4. Done when that command exits 0. Then `supabase stop` unless another local check follows in the same session.

Exit 0 means the chain applies in order (syntax, functions, grants). The local database has no production rows, Auth users, R2, or Polar.

Production apply stays on the release path: `release.yml` → `deploy-migrations.yml` `supabase db push`. Pending files on `main` sit until the next `pnpm release`. Hotfix without a desktop build: Actions → Deploy migrations → `confirm=deploy`, from `main` or a `v*` tag only. A laptop does not `db push` or `db reset --linked`.

After the local reset succeeds, schema migrations update `src/shared/types/database.types.ts` in the same commit. `pnpm types:gen` reads the **linked** project, so it sees a migration only after that project has it. Until then, generate from the local stack and keep the alias append:

```bash
supabase gen types typescript --local > src/shared/types/database.types.ts
node scripts/append-db-aliases.mjs
```

Pre-commit blocks a staged migration without that types file. RLS/GRANT-only migrations use `SKIP_TYPES_GEN=1` and still require the local reset.

Push hook and CI gate (`scripts/check-migration-rls.mjs`): every file name must be `YYYYMMDDHHMMSS_name.sql`, every created table must enable RLS, and a **new** migration with `CREATE TABLE` must contain `GRANT ... TO authenticated` in the same file, or opt out with a `-- skip-grant-check: <reason>` comment (service_role-only tables like `sales_channel_secrets`).

---

## Agent invariants

1. Never put service role, R2, channel, or Polar secrets in the Vite client.
2. Prefer `SECURITY INVOKER` RPCs so RLS still applies (existing stock RPCs follow this).
3. New Edge Function: put shared crypto/auth in `_shared/`; document auth mode in this table.
4. Deploy: `supabase functions deploy <name>` after reviewing JWT verify settings for that function.
   Functions without a block default to `verify_jwt = true` (e.g. `channel-products`).
   `order-webhook` and `order-sync` use `verify_jwt = false`: deploy both with
   `--no-verify-jwt`. The webhook verifies the platform signature/secret; sync verifies
   `x-cron-secret` or calls `getAuthenticatedUser` for a manual user JWT. The pg_cron
   request sends only `x-cron-secret`, without an Authorization header. A valid cron
   secret authorizes a sweep across all active connections, without a user filter.
5. A service-role EF bypasses RLS, so it must resolve the **workspace owner** for any
   `user_id` it writes — RLS is `has_workspace_access(user_id)`, not `auth.uid() = user_id`.
   Use `resolveWorkspaceOwner` (`_shared/auth.ts`); it verifies a client-supplied owner id
   with the same predicate. Writing `auth.uid()` creates rows a member can never see.
6. Client-writable columns are a security boundary: `sales_channel_connections` grants
   `authenticated` only `SELECT`, `DELETE` and `UPDATE (auto_fulfill_on_shipped, updated_at)`
   (`20260801000000_*`). Never widen it back to a table-level UPDATE — EF-owned columns
   (`poll_cursor`, `shop_identifier`, `status`, …) must stay service-role only.
7. A foreign key proves existence, not ownership. A table with `user_id` that references another owned row
   needs `enforce_same_owner_references` (`20261224010000_*`), and a service-role read that follows a
   client-writable id must also filter by the owner's `user_id`. Plan batches and blend components take their
   owner from the day plan or the blend, and the owner of a bean, blend, profile, rule or day plan never changes
   (`20261224050000_*`).
8. Do not "fix" stock by direct table edits in EF unless matching existing inbound-actions patterns and idempotency indexes.

Frontend domain guides: `docs/agent/*.md`, inventory SSoT `docs/inventory-architecture.md`.
