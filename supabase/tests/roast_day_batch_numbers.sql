-- Run against a database with 20261207120000 and 20261214120000 applied. Rolls back.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('d0000000-0000-4000-8000-000000000001', 'day-numbers@test.local');
UPDATE public.profiles SET plan = 'tester' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"d0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'd0000000-0000-4000-8000-000000000001';

CREATE FUNCTION pg_temp.save(p_id uuid, p_day text, p_daily boolean) RETURNS public.roast_sessions
LANGUAGE sql AS $$
  SELECT * FROM public.save_roast_op(jsonb_build_object(
    'id', p_id, 'user_id', 'd0000000-0000-4000-8000-000000000001', 'weight_grams', 1000,
    'batch_name', 'Lot', 'status', 'completed', 'roast_day', p_day,
    'batch_title_numbering', 'none', 'batch_title_daily', p_daily), false, 0, 0, false);
$$;

CREATE FUNCTION pg_temp.save_parts(p_id uuid, p_day text, p_parts text) RETURNS public.roast_sessions
LANGUAGE sql AS $$
  SELECT * FROM public.save_roast_op(jsonb_build_object(
    'id', p_id, 'user_id', 'd0000000-0000-4000-8000-000000000001', 'weight_grams', 1000,
    'batch_name', 'Lot', 'status', 'completed', 'roast_day', p_day,
    'batch_title_numbering', 'none', 'batch_title_daily', p_parts <> 'none',
    'batch_title_day_parts', p_parts), false, 0, 0, false);
$$;

DO $$
DECLARE r public.roast_sessions;
BEGIN
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a1', '2026-12-07', true);
  ASSERT r.day_batch_number = 1 AND r.batch_name = 'Lot D1', format('first: %s', r.batch_name);
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a2', '2026-12-07', false);
  ASSERT r.day_batch_number = 2 AND r.batch_name = 'Lot', 'off: number assigned, title untouched';
  -- Retry of a saved id does not consume a number.
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a1', '2026-12-07', true);
  ASSERT r.day_batch_number = 1, 'retry kept';
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a3', '2026-12-07', true);
  ASSERT r.batch_name = 'Lot D3', format('third: %s', r.batch_name);
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a4', '2026-12-08', true);
  ASSERT r.batch_name = 'Lot D1', 'new day restarts';
  r := pg_temp.save('d0000000-0000-4000-8000-0000000000a5', '', true);
  ASSERT r.day_batch_number IS NULL AND r.batch_name = 'Lot', 'no date, no number';
  BEGIN
    UPDATE public.roast_sessions SET day_batch_number = 9 WHERE id = 'd0000000-0000-4000-8000-0000000000a1';
    ASSERT false, 'update should fail';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  -- Day parts (20261214120000): the day number alone; no profile means no profile part.
  r := pg_temp.save_parts('d0000000-0000-4000-8000-0000000000a6', '2026-12-07', 'day');
  ASSERT r.batch_name = 'Lot D4', format('day part: %s', r.batch_name);
  r := pg_temp.save_parts('d0000000-0000-4000-8000-0000000000a7', '2026-12-07', 'profile');
  ASSERT r.day_batch_number = 5 AND r.batch_name = 'Lot', format('profile part, no profile: %s', r.batch_name);
  ASSERT (public.get_roast_day_counters('d0000000-0000-4000-8000-000000000001', '2026-12-07')->>'total')::int = 5;
END $$;
ROLLBACK;
