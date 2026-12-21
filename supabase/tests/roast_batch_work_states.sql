-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1 after
-- 20261221130000_roast_batch_work_states.sql (see supabase/tests/fixtures/order_production_stub.sql).
-- Covers: owner derived from the batch, assignee membership, hold bookkeeping, hold blocks start
-- without touching status or planned output, checklist keys, workspace isolation, org members,
-- read-only and starter gates, no delete, cascade with the batch.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.act_as(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
END $$;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  ro_id uuid := gen_random_uuid();
  starter_id uuid := gen_random_uuid();
  org uuid; eth uuid; plan uuid; b1 uuid; b2 uuid; ro_b uuid; st_b uuid; p uuid;
BEGIN
  INSERT INTO public.profiles(id, plan) VALUES
    (owner_id, 'enterprise'), (member_id, 'enterprise'), (other_id, 'enterprise'),
    (ro_id, 'readonly'), (starter_id, 'starter');
  INSERT INTO public.organizations(owner_id) VALUES (owner_id) RETURNING id INTO org;
  INSERT INTO public.organization_members(org_id, user_id) VALUES (org, member_id);
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'Ethiopia') RETURNING id INTO eth;
  INSERT INTO public.roast_day_plans(user_id, date) VALUES (owner_id, '2099-01-05') RETURNING id INTO plan;
  INSERT INTO public.roast_plan_batches(plan_id, bean_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct, source)
    VALUES (plan, eth, 'Ethiopia', 5, 17, 0.85, 'orders') RETURNING id INTO b1;
  INSERT INTO public.roast_plan_batches(plan_id, bean_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct, order_index)
    VALUES (plan, eth, 'Ethiopia', 5, 4.25, 0.85, 1) RETURNING id INTO b2;
  INSERT INTO public.roast_day_plans(user_id, date) VALUES (ro_id, '2099-01-05') RETURNING id INTO p;
  INSERT INTO public.roast_plan_batches(plan_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct)
    VALUES (p, 'X', 5, 4.25, 0.85) RETURNING id INTO ro_b;
  INSERT INTO public.roast_day_plans(user_id, date) VALUES (starter_id, '2099-01-05') RETURNING id INTO p;
  INSERT INTO public.roast_plan_batches(plan_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct)
    VALUES (p, 'X', 5, 4.25, 0.85) RETURNING id INTO st_b;
  INSERT INTO ids VALUES ('owner', owner_id), ('member', member_id), ('other', other_id), ('ro', ro_id),
    ('starter', starter_id), ('b1', b1), ('b2', b2), ('ro_b', ro_b), ('st_b', st_b);
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.act_as(uuid) TO authenticated;
SET LOCAL ROLE authenticated;

-- 1. Owner derived from the batch; clients cannot write user_id or the hold stamps at all.
DO $$
DECLARE r public.roast_batch_work_states;
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'owner'));
  BEGIN
    INSERT INTO public.roast_batch_work_states(plan_batch_id, user_id)
      VALUES ((SELECT v FROM ids WHERE k = 'b1'), (SELECT v FROM ids WHERE k = 'other'));
    RAISE EXCEPTION 'expected no user_id grant';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.roast_batch_work_states(plan_batch_id, held_by)
      VALUES ((SELECT v FROM ids WHERE k = 'b1'), (SELECT v FROM ids WHERE k = 'other'));
    RAISE EXCEPTION 'expected no held_by grant';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.roast_batch_work_states(plan_batch_id, assignee_id, checklist)
    VALUES ((SELECT v FROM ids WHERE k = 'b1'), (SELECT v FROM ids WHERE k = 'member'), ARRAY['weigh','preheat','weigh'])
    RETURNING * INTO r;
  ASSERT r.user_id = (SELECT v FROM ids WHERE k = 'owner'), 'owner derived';
  ASSERT r.checklist = ARRAY['preheat','weigh'], format('checklist normalized: %s', r.checklist);
  ASSERT r.hold_reason IS NULL AND r.held_at IS NULL, 'not held';
  ASSERT r.updated_by = (SELECT v FROM ids WHERE k = 'owner'), 'updated_by';
  RAISE NOTICE 'PASS 1 owner derived, checklist normalized';
