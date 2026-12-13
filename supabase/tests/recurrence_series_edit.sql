-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1.
-- Series edits keep their materialised rows on a rule that can still roast them
-- (20261214170000): "edit this and following" moves the old rule's rows from the cut to
-- the successor, and green stock is reserved only for rule rows save_roast_op accepts.
-- All rules are daily from D+1 with 1 kg batches; reservations look 7 days ahead.
BEGIN;
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created_slack;

DO $$
DECLARE
  owner_id uuid := '71400000-0000-0000-0000-0000000000a1';
  member_id uuid := '71400000-0000-0000-0000-0000000000a2';
  v_org uuid;
  d integer;
BEGIN
  INSERT INTO auth.users(id, email) VALUES
    (owner_id, 'series-edit-owner@example.invalid'),
    (member_id, 'series-edit-member@example.invalid');
  UPDATE public.profiles SET plan = 'pro' WHERE id IN (owner_id, member_id);
  INSERT INTO public.organizations(owner_id, name, seat_limit)
  VALUES (owner_id, 'series edit test', 5) RETURNING id INTO v_org;
  INSERT INTO public.organization_members(org_id, user_id, role) VALUES (v_org, member_id, 'member');

  INSERT INTO public.beans(id, user_id, name) VALUES
    ('71400000-0000-0000-0000-000000000001', owner_id, 'split'),
    ('71400000-0000-0000-0000-000000000002', owner_id, 'delete from'),
    ('71400000-0000-0000-0000-000000000003', owner_id, 'delete all'),
    ('71400000-0000-0000-0000-000000000004', owner_id, 'blend A'),
    ('71400000-0000-0000-0000-000000000005', owner_id, 'blend B');
  INSERT INTO public.blends(id, user_id, name) VALUES ('71400000-0000-0000-0000-000000000010', owner_id, 'house');
  INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES
    ('71400000-0000-0000-0000-000000000010', '71400000-0000-0000-0000-000000000004', 60),
    ('71400000-0000-0000-0000-000000000010', '71400000-0000-0000-0000-000000000005', 40);

  INSERT INTO public.recurrence_rules(id, rrule, dtstart, user_id, bean_id, blend_id, bean_name,
    batch_size_kg, yield_pct, target_roasted_kg) VALUES
    ('71400000-0000-0000-0000-000000000021', 'FREQ=DAILY', CURRENT_DATE + 1, owner_id,
      '71400000-0000-0000-0000-000000000001', NULL, 'split', 1, 1, 1),
    ('71400000-0000-0000-0000-000000000022', 'FREQ=DAILY', CURRENT_DATE + 1, owner_id,
      '71400000-0000-0000-0000-000000000002', NULL, 'delete from', 1, 1, 1),
    ('71400000-0000-0000-0000-000000000023', 'FREQ=DAILY', CURRENT_DATE + 1, owner_id,
      '71400000-0000-0000-0000-000000000003', NULL, 'delete all', 1, 1, 1),
    ('71400000-0000-0000-0000-000000000024', 'FREQ=DAILY', CURRENT_DATE + 1, owner_id,
      NULL, '71400000-0000-0000-0000-000000000010', 'house', 1, 1, 1);

  FOR d IN 1..7 LOOP
    INSERT INTO public.roast_day_plans(id, user_id, date)
    VALUES (('71400000-0000-0000-0000-0000000001' || lpad(d::text, 2, '0'))::uuid, owner_id, CURRENT_DATE + d);
  END LOOP;

  INSERT INTO public.roast_plan_batches(id, plan_id, bean_name, bean_id, blend_id, batch_size_kg,
    target_roasted_kg, yield_pct, status, recurrence_rule_id, scheduled_date, original_date, exception_type)
  VALUES
    -- split rule: D+2 started, D+3 edited to 1.5 kg, D+4 roasted, D+5 cancelled, D+6 moved to D+7
    ('71400000-0000-0000-0000-000000000202', '71400000-0000-0000-0000-000000000102', 'split',
      '71400000-0000-0000-0000-000000000001', NULL, 1, 1, 1, 'in-progress',
      '71400000-0000-0000-0000-000000000021', CURRENT_DATE + 2, CURRENT_DATE + 2, 'modified'),
    ('71400000-0000-0000-0000-000000000203', '71400000-0000-0000-0000-000000000103', 'split',
      '71400000-0000-0000-0000-000000000001', NULL, 1.5, 1.5, 1, 'pending',
      '71400000-0000-0000-0000-000000000021', CURRENT_DATE + 3, CURRENT_DATE + 3, 'modified'),
    ('71400000-0000-0000-0000-000000000204', '71400000-0000-0000-0000-000000000104', 'split',
      '71400000-0000-0000-0000-000000000001', NULL, 1, 1, 1, 'done',
      '71400000-0000-0000-0000-000000000021', CURRENT_DATE + 4, CURRENT_DATE + 4, 'modified'),
    ('71400000-0000-0000-0000-000000000205', '71400000-0000-0000-0000-000000000105', '__cancelled__',
      NULL, NULL, 0, 0, 1, 'pending',
      '71400000-0000-0000-0000-000000000021', CURRENT_DATE + 5, CURRENT_DATE + 5, 'cancelled'),
    ('71400000-0000-0000-0000-000000000206', '71400000-0000-0000-0000-000000000107', 'split',
      '71400000-0000-0000-0000-000000000001', NULL, 1, 1, 1, 'pending',
      '71400000-0000-0000-0000-000000000021', CURRENT_DATE + 7, CURRENT_DATE + 6, 'modified'),
    -- delete-from and delete-all rules: D+3 edited to 1.5 kg
    ('71400000-0000-0000-0000-000000000213', '71400000-0000-0000-0000-000000000103', 'delete from',
      '71400000-0000-0000-0000-000000000002', NULL, 1.5, 1.5, 1, 'pending',
      '71400000-0000-0000-0000-000000000022', CURRENT_DATE + 3, CURRENT_DATE + 3, 'modified'),
    ('71400000-0000-0000-0000-000000000223', '71400000-0000-0000-0000-000000000103', 'delete all',
      '71400000-0000-0000-0000-000000000003', NULL, 1.5, 1.5, 1, 'pending',
      '71400000-0000-0000-0000-000000000023', CURRENT_DATE + 3, CURRENT_DATE + 3, 'modified'),
    -- blend rule: D+4 edited to 2 kg
    ('71400000-0000-0000-0000-000000000234', '71400000-0000-0000-0000-000000000104', 'house',
      NULL, '71400000-0000-0000-0000-000000000010', 2, 2, 1, 'pending',
      '71400000-0000-0000-0000-000000000024', CURRENT_DATE + 4, CURRENT_DATE + 4, 'modified');
