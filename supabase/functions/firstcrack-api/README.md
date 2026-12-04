# firstcrack-api operator runbook

Public read REST API (`https://api.firstcrackiscoming.com/v1/*`). The landing proxy forwards
`/v1/<rest>` to `${SUPABASE_URL}/functions/v1/firstcrack-api/v1/<rest>`. The DB side is in
`CONTRACT.md`. The spec served at `/v1/openapi.json` is `openapi.ts` in this folder (a TS module because `--use-api` deploys cannot ship static files). Edit that file and the
router (`routes.ts`) together; `openapi.test.ts` fails when their paths differ.

The function is off by default. With `FIRSTCRACK_API_ENABLED` unset, every `GET` answers
`503 unavailable` and other methods answer `405`. This lets it deploy before the migration and secrets exist:
the deploy probe (`POST /functions/v1/firstcrack-api`) gets `405`.

## Order

1. Apply the Open API migrations (`private.api_key_hit`, `private.api_read`) and run `pnpm types:gen`.
2. Deploy the function (main push does it). The flag stays off.
3. Create the LOGIN role and set the secrets below.
4. Deploy the landing proxy for `api.firstcrackiscoming.com/v1/*`. Add the custom domain to Pages `fc-landing`, then a
   Cloudflare rate limiting rule: `http.host eq "api.firstcrackiscoming.com"`, 120 requests per minute per IP, action
   Block (user decision 2026-12-04). It covers requests with no key or a wrong key, which never reach the DB limits.
   If the zone's plan only offers a 10-second period, use 20 per 10 seconds.
5. Create a test key and run the checks below with the flag on.

## 1. LOGIN role (SQL editor, as `postgres`)

The role is a member of `firstcrack_mcp_gateway` only. It must not be a member of `firstcrack_api_keys`,
`firstcrack_mcp_store`, `firstcrack_mcp_data`, `firstcrack_mcp_writer`, `firstcrack_mcp_issuer`,
`service_role` or `authenticated`. The function checks this before its first query and refuses to run
otherwise (`_shared/mcp-oauth/postgres.ts`). Use its own password, not the MCP gateway credential.

```sql
-- Generate the password outside the repo, e.g. `openssl rand -base64 36`, and keep it out of history.
CREATE ROLE firstcrack_api_login LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
    PASSWORD '<generated>';
GRANT firstcrack_mcp_gateway TO firstcrack_api_login;
ALTER ROLE firstcrack_api_login SET lock_timeout = '1s';
ALTER ROLE firstcrack_api_login SET statement_timeout = '5s';
ALTER ROLE firstcrack_api_login SET idle_in_transaction_session_timeout = '5s';

-- Expect: gateway t, every other column f.
SELECT pg_has_role('firstcrack_api_login', 'firstcrack_mcp_gateway', 'USAGE') AS gateway,
       pg_has_role('firstcrack_api_login', 'firstcrack_api_keys', 'MEMBER') AS api_keys,
       pg_has_role('firstcrack_api_login', 'firstcrack_mcp_data', 'MEMBER') AS data_owner,
       pg_has_role('firstcrack_api_login', 'firstcrack_mcp_store', 'MEMBER') AS store_owner,
       pg_has_role('firstcrack_api_login', 'firstcrack_mcp_issuer', 'MEMBER') AS issuer,
       pg_has_role('firstcrack_api_login', 'service_role', 'MEMBER') AS service_role,
       pg_has_role('firstcrack_api_login', 'authenticated', 'MEMBER') AS authenticated;
SELECT rolname, rolconfig FROM pg_roles WHERE rolname = 'firstcrack_api_login';
```

## 2. Secrets (`supabase secrets set …`, project `vjdgdolfxvnxushxrmff`)

| Secret | Value |
| --- | --- |
| `FIRSTCRACK_API_DATABASE_URL` | DSN for `firstcrack_api_login`, same host and pooler form as `FIRSTCRACK_MCP_DATABASE_URL`. TLS is required except on localhost |
| `FIRSTCRACK_API_CURSOR_SECRET` | 32+ random characters (`openssl rand -base64 48`). Rotating it invalidates every `next_cursor` in flight (clients get `400` and restart the page walk) |
| `FIRSTCRACK_API_R2_ACCESS_KEY_ID`, `FIRSTCRACK_API_R2_SECRET_ACCESS_KEY` | A new Cloudflare R2 API token with **Object Read only**, scoped to the profiles bucket. Do not reuse `R2_ACCESS_KEY_ID`, which can presign uploads |
| `R2_ACCOUNT_ID`, `R2_BUCKET_NAME` | Already set for the presign functions; shared |
| `FIRSTCRACK_API_ENABLED` | `true` to turn the API on. Set this last |

Secrets reach the function on its next cold start; `supabase secrets set` restarts it.
Set the cursor secret, DB URL and R2 token before the flag. With the flag on and any of them missing,
the affected requests answer `503` and report to Sentry (`function:firstcrack-api`, tag `stage`).

## 3. Verify with a test key

Create a key on a Pro+ test account at `/account/api-keys`. Keep it in your shell only.

```bash
export FIRSTCRACK_API_KEY='fcsk_live_…'
BASE=https://api.firstcrackiscoming.com/v1   # or "$SUPABASE_URL/functions/v1/firstcrack-api/v1"
curl -si "$BASE/me" -H "Authorization: Bearer $FIRSTCRACK_API_KEY"                 # 200, workspace + plan
curl -si "$BASE/roasts?limit=2" -H "Authorization: Bearer $FIRSTCRACK_API_KEY"     # 200, next_cursor set when more exist
curl -si "$BASE/roasts/<id>/curves" -H "Authorization: Bearer $FIRSTCRACK_API_KEY" # 200 BT/ET only, or 404 curve_not_found
curl -si "$BASE/me"                                                                # 401 invalid_key
curl -si "$BASE/me" -H "Authorization: Bearer $FIRSTCRACK_API_KEY" -H 'Origin: https://x.example'  # 403 browser_not_allowed
curl -si -X POST "$BASE/me"                                                        # 405
curl -s "$BASE/openapi.json" | head -c 200                                         # spec, no key needed
```

Also check: `Cache-Control: no-store` on every response; a 61st call in one minute returns `429` with
`Retry-After`; a key deleted on the account page returns `401` on the next call; the same key on a plan below
Pro+ returns `403 insufficient_plan`.

## Rollback

Unset the flag or set it to anything but `true`:

```bash
supabase secrets set FIRSTCRACK_API_ENABLED=false --project-ref vjdgdolfxvnxushxrmff
```

Every `GET` then returns `503 unavailable`. Keys stay; turning the flag back on restores them. To cut the
database path as well, `ALTER ROLE firstcrack_api_login NOLOGIN;` (or rotate its password). To cut curve
reads only, revoke the R2 token in Cloudflare; curve requests then return `503` and other endpoints keep working.

## Notes

- Each request makes exactly two DB calls (`api_key_hit`, then `api_read`), each its own transaction.
  The first request of each isolate also runs the role check once.
- Keys and their hashes are never logged or sent to Sentry. `_shared/sentry.ts` also redacts any
  `fcsk_live_…` value that slips into a message.
- Changes under `_shared/` redeploy and probe every Edge Function on the next main push.