END $$;

-- 2. Assignee must belong to the workspace.
DO $$
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'owner'));
  BEGIN
    UPDATE public.roast_batch_work_states SET assignee_id = (SELECT v FROM ids WHERE k = 'other')
      WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
    RAISE EXCEPTION 'expected work_assignee_not_member';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'work_assignee_not_member', SQLERRM;
  END;
  UPDATE public.roast_batch_work_states SET assignee_id = (SELECT v FROM ids WHERE k = 'owner')
    WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
  RAISE NOTICE 'PASS 2 assignee membership';
END $$;

-- 3. Unknown checklist key refused.
DO $$
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'owner'));
  BEGIN
    UPDATE public.roast_batch_work_states SET checklist = ARRAY['preheat','Preheat machine']
      WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
    RAISE EXCEPTION 'expected checklist check';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE 'PASS 3 checklist keys';
END $$;

-- 4. Hold: stamps who/when, keeps status and planned output, refuses start until cleared by hand.
DO $$
DECLARE
  r public.roast_batch_work_states;
  planned_before numeric; planned_after numeric;
  first_held timestamptz;
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'member'));
  SELECT sum(roasted_grams) INTO planned_before FROM public.order_planned_roasted_grams((SELECT v FROM ids WHERE k = 'owner'));
  UPDATE public.roast_batch_work_states SET hold_reason = '  green lot short  '
    WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1') RETURNING * INTO r;
  ASSERT r.hold_reason = 'green lot short', 'reason trimmed';
  ASSERT r.held_at IS NOT NULL AND r.held_by = (SELECT v FROM ids WHERE k = 'member'), 'held stamp';
  first_held := r.held_at;
  ASSERT (SELECT status FROM public.roast_plan_batches WHERE id = r.plan_batch_id) = 'pending', 'status untouched';
  SELECT sum(roasted_grams) INTO planned_after FROM public.order_planned_roasted_grams((SELECT v FROM ids WHERE k = 'owner'));
  ASSERT planned_after = planned_before AND planned_after > 0, format('planned %s -> %s', planned_before, planned_after);

  -- Editing the reason keeps the original stamp.
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'owner'));
  UPDATE public.roast_batch_work_states SET hold_reason = 'green lot short (QC)'
    WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1') RETURNING * INTO r;
  ASSERT r.held_at = first_held AND r.held_by = (SELECT v FROM ids WHERE k = 'member'), 'stamp kept';

  BEGIN
    UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b1');
    RAISE EXCEPTION 'expected batch_on_hold';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'batch_on_hold', SQLERRM;
  END;
  -- Roasts already under way keep flowing: a session save and an edit that changes other fields
  -- (even when the payload repeats the status) are not starts.
  UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b2');
  INSERT INTO public.roast_batch_work_states(plan_batch_id, hold_reason)
    VALUES ((SELECT v FROM ids WHERE k = 'b2'), 'cupping first');
  INSERT INTO public.roast_sessions(user_id, plan_batch_id) VALUES ((SELECT v FROM ids WHERE k = 'owner'), (SELECT v FROM ids WHERE k = 'b2'));
  UPDATE public.roast_plan_batches SET status = 'in-progress', notes = 'second roast lighter'
    WHERE id = (SELECT v FROM ids WHERE k = 'b2');
  BEGIN
    -- The start path's own write: status alone, unchanged value.
    UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b2');
    RAISE EXCEPTION 'expected batch_on_hold (continue)';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'batch_on_hold', SQLERRM;
  END;
  UPDATE public.roast_batch_work_states SET hold_reason = NULL WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b2');
  -- Other batches start normally.
  UPDATE public.roast_plan_batches SET status = 'pending' WHERE id = (SELECT v FROM ids WHERE k = 'b2');
  UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b2');

  UPDATE public.roast_batch_work_states SET hold_reason = NULL
    WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1') RETURNING * INTO r;
  ASSERT r.held_at IS NULL AND r.held_by IS NULL, 'hold cleared';
  UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b1');
  -- A later roast of the same batch is refused again once held.
  UPDATE public.roast_batch_work_states SET hold_reason = 'drum noise'
    WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
  BEGIN
    UPDATE public.roast_plan_batches SET status = 'in-progress' WHERE id = (SELECT v FROM ids WHERE k = 'b1');
    RAISE EXCEPTION 'expected batch_on_hold (in-progress)';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'batch_on_hold', SQLERRM;
  END;
  -- Completing a roast that already happened is not blocked.
  UPDATE public.roast_plan_batches SET status = 'done' WHERE id = (SELECT v FROM ids WHERE k = 'b1');
  RAISE NOTICE 'PASS 4 hold';
