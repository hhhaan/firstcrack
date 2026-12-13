-- Isolated local database only. Everything rolls back.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/org_invite_redeem_plan.sql
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('e1400000-0000-4000-8000-000000000001', 'invite-owner@test.local'),
  ('e1400000-0000-4000-8000-000000000002', 'invite-member-a@test.local'),
  ('e1400000-0000-4000-8000-000000000003', 'invite-member-b@test.local'),
  ('e1400000-0000-4000-8000-000000000004', 'invite-member-c@test.local'),
  ('e1400000-0000-4000-8000-000000000005', 'invite-event-owner@test.local');
UPDATE public.profiles SET plan = 'team' WHERE id = 'e1400000-0000-4000-8000-000000000001';
UPDATE public.profiles SET plan = 'trial-event' WHERE id = 'e1400000-0000-4000-8000-000000000005';
INSERT INTO public.trial_event_grants (user_id, started_at, ends_at)
  VALUES ('e1400000-0000-4000-8000-000000000005', now() - interval '1 day', now() + interval '1 day')
  ON CONFLICT (user_id) DO UPDATE SET started_at = excluded.started_at, ends_at = excluded.ends_at;

CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', p_uid, true);
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
-- Billing columns only change outside an authenticated request.
CREATE FUNCTION pg_temp.as_admin() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', '', true);
  SELECT set_config('request.jwt.claims', '', true);
$$;
CREATE FUNCTION pg_temp.redeem_error(p_uid text, p_token text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.as_user(p_uid);
  PERFORM public.redeem_org_invite(p_token);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;

DO $$
DECLARE
  owner text := 'e1400000-0000-4000-8000-000000000001';
  a text := 'e1400000-0000-4000-8000-000000000002';
  b text := 'e1400000-0000-4000-8000-000000000003';
  c text := 'e1400000-0000-4000-8000-000000000004';
  event_owner text := 'e1400000-0000-4000-8000-000000000005';
  org uuid;
  event_org uuid;
  err text;
BEGIN
  PERFORM pg_temp.as_user(owner);
  FOR i IN 1..4 LOOP
    PERFORM public.create_org_invite('redeemplantoken' || i || repeat('x', 10));
  END LOOP;
  SELECT id INTO org FROM public.organizations WHERE owner_id = owner::uuid;

  -- Team owner: redeem works.
  PERFORM pg_temp.as_user(a);
  ASSERT public.redeem_org_invite('redeemplantoken1xxxxxxxxxx') = org, 'team invite redeems';
  ASSERT EXISTS (SELECT 1 FROM public.organization_members WHERE org_id = org AND user_id = a::uuid),
    'team member added';

  -- Unchanged paths while the owner still has a team plan.
  UPDATE public.organization_invites SET revoked_at = now() WHERE token = 'redeemplantoken2xxxxxxxxxx';
  UPDATE public.organization_invites SET expires_at = now() WHERE token = 'redeemplantoken3xxxxxxxxxx';
  err := pg_temp.redeem_error(b, 'redeemplantoken2xxxxxxxxxx');
  ASSERT err = 'invite_revoked', 'revoked: ' || coalesce(err, 'ok');
  err := pg_temp.redeem_error(b, 'redeemplantoken3xxxxxxxxxx');
  ASSERT err = 'invite_expired', 'expired: ' || coalesce(err, 'ok');
  err := pg_temp.redeem_error(b, 'redeemplantoken1xxxxxxxxxx');
  ASSERT err = 'invite_already_used', 'used: ' || coalesce(err, 'ok');
  err := pg_temp.redeem_error(b, 'missingtokenxxxxxxxxxxxxx');
  ASSERT err = 'invite_invalid', 'missing: ' || coalesce(err, 'ok');
  UPDATE public.organizations SET seat_limit = 2 WHERE id = org;
  err := pg_temp.redeem_error(b, 'redeemplantoken4xxxxxxxxxx');
  ASSERT err = 'seat_limit_reached', 'seat limit: ' || coalesce(err, 'ok');
  UPDATE public.organizations SET seat_limit = 5 WHERE id = org;
  PERFORM pg_temp.as_user(owner);
  PERFORM public.create_org_invite('redeemplantoken5xxxxxxxxxx');

  -- Owner downgraded after creating the invite: redeem refuses and consumes nothing.
  PERFORM pg_temp.as_admin();
  UPDATE public.profiles SET plan = 'pro' WHERE id = owner::uuid;
  ASSERT (SELECT plan FROM public.profiles WHERE id = owner::uuid) = 'pro', 'owner downgraded';
  err := pg_temp.redeem_error(b, 'redeemplantoken5xxxxxxxxxx');
  ASSERT err = 'access_denied', 'downgraded owner: ' || coalesce(err, 'ok');
  ASSERT NOT EXISTS (SELECT 1 FROM public.organization_members WHERE org_id = org AND user_id = b::uuid),
    'no membership after downgrade';
  ASSERT (SELECT accepted_at IS NULL AND accepted_by IS NULL FROM public.organization_invites
    WHERE token = 'redeemplantoken5xxxxxxxxxx'), 'invite not consumed after downgrade';
  -- Existing members are not touched by this check.
  ASSERT EXISTS (SELECT 1 FROM public.organization_members WHERE org_id = org AND user_id = a::uuid),
    'existing member kept';

  -- Back on an invite-capable plan, the same invite works again.
  PERFORM pg_temp.as_admin();
  UPDATE public.profiles SET plan = 'enterprise' WHERE id = owner::uuid;
  ASSERT pg_temp.redeem_error(b, 'redeemplantoken5xxxxxxxxxx') IS NULL, 'enterprise invite redeems';

  -- Event trial owner: active grant redeems, expired grant refuses.
  PERFORM pg_temp.as_user(event_owner);
  PERFORM public.create_org_invite('eventplantoken1xxxxxxxxxx');
  PERFORM public.create_org_invite('eventplantoken2xxxxxxxxxx');
  SELECT id INTO event_org FROM public.organizations WHERE owner_id = event_owner::uuid;
  ASSERT pg_temp.redeem_error(c, 'eventplantoken1xxxxxxxxxx') IS NULL, 'active event trial invite redeems';
  PERFORM pg_temp.as_admin();
  UPDATE public.trial_event_grants SET started_at = now() - interval '2 days', ends_at = now() - interval '1 second'
    WHERE user_id = event_owner::uuid;
  err := pg_temp.redeem_error(b, 'eventplantoken2xxxxxxxxxx');
  ASSERT err = 'trial_event_expired', 'expired event trial: ' || coalesce(err, 'ok');
  ASSERT NOT EXISTS (SELECT 1 FROM public.organization_members WHERE org_id = event_org AND user_id = b::uuid),
    'no membership after event trial expiry';
  ASSERT (SELECT accepted_at IS NULL FROM public.organization_invites WHERE token = 'eventplantoken2xxxxxxxxxx'),
    'event invite not consumed';
END $$;
SELECT 'PASS: org invite redeem checks owner plan' AS result;
ROLLBACK;
