# Workspace identity & auth (agent)

**Audience:** coding agents  
**Date:** 2026-07-21  
**Note:** `docs/team-workspaces.md` is a **stale Korean design** (header still says pre-implementation). Prefer this file + live code.

---

## Purpose

Multi-seat teams share the **owner account's data**. There is no `org_id` column on domain tables. Access is RLS `has_workspace_access(target_owner)` + client queries keyed by **workspace owner id**.

---

## Primary trees

| Concern | Path |
|---------|------|
| Auth session store | `src/shared/store/auth.ts` |
| Workspace store | `src/shared/store/workspace.ts` (`fc_workspace` persist; `activeOwnerId`) |
| Resolve owner id | `resolveWorkspaceOwnerId` in workspace store; **`useActiveWorkspace`** in `src/entities/organization/model.ts` |
| Memberships API/queries | `src/entities/organization/api.ts`, `queries.ts`, `types.ts` |
| Team invite | `src/features/team-invite/` |
| Login / OAuth / email signup | `src/features/auth/`, `src/views/login/Login.tsx` |
| DB | migrations `*workspaces*`, `workspace_security`, org role/directory |

---

## Mental model

```
auth.user.id          = who is logged in
workspaceOwnerId      = whose data we read/write (self or team owner)
activeOwnerId (store) = null ⇒ self; else selected owner (must be in memberships)
```

`resolveWorkspaceOwnerId(active, auth, membershipOwnerIds)`:

- null/self → auth user
- foreign id in memberships → that owner
- foreign id not in memberships → fall back to self

`useActiveWorkspace` **blocks** foreign workspace until memberships load (`workspaceOwnerId === ''`) to avoid a flash of personal data / wrong writes.

```ts
const { workspaceOwnerId, isWorkspaceReady, isForeignWorkspace, authUserId } = useActiveWorkspace();
// queries: useX(isWorkspaceReady ? workspaceOwnerId : '')
// mutations: if (!isWorkspaceReady || !workspaceOwnerId) throw ...
```

---

## Write identity invariants

1. **All domain rows** (`user_id`) stay owned by the workspace owner — members write owner rows through RLS, not their own personal copy.
2. **Never** use `auth.user.id` alone for list filters / inserts when a foreign workspace can be active — use `workspaceOwnerId`.
3. **Gate** mutations on `isWorkspaceReady` (see `useFulfillOrder`, `useCancelOrder`, roast save flow).
4. **Host plan** for feature gates on foreign workspaces comes from membership `owner_plan` hydrated into `ownerPlanById` (not the member's personal plan).
5. **Account change** (sign-out, session loss or another user id) clears the whole React Query cache before the new user is set. A token refresh for the same user keeps it. Session loss also clears auth state without inferring the cause. Preserve workspace selection; auth regression tests live in `src/shared/store/auth.test.ts`.

---

## Team invite flow

- Features under `src/features/team-invite/` create/redeem/remove invites.
- Tokens are copy/paste style (similar precedent: cupping invites) — no email sender required in desktop path.
- Org tables: `organizations`, `organization_members`, `organization_invites` (see migrations).

Owner: one org per owner (`organizations.owner_id` unique). Plan SSoT remains `profiles.plan` (billing columns client-frozen — see `supabase/AGENTS.md`).

---

## Device-local settings per account

Roastery location is stored per account and pricing overheads per workspace owner. Older versions kept one value for the whole device: the first account that reads it after the update takes it over and the old key is removed.

---

## Account deletion

Settings → Account → Delete account (`src/features/delete-account/`) calls the `delete-account` Edge Function after the user types their account email.

- The function refuses with 409 while a subscription still renews or has paid time left (`active_subscription`), and while the caller owns a team with other members (`team_has_members`). Workspace rows belong to the owner, so deleting an owner deletes the team's data.
- Order: R2 `profiles/{uid}/`, Storage `{uid}/` in every bucket, the blocker check again, blocking rows, then `auth.admin.deleteUser`. Every user-owned table cascades from `auth.users` or `profiles`; a new table with a user foreign key needs `ON DELETE CASCADE` or `SET NULL`, or deletion fails.
- After the server confirms, the app removes that account's data from the device, even if sign-out then fails: the remembered email, roastery location, pricing overheads, catalog visibility, and pending roasts, charges and curve files of its workspace. A roast it recorded for another owner's workspace stays for that team. Ordinary sign-out keeps all of these.
- Deletion is immediate. Sentry, Slack, Polar and Resend keep their own copies.

---

## Secrets

- No secrets in `VITE_*` (bundled).
- Supabase anon key is public by design; service role never in client.
- OAuth deep link: `src/features/auth/` — keep redirect handling platform-safe. Accept only a PKCE `code`; never call `setSession` with tokens from the URL, because any web page can open `firstcrack://`.
- Email signup lives in the desktop login screen (`signUpWithEmail`). Confirmation `emailRedirectTo` is `https://firstcrackiscoming.com/auth/callback?next=/`. After signup the app shows check-inbox, then sign-in.

---

## Agent do / don't

**Do**

- Call `useActiveWorkspace` (or pass `workspaceOwnerId` from a parent that did)
- Invalidate query keys built with the **same** owner id used for the write

**Don't**

- Add `org_id` columns "for clarity" without an explicit migration program
- Fall back to auth user while `activeOwnerId` is foreign and memberships still loading
- Trust stale `docs/team-workspaces.md` status line ("not implemented")
