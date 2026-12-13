-- Run against a database with 20261207130000 applied. Rolls back.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'ref-owner@test.local'),
  ('e0000000-0000-4000-8000-000000000002', 'ref-other@test.local');
UPDATE public.profiles SET plan = 'tester' WHERE id = 'e0000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'e0000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;

SELECT public.save_roast_op(jsonb_build_object('id', id, 'user_id', 'e0000000-0000-4000-8000-000000000001',
  'weight_grams', 1000, 'status', 'completed'), false, 0, 0, false)
FROM unnest(ARRAY['e0000000-0000-4000-8000-0000000000a1', 'e0000000-0000-4000-8000-0000000000a2']::uuid[]) id;
INSERT INTO public.roast_profiles (id, user_id, name, target_level, source_session_id) VALUES
  ('e0000000-0000-4000-8000-0000000000b1', 'e0000000-0000-4000-8000-000000000001', 'P', 'Medium',
   'e0000000-0000-4000-8000-0000000000a1');
UPDATE public.roast_profiles SET source_session_id = 'e0000000-0000-4000-8000-0000000000a2'
  WHERE id = 'e0000000-0000-4000-8000-0000000000b1';
-- Same value again, and an unrelated column, record nothing.
UPDATE public.roast_profiles SET source_session_id = source_session_id, name = 'Q'
  WHERE id = 'e0000000-0000-4000-8000-0000000000b1';

DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.roast_profile_reference_changes) = 1, 'one record';
  ASSERT (SELECT from_session_id = 'e0000000-0000-4000-8000-0000000000a1'
    AND changed_by = 'e0000000-0000-4000-8000-000000000001' FROM public.roast_profile_reference_changes);
  BEGIN
    DELETE FROM public.roast_profile_reference_changes;
    ASSERT false, 'clients must not delete history';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET LOCAL request.jwt.claims = '{"sub":"e0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'e0000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.roast_profile_reference_changes) = 0, 'other workspace sees nothing';
END $$;
ROLLBACK;