END $$;

CREATE FUNCTION pg_temp.reserved(p_bean uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT reserved_grams FROM public.get_stock_summary_rows('71400000-0000-0000-0000-0000000000a1', 7, NULL)
  WHERE bean_id = p_bean
$$;
CREATE FUNCTION pg_temp.expect(p_label text, p_actual integer, p_expected integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_actual IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION '%: reserved % g, expected % g', p_label, p_actual, p_expected;
  END IF;
  RAISE NOTICE 'ok %: % g', p_label, p_actual;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

-- The workspace member edits the schedule; everything below runs under RLS.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"71400000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

DO $$
DECLARE
  bean uuid := '71400000-0000-0000-0000-000000000001';
  old_rule uuid := '71400000-0000-0000-0000-000000000021';
  successor public.recurrence_rules;
  v_moved integer;
BEGIN
  -- D+1 1000, D+2 1000 (started, nothing saved), D+3 1500, D+6 moved to D+7 1000, D+7 1000.
  PERFORM pg_temp.expect('split: before', pg_temp.reserved(bean), 5500);

  -- "Edit this and following" from D+2 with unchanged parameters (what updateFromThis sends).
  SELECT * INTO successor FROM public.split_recurrence_rule(old_rule, CURRENT_DATE + 2, jsonb_build_object(
    'rrule', 'FREQ=DAILY', 'dtstart', (CURRENT_DATE + 2)::text,
    'user_id', '71400000-0000-0000-0000-0000000000a1', 'bean_id', bean, 'bean_name', 'split',
    'batch_size_kg', 1, 'yield_pct', 1, 'target_roasted_kg', 1, 'status', 'active'));

  -- Each day is reserved once: no virtual duplicate for the started, edited, roasted or
  -- moved day, and the cancelled day does not come back.
  PERFORM pg_temp.expect('split: after', pg_temp.reserved(bean), 5500);

  SELECT count(*) INTO v_moved FROM public.roast_plan_batches WHERE recurrence_rule_id = successor.id;
  IF v_moved <> 5 THEN RAISE EXCEPTION 'split moved % rows to the successor, expected 5', v_moved; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.roast_plan_batches WHERE id = '71400000-0000-0000-0000-000000000205'
      AND recurrence_rule_id = successor.id AND exception_type = 'cancelled') THEN
    RAISE EXCEPTION 'cancelled D+5 is not a cancelled occurrence of the successor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.roast_plan_batches WHERE id = '71400000-0000-0000-0000-000000000203'
      AND batch_size_kg = 1.5) THEN
    RAISE EXCEPTION 'edited D+3 lost its own batch size';
  END IF;

  -- The moved rows can still be roasted against.
  PERFORM public.save_roast_op(jsonb_build_object('id', '71400000-0000-0000-0000-000000000302',
    'user_id', '71400000-0000-0000-0000-0000000000a1', 'status', 'completed', 'weight_grams', 1000,
    'plan_batch_id', '71400000-0000-0000-0000-000000000202'), false, 0, 0, false);
  PERFORM public.save_roast_op(jsonb_build_object('id', '71400000-0000-0000-0000-000000000303',
    'user_id', '71400000-0000-0000-0000-0000000000a1', 'status', 'completed', 'weight_grams', 1500,
    'plan_batch_id', '71400000-0000-0000-0000-000000000203'), false, 0, 0, false);
  PERFORM pg_temp.expect('split: after roasting D+2 and D+3', pg_temp.reserved(bean), 3000);
