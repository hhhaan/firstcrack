-- An org owner could delete its own organization_members row through the table, bypassing
-- remove_org_member. Seat checks count that row, so the owner gained a seat and vanished
-- from list_org_members. is_org_owner(org_id) is true only for the current user's own org.
-- Members may still leave and owners may still remove others; nobody deletes the owner row.
-- remove_org_member is SECURITY DEFINER (BYPASSRLS owner) and is unaffected.
drop policy if exists "org_members delete owner or self" on public.organization_members;
create policy "org_members delete owner or self" on public.organization_members
  for delete using (
    (user_id = (select auth.uid()) and not public.is_org_owner(org_id))
    or (public.is_org_owner(org_id) and user_id <> (select auth.uid()))
  );
