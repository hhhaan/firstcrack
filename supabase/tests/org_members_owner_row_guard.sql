-- Owner membership row guard (20261214150000_org_members_owner_row_guard.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/org_members_owner_row_guard.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('b0000000-0000-4000-8000-000000000001','org-owner@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('b0000000-0000-4000-8000-000000000002','org-m1@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('b0000000-0000-4000-8000-000000000003','org-m2@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('b0000000-0000-4000-8000-000000000004','org-m3@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
UPDATE public.profiles SET plan = 'enterprise' WHERE id = 'b0000000-0000-4000-8000-000000000001';

-- Owner fills the five seats (owner + four pending invites), then tries to drop its own row.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
DECLARE n integer;
BEGIN
  PERFORM public.create_org_invite('owner_guard_token_00000001');
  PERFORM public.create_org_invite('owner_guard_token_00000002');
  PERFORM public.create_org_invite('owner_guard_token_00000003');
  PERFORM public.create_org_invite('owner_guard_token_00000004');
  DELETE FROM public.organization_members WHERE user_id = 'b0000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'owner cannot delete its own membership row';
  BEGIN
    PERFORM public.create_org_invite('owner_guard_token_00000005');
    RAISE EXCEPTION 'sixth seat accepted';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM = 'seat_limit_reached', 'seat limit still counts the owner: ' || SQLERRM;
  END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SELECT public.redeem_org_invite('owner_guard_token_00000001') IS NOT NULL AS m1_joined;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SELECT public.redeem_org_invite('owner_guard_token_00000002') IS NOT NULL AS m2_joined;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
SELECT public.redeem_org_invite('owner_guard_token_00000003') IS NOT NULL AS m3_joined;

-- A member cannot remove the owner or another member, but can leave.
DO $$
DECLARE n integer;
BEGIN
  DELETE FROM public.organization_members WHERE user_id = 'b0000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'member cannot delete the owner row';
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
DO $$
DECLARE n integer;
BEGIN
  DELETE FROM public.organization_members WHERE user_id = 'b0000000-0000-4000-8000-000000000003';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'member cannot delete another member';
  DELETE FROM public.organization_members WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 1, 'member can leave';
END $$;

-- The owner can remove another member.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
DECLARE n integer;
BEGIN
  DELETE FROM public.organization_members WHERE user_id = 'b0000000-0000-4000-8000-000000000003';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 1, 'owner can remove a member';
END $$;
RESET ROLE;

DO $$ BEGIN
  ASSERT (SELECT array_agg(user_id ORDER BY user_id) FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.org_id
    WHERE o.owner_id = 'b0000000-0000-4000-8000-000000000001')
    = ARRAY['b0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000004']::uuid[],
    'owner and the untouched member remain';
END $$;
ROLLBACK;
