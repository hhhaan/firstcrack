-- Run against a database with 20261224090000 applied. Rolls back.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'time-days@test.local'),
  ('d1000000-0000-4000-8000-000000000002', 'time-days-other@test.local'),
  ('d1000000-0000-4000-8000-000000000003', 'time-days-member@test.local');
UPDATE public.profiles SET plan = 'tester' WHERE id::text LIKE 'd1000000-%';

INSERT INTO public.roast_sessions (user_id, weight_grams, status, roasted_at, duration_seconds, events) VALUES
  -- Drop wins over End and the record end. 15:30Z is already the 25th in Seoul.
  ('d1000000-0000-4000-8000-000000000001', 1000, 'completed', '2026-12-24T14:30:00Z', 900,
   '[{"type":"Charge","time_sec":0},{"type":"Drop","time_sec":600.4},{"type":"End","time_sec":880}]'),
  ('d1000000-0000-4000-8000-000000000001', 2000, 'completed', '2026-12-24T15:30:00Z', 700, '[{"type":"End","time_sec":650}]'),
  -- Unusable marks fall back to the record end. No time at all still counts as a batch.
  ('d1000000-0000-4000-8000-000000000001', 500, 'completed', '2026-12-24T16:00:00Z', 610,
   '[{"type":"Drop","time_sec":-5},{"type":"Drop","time_sec":"600"},{"type":"End","time_sec":null},7]'),
  ('d1000000-0000-4000-8000-000000000001', 300, 'completed', '2026-12-24T17:00:00Z', NULL, '[]'),
  ('d1000000-0000-4000-8000-000000000001', 9000, 'scheduled', '2026-12-24T17:00:00Z', 600, '[]'),
  ('d1000000-0000-4000-8000-000000000002', 9000, 'completed', '2026-12-24T17:00:00Z', 600, '[]');

INSERT INTO public.organizations (id, owner_id, name, seat_limit)
  VALUES ('d1000000-0000-4000-8000-0000000000f1', 'd1000000-0000-4000-8000-000000000001', 'Time days', 5);
INSERT INTO public.organization_members (org_id, user_id)
  VALUES ('d1000000-0000-4000-8000-0000000000f1', 'd1000000-0000-4000-8000-000000000003');

SET LOCAL request.jwt.claims = '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'd1000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;

DO $$
DECLARE r jsonb;
BEGIN
  r := public.get_roast_time_days('d1000000-0000-4000-8000-000000000001', 'Asia/Seoul');
  ASSERT r = '[{"day":"2026-12-24","seconds":600,"batches":1,"grams":1000},
               {"day":"2026-12-25","seconds":1260,"batches":3,"grams":2800}]'::jsonb, format('Seoul days: %s', r);
  r := public.get_roast_time_days('d1000000-0000-4000-8000-000000000001', 'UTC');
  ASSERT jsonb_array_length(r) = 1 AND (r->0->>'batches')::int = 4, format('UTC days: %s', r);
  r := public.get_roast_time_days('d1000000-0000-4000-8000-000000000002', 'UTC');
  ASSERT r = '[]'::jsonb, format('another workspace stays hidden: %s', r);
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"d1000000-0000-4000-8000-000000000003","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'd1000000-0000-4000-8000-000000000003';
DO $$
BEGIN
  ASSERT jsonb_array_length(public.get_roast_time_days('d1000000-0000-4000-8000-000000000001', 'Asia/Seoul')) = 2,
    'a teammate sees the workspace total';
END;
$$;
RESET ROLE;
DO $$
BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.get_roast_time_days(uuid,text)', 'EXECUTE'), 'anon has no access';
END;
$$;
ROLLBACK;
