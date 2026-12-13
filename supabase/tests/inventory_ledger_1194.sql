-- Local only. Rolls back. Run with psql -v ON_ERROR_STOP=1.
-- #1194: batch complete counts sessions under the batch lock (#891), session output
-- after a batch estimate (#894/#917), bulk in roasting requirements (#895),
-- blend output capped by inputs (#897), one payload per blend op reference (20261214180000).
BEGIN;
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created_slack;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  v_bean uuid;
  bean_b uuid;
  bean_c uuid;
  blend_ref uuid := gen_random_uuid();
  dup_ref uuid := gen_random_uuid();
  v_blend uuid;
  plan_id uuid;
  batch_id uuid;
  blend_batch uuid;
  saved_id uuid := gen_random_uuid();
  later_id uuid := gen_random_uuid();
  product_id uuid;
  order_id uuid;
  v_grams integer;
  v_req jsonb;
  v_raised boolean;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (owner_id, 'ledger-1194@example.invalid');
  UPDATE public.profiles SET plan = 'team' WHERE id = owner_id;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'A') RETURNING id INTO v_bean;
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'B') RETURNING id INTO bean_b;
  INSERT INTO public.beans(user_id, name) VALUES (owner_id, 'C') RETURNING id INTO bean_c;
  INSERT INTO public.blends(user_id, name) VALUES (owner_id, 'House') RETURNING id INTO v_blend;
  INSERT INTO public.blend_components(blend_id, bean_id, ratio_pct) VALUES (v_blend, v_bean, 60), (v_blend, bean_b, 40);
  INSERT INTO public.roast_day_plans(user_id, date) VALUES (owner_id, '2099-03-01') RETURNING id INTO plan_id;

  -- Two 1kg slots; one session already saved its own stock before the complete.
  INSERT INTO public.roast_plan_batches(plan_id, bean_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct)
    VALUES (plan_id, v_bean, 'A', 1, 2, 1) RETURNING id INTO batch_id;
  ASSERT (SELECT batch_count FROM public.roast_plan_batches WHERE id = batch_id) = 2, 'two slots';
  INSERT INTO public.roast_sessions(id, user_id, status, weight_grams, bean_id, plan_batch_id, created_at)
    VALUES (saved_id, owner_id, 'completed', 1000, v_bean, batch_id, now() - interval '2 hours');
  INSERT INTO public.bean_stock_events(user_id, bean_id, delta_grams, event_type, reference_id)
    VALUES (owner_id, v_bean, -1000, 'roast', saved_id);

  -- 3 slots of a 60/40 blend, nothing saved.
  INSERT INTO public.roast_plan_batches(plan_id, blend_id, bean_name, batch_size_kg, target_roasted_kg, yield_pct)
    VALUES (plan_id, v_blend, 'House', 1, 3, 1) RETURNING id INTO blend_batch;

  SET LOCAL ROLE authenticated;

  -- #891 only the unsaved slot is deducted, read under the lock.
  v_grams := public.deduct_plan_batch_remaining(batch_id, 0.82);
  ASSERT v_grams = 1000, format('remaining slot only, got %s', v_grams);
  ASSERT (SELECT sum(delta_grams) FROM public.bean_stock_events WHERE bean_stock_events.bean_id = v_bean
          AND event_type = 'roast') = -2000, 'session + one remaining slot';
  ASSERT (SELECT delta_grams = 820 AND is_estimate FROM public.roasted_stock_events
          WHERE reference_id = batch_id AND event_type = 'roast_inbound'), 'remaining estimate';

  v_raised := false;
  BEGIN
    PERFORM public.deduct_plan_batch_remaining(batch_id, 0.82);
  EXCEPTION WHEN unique_violation THEN
    v_raised := SQLERRM = 'roast_already_deducted';
  END;
  ASSERT v_raised, 'repeat complete is refused';

  v_grams := public.deduct_plan_batch_remaining(blend_batch, 0.8);
  ASSERT v_grams = 3000, 'blend 3 slots';
  ASSERT (SELECT array_agg(-delta_grams ORDER BY delta_grams DESC) FROM public.bean_stock_events
          WHERE reference_id = blend_batch) = ARRAY[1200, 1800], 'blend split 60/40';
  ASSERT (SELECT delta_grams = 2400 AND bean_id IS NULL AND roasted_stock_events.blend_id = v_blend
          FROM public.roasted_stock_events WHERE reference_id = blend_batch), 'blend estimate on the blend';

  -- #917 the session saved before the estimate gets its own measured output.
  PERFORM public.upsert_roasted_inbound(saved_id, owner_id, 910, false);
  ASSERT (SELECT delta_grams = 910 FROM public.roasted_stock_events WHERE reference_id = saved_id),
    'early session own inbound';
  ASSERT (SELECT delta_grams = 820 FROM public.roasted_stock_events WHERE reference_id = batch_id),
    'batch estimate untouched by the early session';
  -- #894 correcting it updates in place.
  PERFORM public.upsert_roasted_inbound(saved_id, owner_id, 930, false);
  ASSERT (SELECT count(*) = 1 AND sum(delta_grams) = 930 FROM public.roasted_stock_events
          WHERE reference_id = saved_id), 'correction in place';
  RESET ROLE;

  -- A session created after the estimate replaces the estimate's last share.
  INSERT INTO public.roast_sessions(id, user_id, status, weight_grams, bean_id, plan_batch_id, created_at)
    VALUES (later_id, owner_id, 'completed', 1000, v_bean, batch_id, now() + interval '1 second');
  SET LOCAL ROLE authenticated;
  PERFORM public.upsert_roasted_inbound(later_id, owner_id, 820, true);
  ASSERT NOT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE reference_id = later_id),
    'no estimate stacked on the batch estimate';
  PERFORM public.upsert_roasted_inbound(later_id, owner_id, 880, false);
  ASSERT NOT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE reference_id = batch_id),
    'last share deletes the batch estimate';
  ASSERT (SELECT delta_grams = 880 FROM public.roasted_stock_events WHERE reference_id = later_id),
    'later session measured inbound';

  -- #897 blend output above inputs is refused; equal passes.
  v_raised := false;
  BEGIN
    PERFORM public.insert_roasted_stock_events_batch(jsonb_build_array(
      jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -500,
                         'event_type', 'blend_consume', 'reference_id', gen_random_uuid())));
    PERFORM public.insert_roasted_stock_events_batch((
      WITH op AS (SELECT gen_random_uuid() AS ref)
      SELECT jsonb_build_array(
        jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -500,
                           'event_type', 'blend_consume', 'reference_id', op.ref),
        jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 501,
                           'event_type', 'blend_produce', 'reference_id', op.ref))
      FROM op));
  EXCEPTION WHEN check_violation THEN
    v_raised := SQLERRM = 'blend_output_exceeds_input';
  END;
  ASSERT v_raised, 'output above input refused';
  PERFORM public.insert_roasted_stock_events_batch((
    WITH op AS (SELECT gen_random_uuid() AS ref)
    SELECT jsonb_build_array(
      jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -500,
                         'event_type', 'blend_consume', 'reference_id', op.ref),
      jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 500,
                         'event_type', 'blend_produce', 'reference_id', op.ref))
    FROM op));
  ASSERT (SELECT sum(delta_grams) FROM public.roasted_stock_events
          WHERE roasted_stock_events.blend_id = v_blend AND event_type = 'blend_produce') = 500, 'equal output kept';
  RESET ROLE;

  -- #895 bean A bulk now = 930 + 880 - 500 = 1310g. 10 units x 200g = 2000g ordered, none packed.
  INSERT INTO public.products(user_id, name, bean_id, net_weight_grams, yield_pct)
    VALUES (owner_id, 'A 200g', v_bean, 200, 1) RETURNING id INTO product_id;
  INSERT INTO public.orders(user_id, platform, platform_order_id, status, ordered_at)
    VALUES (owner_id, 'manual', 'o-1194', 'paid', now()) RETURNING id INTO order_id;
  INSERT INTO public.order_lines(order_id, user_id, platform_line_id, product_id, title, quantity)
    VALUES (order_id, owner_id, 'l-1', product_id, 'A 200g', 10);
  SET LOCAL ROLE authenticated;
  v_req := public.get_roasting_requirements(owner_id);
  ASSERT (v_req->'beans'->0->>'roasted_grams_needed')::integer = 690,
    format('bulk covers 1310 of 2000g, got %s', v_req->'beans');
  ASSERT (v_req->'products'->0->>'shortfall_units')::integer = 10, 'finished-goods shortfall unchanged';
  RESET ROLE;

  -- A blend op reference applies one payload. The first call committed but its response was
  -- lost; the resubmit under the same op id carries edited inputs.
  SET LOCAL ROLE authenticated;
  PERFORM public.insert_roasted_stock_events_batch(jsonb_build_array(
    jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -600,
                       'event_type', 'blend_consume', 'reference_id', blend_ref),
    jsonb_build_object('user_id', owner_id, 'bean_id', bean_b, 'delta_grams', -400,
                       'event_type', 'blend_consume', 'reference_id', blend_ref),
    jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 1000,
                       'event_type', 'blend_produce', 'reference_id', blend_ref)));
  -- The same rows in another order are a retry: no error, nothing added.
  PERFORM public.insert_roasted_stock_events_batch(jsonb_build_array(
    jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 1000,
                       'event_type', 'blend_produce', 'reference_id', blend_ref),
    jsonb_build_object('user_id', owner_id, 'bean_id', bean_b, 'delta_grams', -400,
                       'event_type', 'blend_consume', 'reference_id', blend_ref),
    jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -600,
                       'event_type', 'blend_consume', 'reference_id', blend_ref)));
  ASSERT (SELECT count(*) FROM public.roasted_stock_events WHERE reference_id = blend_ref) = 3,
    'identical retry adds nothing';
  v_raised := false;
  BEGIN
    PERFORM public.insert_roasted_stock_events_batch(jsonb_build_array(
      jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -300,
                         'event_type', 'blend_consume', 'reference_id', blend_ref),
      jsonb_build_object('user_id', owner_id, 'bean_id', bean_c, 'delta_grams', -300,
                         'event_type', 'blend_consume', 'reference_id', blend_ref),
      jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 600,
                         'event_type', 'blend_produce', 'reference_id', blend_ref)));
  EXCEPTION WHEN unique_violation THEN
    v_raised := SQLERRM = 'op_reference_reused';
  END;
  ASSERT v_raised, 'edited payload under a used reference is refused';
  ASSERT (SELECT count(*) = 3
            AND -sum(delta_grams) FILTER (WHERE event_type = 'blend_consume') = 1000
            AND sum(delta_grams) FILTER (WHERE event_type = 'blend_produce') = 1000
          FROM public.roasted_stock_events WHERE reference_id = blend_ref),
    format('reference keeps only the first op: %s', (SELECT jsonb_agg(jsonb_build_array(event_type, delta_grams))
      FROM public.roasted_stock_events WHERE reference_id = blend_ref));
  -- The edited blend under a fresh op id applies.
  PERFORM public.insert_roasted_stock_events_batch((
    WITH op AS (SELECT gen_random_uuid() AS ref)
    SELECT jsonb_build_array(
      jsonb_build_object('user_id', owner_id, 'bean_id', v_bean, 'delta_grams', -300,
                         'event_type', 'blend_consume', 'reference_id', op.ref),
      jsonb_build_object('user_id', owner_id, 'bean_id', bean_c, 'delta_grams', -300,
                         'event_type', 'blend_consume', 'reference_id', op.ref),
      jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 600,
                         'event_type', 'blend_produce', 'reference_id', op.ref))
    FROM op));
  ASSERT (SELECT sum(delta_grams) FROM public.roasted_stock_events
          WHERE roasted_stock_events.bean_id = bean_c AND event_type = 'blend_consume') = -300, 'fresh op applies';
  -- Two rows for one bean cannot both be stored under one reference: refused whole.
  v_raised := false;
  BEGIN
    PERFORM public.insert_roasted_stock_events_batch(jsonb_build_array(
      jsonb_build_object('user_id', owner_id, 'bean_id', bean_b, 'delta_grams', -300,
                         'event_type', 'blend_consume', 'reference_id', dup_ref),
      jsonb_build_object('user_id', owner_id, 'bean_id', bean_b, 'delta_grams', -200,
                         'event_type', 'blend_consume', 'reference_id', dup_ref),
      jsonb_build_object('user_id', owner_id, 'blend_id', v_blend, 'delta_grams', 500,
                         'event_type', 'blend_produce', 'reference_id', dup_ref)));
  EXCEPTION WHEN unique_violation THEN
    v_raised := SQLERRM = 'op_reference_reused';
  END;
  ASSERT v_raised AND NOT EXISTS (SELECT 1 FROM public.roasted_stock_events WHERE reference_id = dup_ref),
    'duplicate bean rows are refused whole';
  RESET ROLE;

  -- Cancelled batch refuses the complete deduction.
  UPDATE public.roast_plan_batches SET exception_type = 'cancelled' WHERE id = blend_batch;
  SET LOCAL ROLE authenticated;
  v_raised := false;
  BEGIN
    PERFORM public.deduct_plan_batch_remaining(blend_batch, 0.82);
  EXCEPTION WHEN raise_exception THEN
    v_raised := SQLERRM = 'plan batch cancelled';
  END;
  ASSERT v_raised, 'cancelled batch refused';
  RESET ROLE;
END;
$$;

ROLLBACK;