END $$;

DO $$
DECLARE
  bean uuid := '71400000-0000-0000-0000-000000000002';
BEGIN
  PERFORM pg_temp.expect('delete from: before', pg_temp.reserved(bean), 7500);
  -- planBatchApi.deleteFromThis from D+2
  UPDATE public.recurrence_rules SET "until" = CURRENT_DATE + 1 WHERE id = '71400000-0000-0000-0000-000000000022';
  PERFORM pg_temp.expect('delete from: after', pg_temp.reserved(bean), 1000);
END $$;

DO $$
DECLARE
  bean uuid := '71400000-0000-0000-0000-000000000003';
BEGIN
  PERFORM pg_temp.expect('delete all: before', pg_temp.reserved(bean), 7500);
  -- planBatchApi.deleteAll
  UPDATE public.recurrence_rules SET status = 'cancelled' WHERE id = '71400000-0000-0000-0000-000000000023';
  PERFORM pg_temp.expect('delete all: after', pg_temp.reserved(bean), 0);
END $$;

DO $$
DECLARE
  bean_a uuid := '71400000-0000-0000-0000-000000000004';
  bean_b uuid := '71400000-0000-0000-0000-000000000005';
BEGIN
  -- 6 x 1 kg + the 2 kg D+4 edit, split 60/40.
  PERFORM pg_temp.expect('blend: before A', pg_temp.reserved(bean_a), 4800);
  PERFORM pg_temp.expect('blend: before B', pg_temp.reserved(bean_b), 3200);
  UPDATE public.recurrence_rules SET "until" = CURRENT_DATE + 2 WHERE id = '71400000-0000-0000-0000-000000000024';
  PERFORM pg_temp.expect('blend: after delete from D+3 A', pg_temp.reserved(bean_a), 1200);
  PERFORM pg_temp.expect('blend: after delete from D+3 B', pg_temp.reserved(bean_b), 800);
END $$;

ROLLBACK;
