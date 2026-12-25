-- Run against a database with 20261214160000 applied. Rolls back.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/cupping_parent_owner_guard.sql
-- Owner ...01 owns the event; member ...02 belongs to the owner's workspace; attacker ...03 is any account.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'cup-owner@test.local'),
  ('c0000000-0000-4000-8000-000000000002', 'cup-member@test.local'),
  ('c0000000-0000-4000-8000-000000000003', 'cup-attacker@test.local');
INSERT INTO public.organizations (id, owner_id, name, seat_limit) VALUES
  ('c0000000-0000-4000-8000-0000000000f1', 'c0000000-0000-4000-8000-000000000001', 'Cup org', 5);
INSERT INTO public.organization_members (org_id, user_id) VALUES
  ('c0000000-0000-4000-8000-0000000000f1', 'c0000000-0000-4000-8000-000000000002');

-- Owner data: event e1, roast r1, sample s1, event invite i1. Attacker data: event e3, sample s3, invite i3, score.
SET LOCAL request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000001';
INSERT INTO public.roast_sessions (id, user_id, weight_grams, status) VALUES
  ('c0000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000001', 1000, 'completed');
SET LOCAL request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000003';
INSERT INTO public.roast_sessions (id, user_id, weight_grams, status) VALUES
  ('c0000000-0000-4000-8000-0000000000a3', 'c0000000-0000-4000-8000-000000000003', 1000, 'completed');
INSERT INTO public.cupping_events (id, user_id, title, form_snapshot) VALUES
  ('c0000000-0000-4000-8000-0000000000e1', 'c0000000-0000-4000-8000-000000000001', 'Owner table', '{}'),
  ('c0000000-0000-4000-8000-0000000000e3', 'c0000000-0000-4000-8000-000000000003', 'Attacker table', '{}');
INSERT INTO public.cupping_samples (id, event_id, user_id, roast_session_id, label) VALUES
  ('c0000000-0000-4000-8000-0000000000b1', 'c0000000-0000-4000-8000-0000000000e1',
   'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000a1', 'Owner sample'),
  ('c0000000-0000-4000-8000-0000000000b3', 'c0000000-0000-4000-8000-0000000000e3',
   'c0000000-0000-4000-8000-000000000003', NULL, 'Attacker sample');
INSERT INTO public.cupping_invites (id, token, user_id, event_id, expires_at) VALUES
  ('c0000000-0000-4000-8000-0000000000d1', 'cup-guard-owner', 'c0000000-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-0000000000e1', now() + interval '1 day'),
  ('c0000000-0000-4000-8000-0000000000d3', 'cup-guard-attacker', 'c0000000-0000-4000-8000-000000000003',
   'c0000000-0000-4000-8000-0000000000e3', now() + interval '1 day');
INSERT INTO public.cuppings (id, user_id, sample_id, scores, total_score) VALUES
  ('c0000000-0000-4000-8000-0000000000c3', 'c0000000-0000-4000-8000-000000000003',
   'c0000000-0000-4000-8000-0000000000b3', '{}', 80);

-- Attacker: every way of pointing an own row at the owner's parent is rejected.
SET LOCAL request.jwt.claims = '{"sub":"c0000000-0000-4000-8000-000000000003","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  attacker uuid := 'c0000000-0000-4000-8000-000000000003';
  owner_event uuid := 'c0000000-0000-4000-8000-0000000000e1';
  owner_sample uuid := 'c0000000-0000-4000-8000-0000000000b1';