END $$;

-- 5. Other workspaces cannot read or write; the batch is not even visible to them.
DO $$
DECLARE n int;
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'other'));
  SELECT count(*) INTO n FROM public.roast_batch_work_states;
  ASSERT n = 0, 'isolated read';
  BEGIN
    INSERT INTO public.roast_batch_work_states(plan_batch_id) VALUES ((SELECT v FROM ids WHERE k = 'b2'));
    RAISE EXCEPTION 'expected refusal';
  EXCEPTION WHEN foreign_key_violation OR insufficient_privilege THEN NULL;
  END;
  UPDATE public.roast_batch_work_states SET hold_reason = 'x';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'isolated update';
  -- Membership probes about someone else's workspace answer false.
  ASSERT NOT public.is_workspace_member((SELECT v FROM ids WHERE k = 'owner'), (SELECT v FROM ids WHERE k = 'member')),
    'no membership probe';
  RAISE NOTICE 'PASS 5 isolation';
END $$;

-- 6. Same gates as the batch: read-only and starter workspaces are refused.
DO $$
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'ro'));
  BEGIN
    INSERT INTO public.roast_batch_work_states(plan_batch_id) VALUES ((SELECT v FROM ids WHERE k = 'ro_b'));
    RAISE EXCEPTION 'expected read_only';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'read_only', SQLERRM;
  END;
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'starter'));
  BEGIN
    INSERT INTO public.roast_batch_work_states(plan_batch_id) VALUES ((SELECT v FROM ids WHERE k = 'st_b'));
    RAISE EXCEPTION 'expected starter_feature_not_included';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'starter_feature_not_included', SQLERRM;
  END;
  -- UPDATE path too, on a row that already exists (written before the workspace went read-only).
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.role', '', true);
  INSERT INTO public.roast_batch_work_states(plan_batch_id) VALUES ((SELECT v FROM ids WHERE k = 'ro_b'));
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'ro'));
  BEGIN
    UPDATE public.roast_batch_work_states SET hold_reason = 'x' WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'ro_b');
    RAISE EXCEPTION 'expected read_only on update';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'read_only', SQLERRM;
  END;
  -- The owner is derived before the gates read it (BEFORE triggers fire in name order).
  ASSERT (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
          WHERE tgrelid = 'public.roast_batch_work_states'::regclass AND NOT tgisinternal AND tgtype & 2 = 2)
         = ARRAY['trg_derive_work_state_owner','trg_readonly_write_block','trg_starter_paid_feature',
                 'trg_work_state_guard','trg_work_states_updated_at'], 'trigger order';
  RAISE NOTICE 'PASS 6 gates';
END $$;

-- 7. No delete, no re-pointing; the row goes with its batch.
DO $$
DECLARE n int;
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM ids WHERE k = 'owner'));
  BEGIN
    DELETE FROM public.roast_batch_work_states;
    RAISE EXCEPTION 'expected no delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.roast_batch_work_states SET plan_batch_id = (SELECT v FROM ids WHERE k = 'b2')
      WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
    RAISE EXCEPTION 'expected immutable batch';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM = 'work_state_batch_immutable', SQLERRM;
  END;
  DELETE FROM public.roast_plan_batches WHERE id = (SELECT v FROM ids WHERE k = 'b1');
  SELECT count(*) INTO n FROM public.roast_batch_work_states WHERE plan_batch_id = (SELECT v FROM ids WHERE k = 'b1');
  ASSERT n = 0, 'cascade';
  RAISE NOTICE 'PASS 7 delete rules';
END $$;

RESET ROLE;
ROLLBACK;
