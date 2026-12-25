-- Same-owner references of roasts, schedules and blends (20261224050000_same_owner_roast_references.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/same_owner_roast_references.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('e0000000-0000-4000-8000-000000000001','victim@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('e0000000-0000-4000-8000-000000000002','attacker@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('e0000000-0000-4000-8000-000000000003','member@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
INSERT INTO public.profiles(id)
  SELECT id FROM auth.users WHERE id::text LIKE 'e0000000-%' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'team' WHERE id::text LIKE 'e0000000-%';
-- The member belongs to both workspaces, so only the owner checks stop a mixed row.
INSERT INTO public.organizations(id, owner_id, name) VALUES
  ('ef000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'Victim'),
  ('ef000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'Attacker');
INSERT INTO public.organization_members(org_id, user_id) VALUES
  ('ef000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000003'),
  ('ef000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000003');

-- One parent of each kind per owner: ids end in 1 for the victim and 2 for the attacker.
-- e1 bean, e2 spare bean, e3 blend, e4 session, e5 profile, e6 rule, e7 day plan, e8 batch.
DO $$
DECLARE n int; owner_id uuid;
BEGIN
  FOR n IN 1..2 LOOP
    owner_id := ('e0000000-0000-4000-8000-00000000000' || n)::uuid;
    INSERT INTO public.beans(id, user_id, name) VALUES
      (('e1000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Bean'),
      (('e2000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Spare');
    INSERT INTO public.blends(id, user_id, name) VALUES (('e3000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Blend');
    INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct)
      VALUES (('e3000000-0000-4000-8000-00000000000' || n)::uuid, ('e1000000-0000-4000-8000-00000000000' || n)::uuid, 100);
    INSERT INTO public.roast_sessions(id, user_id, weight_grams, status)
      VALUES (('e4000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 1000, 'scheduled');
    INSERT INTO public.roast_profiles(id, user_id, name, target_level, source_session_id)
      VALUES (('e5000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Profile', 'Medium', ('e4000000-0000-4000-8000-00000000000' || n)::uuid);
    INSERT INTO public.recurrence_rules(id, user_id, rrule, dtstart, bean_name, batch_size_kg, target_roasted_kg, bean_id, roast_profile_id)
      VALUES (('e6000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'FREQ=DAILY', '2099-01-01', 'Bean', 1, 0.8,
              ('e1000000-0000-4000-8000-00000000000' || n)::uuid, ('e5000000-0000-4000-8000-00000000000' || n)::uuid);
    INSERT INTO public.roast_day_plans(id, user_id, date) VALUES (('e7000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, '2099-01-01');
    INSERT INTO public.roast_plan_batches(id, plan_id, recurrence_rule_id, original_date, scheduled_date, bean_name, batch_size_kg,
        target_roasted_kg, exception_type, bean_id, roast_profile_id)
      VALUES (('e8000000-0000-4000-8000-00000000000' || n)::uuid, ('e7000000-0000-4000-8000-00000000000' || n)::uuid,
              ('e6000000-0000-4000-8000-00000000000' || n)::uuid, '2099-01-01', '2099-01-01', 'Bean', 1, 0.8, 'modified',
              ('e1000000-0000-4000-8000-00000000000' || n)::uuid, ('e5000000-0000-4000-8000-00000000000' || n)::uuid);
  END LOOP;
END $$;

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000003', true),
       set_config('request.jwt.claims', '{"sub":"e0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  me constant text := '''e0000000-0000-4000-8000-000000000002''';
  session constant text := 'INSERT INTO public.roast_sessions(user_id, weight_grams, status, %s) VALUES (' || me || ', 1, ''scheduled'', %L)';
  rule constant text := 'INSERT INTO public.recurrence_rules(user_id, rrule, dtstart, bean_name, batch_size_kg, target_roasted_kg, %s) VALUES ('
    || me || ', ''FREQ=DAILY'', ''2099-01-01'', ''x'', 1, 1, %L)';
  batch constant text := 'INSERT INTO public.roast_plan_batches(plan_id, scheduled_date, original_date, bean_name, batch_size_kg, target_roasted_kg, %s)'
    || ' VALUES (''e7000000-0000-4000-8000-000000000002'', ''2099-01-02'', ''2099-01-02'', ''x'', 1, 1, %L)';
  attack text;
BEGIN
  FOREACH attack IN ARRAY ARRAY[
    format(session, 'bean_id', 'e1000000-0000-4000-8000-000000000001'),
    format(session, 'profile_id', 'e5000000-0000-4000-8000-000000000001'),
    format(session, 'plan_batch_id', 'e8000000-0000-4000-8000-000000000001'),
    'UPDATE public.roast_sessions SET bean_id = ''e1000000-0000-4000-8000-000000000001'' WHERE id = ''e4000000-0000-4000-8000-000000000002''',
    'UPDATE public.roast_sessions SET profile_id = ''e5000000-0000-4000-8000-000000000001'' WHERE id = ''e4000000-0000-4000-8000-000000000002''',
    'UPDATE public.roast_sessions SET plan_batch_id = ''e8000000-0000-4000-8000-000000000001'' WHERE id = ''e4000000-0000-4000-8000-000000000002''',
    format('SELECT public.save_roast_op(%L, false, 0, 0, false)', jsonb_build_object('user_id', 'e0000000-0000-4000-8000-000000000002',
      'weight_grams', 1000, 'roasted_at', now(), 'bean_id', 'e1000000-0000-4000-8000-000000000001')),
    format(rule, 'bean_id', 'e1000000-0000-4000-8000-000000000001'),
    format(rule, 'blend_id', 'e3000000-0000-4000-8000-000000000001'),
    format(rule, 'roast_profile_id', 'e5000000-0000-4000-8000-000000000001'),
    'UPDATE public.recurrence_rules SET roast_profile_id = ''e5000000-0000-4000-8000-000000000001'' WHERE id = ''e6000000-0000-4000-8000-000000000002''',
    'INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES (''e3000000-0000-4000-8000-000000000002'', ''e1000000-0000-4000-8000-000000000001'', 1)',
    'UPDATE public.blend_components SET bean_id = ''e1000000-0000-4000-8000-000000000001'' WHERE blend_id = ''e3000000-0000-4000-8000-000000000002''',
    'UPDATE public.blend_components SET blend_id = ''e3000000-0000-4000-8000-000000000002'' WHERE blend_id = ''e3000000-0000-4000-8000-000000000001''',
    'SELECT public.save_blend(NULL, ''e0000000-0000-4000-8000-000000000002'', ''x'', '''', ''[{"bean_id":"e1000000-0000-4000-8000-000000000001","ratio_pct":100}]'')',
    format(batch, 'recurrence_rule_id', 'e6000000-0000-4000-8000-000000000001'),
    format(batch, 'bean_id', 'e1000000-0000-4000-8000-000000000001'),
    format(batch, 'blend_id', 'e3000000-0000-4000-8000-000000000001'),
    format(batch, 'roast_profile_id', 'e5000000-0000-4000-8000-000000000001'),
    'UPDATE public.roast_plan_batches SET recurrence_rule_id = ''e6000000-0000-4000-8000-000000000001'', original_date = ''2099-01-03'' WHERE id = ''e8000000-0000-4000-8000-000000000002''',
    'UPDATE public.roast_plan_batches SET plan_id = ''e7000000-0000-4000-8000-000000000002'' WHERE id = ''e8000000-0000-4000-8000-000000000001''',
    'INSERT INTO public.roast_profiles(user_id, name, target_level, default_bean_id) VALUES (' || me || ', ''x'', ''Medium'', ''e1000000-0000-4000-8000-000000000001'')',
    'UPDATE public.roast_profiles SET default_bean_id = ''e1000000-0000-4000-8000-000000000001'' WHERE id = ''e5000000-0000-4000-8000-000000000002''',
    'UPDATE public.roast_profiles SET default_blend_id = ''e3000000-0000-4000-8000-000000000001'' WHERE id = ''e5000000-0000-4000-8000-000000000002''',
    -- Moving a parent out and back would get around the checks above.
    'UPDATE public.roast_sessions SET user_id = ' || me || ' WHERE id = ''e4000000-0000-4000-8000-000000000001''',
    'UPDATE public.beans SET user_id = ' || me || ' WHERE id = ''e1000000-0000-4000-8000-000000000001''',
    'UPDATE public.blends SET user_id = ' || me || ' WHERE id = ''e3000000-0000-4000-8000-000000000001''',
    'UPDATE public.roast_profiles SET user_id = ' || me || ' WHERE id = ''e5000000-0000-4000-8000-000000000001''',
    'UPDATE public.recurrence_rules SET user_id = ' || me || ' WHERE id = ''e6000000-0000-4000-8000-000000000001''',
    'UPDATE public.roast_day_plans SET user_id = ' || me || ', date = ''2099-02-01'' WHERE id = ''e7000000-0000-4000-8000-000000000001''',
    -- A deleted parent was a foreign key error before. It stays a permanent 23xxx error.
    format(session, 'bean_id', 'e1000000-0000-4000-8000-000000000009'),
    format(session, 'plan_batch_id', 'e8000000-0000-4000-8000-000000000009'),
    format(batch, 'bean_id', 'e1000000-0000-4000-8000-000000000009')
  ] LOOP
    BEGIN
      EXECUTE attack;
      RAISE EXCEPTION 'accepted: %', attack;
    EXCEPTION WHEN check_violation THEN
      ASSERT SQLERRM LIKE '% owner mismatch' OR SQLERRM LIKE '% owner is immutable', attack || ': ' || SQLERRM;
    END;
  END LOOP;

  -- A missing day plan or blend is still refused by the row policy.
  FOREACH attack IN ARRAY ARRAY[
    replace(format(batch, 'bean_id', 'e1000000-0000-4000-8000-000000000002'), 'e7000000-0000-4000-8000-000000000002', 'e7000000-0000-4000-8000-000000000009'),
    'INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES (''e3000000-0000-4000-8000-000000000009'', ''e1000000-0000-4000-8000-000000000002'', 1)'
  ] LOOP
    BEGIN
      EXECUTE attack;
      RAISE EXCEPTION 'accepted: %', attack;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;

-- A member works in the victim's workspace with that workspace's rows.
DO $$
DECLARE
  owner_id constant uuid := 'e0000000-0000-4000-8000-000000000001';
  payload jsonb;
  saved public.roast_sessions;
  blend uuid;
  rule public.recurrence_rules;
  plan uuid;
BEGIN
  payload := jsonb_build_object('id', 'e9000000-0000-4000-8000-000000000001', 'user_id', owner_id, 'weight_grams', 1000, 'roasted_at', now(),
    'bean_id', 'e1000000-0000-4000-8000-000000000001', 'profile_id', 'e5000000-0000-4000-8000-000000000001',
    'plan_batch_id', 'e8000000-0000-4000-8000-000000000001');
  saved := public.save_roast_op(payload, true, 1000, 800, true);
  ASSERT saved.plan_batch_id = 'e8000000-0000-4000-8000-000000000001' AND saved.bean_id = 'e1000000-0000-4000-8000-000000000001', 'linked roast saved';

  blend := public.save_blend(NULL, owner_id, 'New', '', '[{"bean_id":"e1000000-0000-4000-8000-000000000001","ratio_pct":60},{"bean_id":"e2000000-0000-4000-8000-000000000001","ratio_pct":40}]');
  PERFORM public.replace_blend_components(blend, '[{"bean_id":"e2000000-0000-4000-8000-000000000001","ratio_pct":100}]');
  saved := public.save_roast_op(jsonb_build_object('user_id', owner_id, 'weight_grams', 1000, 'roasted_at', now(), 'blend_id', blend), true, 1000, 0, false);
  ASSERT saved.blend_id = blend, 'blend roast saved';

  rule := public.split_recurrence_rule('e6000000-0000-4000-8000-000000000001', '2099-02-01', jsonb_build_object('user_id', owner_id, 'rrule', 'FREQ=DAILY',
    'dtstart', '2099-02-01', 'bean_id', 'e1000000-0000-4000-8000-000000000001', 'roast_profile_id', 'e5000000-0000-4000-8000-000000000001'));
  INSERT INTO public.roast_day_plans(user_id, date) VALUES (owner_id, '2099-02-01') RETURNING id INTO plan;
  INSERT INTO public.roast_plan_batches(plan_id, recurrence_rule_id, original_date, scheduled_date, bean_name, batch_size_kg, target_roasted_kg, blend_id, roast_profile_id)
    VALUES (plan, rule.id, '2099-02-01', '2099-02-01', 'x', 1, 1, blend, 'e5000000-0000-4000-8000-000000000001');
  UPDATE public.roast_plan_batches SET plan_id = plan WHERE id = 'e8000000-0000-4000-8000-000000000001';
  -- A client that sends the unchanged owner back is accepted.
  UPDATE public.beans SET user_id = user_id, name = 'Renamed' WHERE id = 'e1000000-0000-4000-8000-000000000001';

  -- The queued roast is replayed after its bean, profile and batch were deleted.
  DELETE FROM public.roast_plan_batches WHERE id = 'e8000000-0000-4000-8000-000000000001';
  DELETE FROM public.roast_profiles WHERE id = 'e5000000-0000-4000-8000-000000000001';
  DELETE FROM public.beans WHERE id = 'e1000000-0000-4000-8000-000000000001';
  saved := public.save_roast_op(payload, true, 1000, 800, true);
  ASSERT saved.id = 'e9000000-0000-4000-8000-000000000001' AND num_nonnulls(saved.bean_id, saved.profile_id, saved.plan_batch_id) = 0, 'replay returns the stored roast';
  ASSERT (SELECT num_nonnulls(r.bean_id, r.roast_profile_id) = 0 FROM public.recurrence_rules r WHERE r.id = rule.id), 'rule references cleared';

  -- Never saved, and the bean is gone: the save fails, then works without the bean.
  payload := jsonb_build_object('id', 'e9000000-0000-4000-8000-000000000002', 'user_id', owner_id, 'weight_grams', 1000, 'roasted_at', now(),
    'bean_id', 'e1000000-0000-4000-8000-000000000001');
  BEGIN
    PERFORM public.save_roast_op(payload, true, 1000, 0, false);
    RAISE EXCEPTION 'missing bean accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  saved := public.save_roast_op(payload - 'bean_id', true, 1000, 0, false);
  ASSERT saved.id = 'e9000000-0000-4000-8000-000000000002', 'roast saved without the bean';
END $$;
RESET ROLE;

-- Rows planted before the migration stay editable, and other parents can still be removed.
SET LOCAL session_replication_role = replica;
-- One planted link per roast: Postgres rechecks every foreign key of a row inserted in the same transaction.
INSERT INTO public.roast_sessions(id, user_id, weight_grams, status, bean_id, plan_batch_id) VALUES
  ('e9000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000001', 1000, 'scheduled', 'e1000000-0000-4000-8000-000000000002', NULL),
  ('e9000000-0000-4000-8000-000000000006', 'e0000000-0000-4000-8000-000000000001', 1000, 'scheduled', NULL, 'e8000000-0000-4000-8000-000000000002');
INSERT INTO public.blend_components(id, blend_id, bean_id, ratio_pct) VALUES
  ('e9000000-0000-4000-8000-000000000004', 'e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 100);
INSERT INTO public.roast_plan_batches(id, plan_id, scheduled_date, bean_name, batch_size_kg, target_roasted_kg, bean_id, roast_profile_id) VALUES
  ('e9000000-0000-4000-8000-000000000005', 'e7000000-0000-4000-8000-000000000001', '2099-01-01', 'x', 1, 1,
   'e1000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002');
SET LOCAL session_replication_role = origin;
UPDATE public.roast_sessions SET notes = 'edited', bean_id = bean_id, plan_batch_id = plan_batch_id
  WHERE id IN ('e9000000-0000-4000-8000-000000000003', 'e9000000-0000-4000-8000-000000000006');
UPDATE public.blend_components SET ratio_pct = 100, bean_id = bean_id WHERE id = 'e9000000-0000-4000-8000-000000000004';
UPDATE public.roast_plan_batches SET notes = 'edited', bean_id = bean_id, plan_id = plan_id WHERE id = 'e9000000-0000-4000-8000-000000000005';
DELETE FROM public.roast_profiles WHERE id = 'e5000000-0000-4000-8000-000000000002';
DO $$
BEGIN
  ASSERT (SELECT roast_profile_id IS NULL AND bean_id IS NOT NULL FROM public.roast_plan_batches WHERE id = 'e9000000-0000-4000-8000-000000000005'),
    'one reference cleared while the other planted one stays';
END $$;

-- Deleting either account still cascades through every reference.
DELETE FROM auth.users WHERE id = 'e0000000-0000-4000-8000-000000000002';
DO $$
BEGIN
  ASSERT (SELECT count(*) = 2 AND count(bean_id) + count(plan_batch_id) = 0 FROM public.roast_sessions
          WHERE id IN ('e9000000-0000-4000-8000-000000000003', 'e9000000-0000-4000-8000-000000000006')), 'roasts kept, links cleared';
END $$;
DELETE FROM auth.users WHERE id = 'e0000000-0000-4000-8000-000000000001';
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.beans WHERE user_id::text LIKE 'e0000000-%'), 'accounts deleted';
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