BEGIN
  BEGIN
    INSERT INTO public.cupping_samples (event_id, user_id, label) VALUES (owner_event, attacker, 'Injected');
    RAISE EXCEPTION 'attack 1 accepted: sample planted in another owner''s event';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    INSERT INTO public.cuppings (user_id, sample_id, scores, total_score, cupped_by, source)
      VALUES (attacker, owner_sample, '{}', 99.5, 'Q Grader', 'invite');
    RAISE EXCEPTION 'attack 2 accepted: score planted on another owner''s sample';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    INSERT INTO public.cupping_invites (token, user_id, event_id, expires_at)
      VALUES ('cup-guard-planted', attacker, owner_event, now() + interval '30 days');
    RAISE EXCEPTION 'attack 3 accepted: own invite token opens another owner''s event';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    INSERT INTO public.cupping_invites (token, user_id, sample_id, expires_at)
      VALUES ('cup-guard-planted-sample', attacker, owner_sample, now() + interval '30 days');
    RAISE EXCEPTION 'legacy sample invite planted on another owner''s sample';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    INSERT INTO public.cuppings (user_id, sample_id, invite_id, scores, total_score, cupped_by, source)
      VALUES (attacker, 'c0000000-0000-4000-8000-0000000000b3', 'c0000000-0000-4000-8000-0000000000d1',
              '{}', 99.5, 'Honest', 'invite');
    RAISE EXCEPTION 'score planted on another owner''s invite';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    INSERT INTO public.cupping_samples (event_id, user_id, roast_session_id, label)
      VALUES ('c0000000-0000-4000-8000-0000000000e3', attacker, 'c0000000-0000-4000-8000-0000000000a1', 'Leak');
    RAISE EXCEPTION 'own sample points at another owner''s roast';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;

  -- UPDATE cannot re-point an own row either.
  BEGIN
    UPDATE public.cupping_samples SET event_id = owner_event WHERE id = 'c0000000-0000-4000-8000-0000000000b3';
    RAISE EXCEPTION 'own sample moved into another owner''s event';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    UPDATE public.cuppings SET sample_id = owner_sample WHERE id = 'c0000000-0000-4000-8000-0000000000c3';
    RAISE EXCEPTION 'own score moved onto another owner''s sample';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
  BEGIN
    UPDATE public.cupping_invites SET event_id = owner_event WHERE id = 'c0000000-0000-4000-8000-0000000000d3';
    RAISE EXCEPTION 'own invite moved onto another owner''s event';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;

  -- The attacker's own data still works.
  INSERT INTO public.cupping_samples (event_id, user_id, roast_session_id, label)
    VALUES ('c0000000-0000-4000-8000-0000000000e3', attacker, 'c0000000-0000-4000-8000-0000000000a3', 'Own');
  UPDATE public.cuppings SET total_score = 81 WHERE id = 'c0000000-0000-4000-8000-0000000000c3';
  ASSERT (SELECT count(*) FROM public.cupping_samples WHERE event_id = owner_event) = 0, 'owner rows stay hidden';
END $$;
RESET ROLE;

-- Workspace member: rows owned by the workspace owner pass; a row in the member's own name does not.
SET LOCAL request.jwt.claims = '{"sub":"c0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  owner_id uuid := 'c0000000-0000-4000-8000-000000000001';
  owner_event uuid := 'c0000000-0000-4000-8000-0000000000e1';
  new_sample uuid;
BEGIN
  INSERT INTO public.cupping_samples (event_id, user_id, roast_session_id, label, sort_order)
    VALUES (owner_event, owner_id, 'c0000000-0000-4000-8000-0000000000a1', 'Member sample', 1)
    RETURNING id INTO new_sample;
  INSERT INTO public.cupping_invites (token, user_id, event_id, expires_at)
    VALUES ('cup-guard-member', owner_id, owner_event, now() + interval '1 day');
  PERFORM public.reorder_cupping_samples(owner_event, ARRAY[new_sample, 'c0000000-0000-4000-8000-0000000000b1'::uuid]);
  ASSERT (SELECT sort_order FROM public.cupping_samples WHERE id = new_sample) = 0, 'member reorder';
  UPDATE public.cupping_samples SET label = 'Renamed', roast_session_id = NULL WHERE id = new_sample;
  UPDATE public.cupping_samples SET roast_session_id = 'c0000000-0000-4000-8000-0000000000a1' WHERE id = new_sample;
  UPDATE public.cupping_invites SET revoked_at = now() WHERE token = 'cup-guard-member';
  BEGIN
    INSERT INTO public.cupping_samples (event_id, user_id, label)
      VALUES (owner_event, 'c0000000-0000-4000-8000-000000000002', 'Member-owned row');
    RAISE EXCEPTION 'member-owned sample accepted in the owner''s event';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
