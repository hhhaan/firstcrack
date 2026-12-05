# firstcrack-api: Edge ↔ database contract

The Edge Function talks to the database through two functions only. Both run as the gateway
LOGIN role (member of `firstcrack_mcp_gateway`), each in its own short transaction.
Design and reasons: `docs/research/open-api-p0-design.md` in the main checkout (gitignored, 2.4 and 3).
Public field names: the docs PR pages under
`../fc-landing-api-docs/apps/docs/src/content/docs/en/api/reference/*.mdx`. The response shapes below must
match those pages; if a page and this file disagree, raise it instead of guessing.

## Call order per request

1. Edge validates method (`GET`), `Origin` absent, path, query params, key format
   `^fcsk_live_[A-Za-z0-9_-]{43}$`, cursor signature. Failures end here, no DB call.
2. `hash = hex(sha256(utf8(key)))`.
3. `SELECT private.api_key_hit($1)` — commits on its own.
4. `SELECT private.api_read($1, $2, $3::jsonb)` — `transaction_read_only` is set inside.

Neither function raises for expected cases. Both return `jsonb`.

## `private.api_key_hit(p_hash text) returns jsonb`

| Result | Meaning |
| --- | --- |
| `{"ok": true}` | Counted, under both limits |
| `{"error": "invalid_key"}` | No key with this hash |
| `{"error": "rate_limited", "retry_after": <int seconds, 1..60>}` | Over 60/min per key or the workspace limit |

Limits are constants at the top of the function: per key 60/min, per workspace 180/min
(user decision 2026-12-03 — keep it one constant).

## `private.api_read(p_hash text, p_op text, p_args jsonb) returns jsonb`

Success: `{"data": <payload>}`. Failure: `{"error": "<code>"}` where code is one of
`invalid_key`, `insufficient_plan`, `not_found`, `curve_not_found`, `invalid_request`.

### List ops

Args (all optional except `limit`):

```json
{ "limit": 50, "updated_since": "2026-12-01T00:00:00Z", "after": { "updated_at": "...", "id": "uuid" } }
```

- `limit` 1..100 (Edge default 50). Edge omits absent keys (never sends `null`) and lowercases every uuid.
- Order `(updated_at, id)` ascending. `updated_since` is inclusive (`updated_at >= updated_since`).
  `after` is the decoded cursor: rows strictly after `(updated_at, id)`.
- Payload: `{"items": [...], "next": {"updated_at": "...", "id": "..."} | null}`.
  `next` is set only when more rows exist. Edge signs it into `next_cursor`.
  `next.updated_at` is the `to_jsonb(timestamptz)` text of the last row (microseconds kept). Edge never
  reparses it, and sends it back unchanged as `after.updated_at`, so compare it as `timestamptz`.
- `limit` must be a JSON integer (a string `"5"` is `invalid_request`). Unknown arg keys, and the roast filters
  on any op other than `roasts.list`, are `invalid_request`. All timestamps come back with a `+00:00` offset
  (the function pins `timezone = UTC`).

| op | Extra args | Item shape |
| --- | --- | --- |
| `beans.list` | | bean (docs `beans.mdx`) |
| `blends.list` | | blend with `components` |
| `roasts.list` | `roasted_from`, `roasted_to` (`YYYY-MM-DD`), `bean_id`, `profile_id` (uuid) | roast (docs `roasts.mdx`) |
| `profiles.list` | | profile |
| `cuppings.list` | | cupping with `samples` |
| `products.list` | | product |
| `orders.list` | | order (MCP `list_orders` DTO, no buyer, amounts, tracking) |

`roasted_from`/`roasted_to` dates are read in one constant timezone `API_DATE_TZ = 'Asia/Seoul'`
(user decision 2026-12-03; there is no stored workspace timezone).

### Single-row ops

Args `{"id": "<uuid>"}`. Payload: the same item shape as the list. Missing row or another workspace's
row → `{"error": "not_found"}`.

`beans.get`, `blends.get`, `roasts.get`, `profiles.get`, `cuppings.get`, `products.get`.

### Other ops

| op | Args | Payload |
| --- | --- | --- |
| `me` | `{}` | `{"workspace": {"id", "name"}, "plan", "key": {"name", "scope"}}` |
| `plans` | `{"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}` (≤ 92 days, Edge checks too) | `{"days": [...]}` as in docs `plans.mdx`. Edge returns `days` unchanged. A recurring instance with no stored row has `id` `"<rule uuid>:<YYYY-MM-DD>"` (the app's own id), not a uuid; only stored batches have uuid ids |
| `stock.green` / `stock.roasted` / `stock.products` | `{}` | `{"items": [...]}`, every row (no paging). Edge answers `{items, next_cursor: null}`. Field names follow docs `inventory.mdx`, not the MCP DTO: green `bean_id, name, on_hand_grams, low_stock_threshold_grams`; roasted `bean_id, blend_id, on_hand_grams`; products `product_id, name, sku, is_active, on_hand_units` |
| `roast_curve_path` | `{"id": "<uuid>"}` | `{"key": "profiles/<owner uuid>/<roast uuid>.tsv"}`. `curve_not_found` when `tsv_path` is empty or differs from that key. `not_found` when the roast is not visible |

Unknown op or malformed args → `{"error": "invalid_request"}`.

## HTTP mapping (Edge)

| DB / Edge result | HTTP |
| --- | --- |
| `invalid_request` | 400 |
| `invalid_key` | 401 |
| `Origin` header present | 403 `browser_not_allowed` |
| `insufficient_plan` | 403 |
| `not_found`, `curve_not_found` | 404 |
| non-GET | 405 `method_not_allowed` |
| curve > 5 MB or > 20,000 points | 422 `curve_too_large` |
| `rate_limited` | 429 + `Retry-After` |
| flag off, DB or R2 unreachable | 503 `unavailable` |

Body for errors: `{"error": {"code": "...", "message": "..."}}`. All responses `Cache-Control: no-store`.

Any other DB result (null, unknown `error`, missing `data`, wrong payload shape) and any thrown DB/R2 error
is a server fault: 503 `unavailable` and one Sentry report tagged `stage`.
