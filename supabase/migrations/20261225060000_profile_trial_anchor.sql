-- The trial starts at profiles.created_at, and the charge ledger, machine binding and trial grants cascade
-- from the profile. A client that rewrote created_at, or deleted and re-inserted its profile, got a new trial
-- and an empty quota.
-- skip-grant-check: no new tables.

-- Latest body is 20261015140000 (search_path pinned later). Adds created_at and country_code.
create or replace function public.protect_profiles_billing_columns()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  -- Authenticated clients have auth.uid(); service_role sessions typically have none.
  if auth.uid() is null then
    return new;
  end if;

  -- Client values are replaced, not refused, so a client that sends the whole row can still save.
  if tg_op = 'INSERT' then
    new.plan := 'trial';
    new.polar_customer_id := null;
    new.simulator_enabled := false;
    new.created_at := now();
    new.country_code := null;
    return new;
  end if;

  new.plan := old.plan;
  new.polar_customer_id := old.polar_customer_id;
  new.simulator_enabled := old.simulator_enabled;
  new.created_at := old.created_at;
  new.country_code := old.country_code;
  return new;
end;
$$;

-- Accounts are deleted only by the delete-account function: it removes auth.users and the profile cascades.
-- Client INSERT stays for an account that has no profile. Otherwise the primary key refuses it.
drop policy if exists "Users can delete own profile" on public.profiles;
revoke delete on public.profiles from anon, authenticated;