END $$;
RESET ROLE;

-- Owner: normal inserts and unrelated updates.
SET LOCAL request.jwt.claims = '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE owner_id uuid := 'c0000000-0000-4000-8000-000000000001';
BEGIN
  INSERT INTO public.cupping_samples (event_id, user_id, label, sort_order)
    VALUES ('c0000000-0000-4000-8000-0000000000e1', owner_id, 'Owner sample 2', 2);
  INSERT INTO public.cupping_invites (token, user_id, event_id, expires_at)
    VALUES ('cup-guard-owner-2', owner_id, 'c0000000-0000-4000-8000-0000000000e1', now() + interval '1 day');
  UPDATE public.cupping_invites SET revoked_at = now() WHERE token = 'cup-guard-owner-2';
  UPDATE public.cupping_events SET title = 'Renamed table' WHERE id = 'c0000000-0000-4000-8000-0000000000e1';
END $$;
RESET ROLE;

-- Service role: the invite publish RPC and the seat bump still work; planted rows are rejected here too.
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL ROLE service_role;
DO $$
DECLARE
  owner_id uuid := 'c0000000-0000-4000-8000-000000000001';
  owner_invite uuid := 'c0000000-0000-4000-8000-0000000000d1';
  participant uuid;
  rows jsonb;
BEGIN
  INSERT INTO public.cupping_participants (invite_id, user_id, cupped_by)
    VALUES (owner_invite, owner_id, 'Honest') RETURNING id INTO participant;
  UPDATE public.cupping_invites SET used_count = used_count + 1 WHERE id = owner_invite;
  SELECT jsonb_agg(to_jsonb(w)) INTO rows
  FROM public.write_cupping_scorecards_batch(owner_invite, participant, 'Honest', true, jsonb_build_array(
    jsonb_build_object('sample_id', 'c0000000-0000-4000-8000-0000000000b1', 'scores', '{"aroma":8}'::jsonb,
      'total_score', 84, 'defects', 0, 'descriptors', '[]'::jsonb, 'form_version', 'sca_v1'))) AS w;
  ASSERT jsonb_array_length(rows) = 1 AND (rows->0->>'created')::boolean, 'RPC wrote the scorecard';
  ASSERT (SELECT user_id FROM public.cuppings WHERE id = (rows->0->>'id')::uuid) = owner_id;
  ASSERT (SELECT published_at IS NOT NULL FROM public.cupping_participants WHERE id = participant), 'published';
  BEGIN
    INSERT INTO public.cupping_samples (event_id, user_id, label)
      VALUES ('c0000000-0000-4000-8000-0000000000e1', 'c0000000-0000-4000-8000-000000000003', 'Injected');
    RAISE EXCEPTION 'service-role write planted a sample';
  EXCEPTION WHEN check_violation THEN ASSERT SQLERRM = 'cupping_parent_owner_mismatch', SQLERRM;
  END;
END $$;
RESET ROLE;

-- Foreign-key actions fire the UPDATE trigger and must still pass.
DO $$ BEGIN
  DELETE FROM public.cupping_invites WHERE id = 'c0000000-0000-4000-8000-0000000000d1';
  ASSERT NOT EXISTS (SELECT 1 FROM public.cuppings WHERE invite_id = 'c0000000-0000-4000-8000-0000000000d1');
  DELETE FROM public.roast_sessions WHERE id = 'c0000000-0000-4000-8000-0000000000a1';
  ASSERT (SELECT roast_session_id FROM public.cupping_samples WHERE id = 'c0000000-0000-4000-8000-0000000000b1') IS NULL;
  DELETE FROM public.cupping_events WHERE id = 'c0000000-0000-4000-8000-0000000000e1';
  ASSERT NOT EXISTS (SELECT 1 FROM public.cupping_samples WHERE event_id = 'c0000000-0000-4000-8000-0000000000e1');
END $$;
ROLLBACK;
