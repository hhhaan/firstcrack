-- Same-owner references (20261225010000_same_owner_references.sql, 20261225030000_profile_source_same_owner.sql).
-- Isolated local database only. Everything rolls back.
--   docker exec -i <local db container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/same_owner_references.sql
BEGIN;
INSERT INTO auth.users(id, email, aud, role, instance_id) VALUES
  ('e0000000-0000-4000-8000-000000000001','victim@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
  ('e0000000-0000-4000-8000-000000000002','attacker@x.test','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
INSERT INTO public.profiles(id) VALUES
  ('e0000000-0000-4000-8000-000000000001'), ('e0000000-0000-4000-8000-000000000002') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET plan = 'team' WHERE id::text LIKE 'e0000000-%';

-- One parent of each kind per owner: ids end in 1 for the victim and 2 for the attacker.
DO $$
DECLARE n int; owner_id uuid;
BEGIN
  FOR n IN 1..2 LOOP
    owner_id := ('e0000000-0000-4000-8000-00000000000' || n)::uuid;
    INSERT INTO public.sales_channel_connections(id, user_id, platform, shop_identifier)
      VALUES (('e1000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'shopify', 'same-owner-' || n);
    INSERT INTO public.orders(id, user_id, platform, platform_order_id, status, ordered_at, connection_id)
      VALUES (('e2000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'shopify', 'same-owner-' || n, 'paid', now(),
              ('e1000000-0000-4000-8000-00000000000' || n)::uuid);
    INSERT INTO public.products(id, user_id, name, net_weight_grams)
      VALUES (('e8000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Bag', 200);
    INSERT INTO public.beans(id, user_id, name) VALUES (('ea000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Bean');
    INSERT INTO public.blends(id, user_id, name) VALUES (('eb000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Blend');
    INSERT INTO public.cupping_form_templates(id, user_id, name, schema)
      VALUES (('ec000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Form', '{}');
    INSERT INTO public.cupping_events(id, user_id, title, form_snapshot)
      VALUES (('e3000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Event', '{}');
    INSERT INTO public.roast_sessions(id, user_id, weight_grams, status)
      VALUES (('e4000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 1000, 'scheduled');
    INSERT INTO public.roast_profiles(id, user_id, name, target_level, source_session_id)
      VALUES (('e9000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, 'Profile', 'Medium', ('e4000000-0000-4000-8000-00000000000' || n)::uuid);
    INSERT INTO public.cupping_samples(id, user_id, event_id, roast_session_id, label)
      VALUES (('e5000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, ('e3000000-0000-4000-8000-00000000000' || n)::uuid,
              ('e4000000-0000-4000-8000-00000000000' || n)::uuid, 'A');
    INSERT INTO public.cupping_invites(id, user_id, event_id, token, expires_at)
      VALUES (('e6000000-0000-4000-8000-00000000000' || n)::uuid, owner_id, ('e3000000-0000-4000-8000-00000000000' || n)::uuid,
              'same-owner-' || n, now() + interval '1 day');
  END LOOP;
END $$;

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true),
       set_config('request.jwt.claims', '{"sub":"e0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  me constant text := '''e0000000-0000-4000-8000-000000000002''';
  attack text;
BEGIN
  FOREACH attack IN ARRAY ARRAY[
    format('INSERT INTO public.orders(user_id, platform, platform_order_id, status, ordered_at, connection_id) VALUES (%s, ''shopify'', ''x'', ''paid'', now(), ''e1000000-0000-4000-8000-000000000001'')', me),
    'UPDATE public.orders SET connection_id = ''e1000000-0000-4000-8000-000000000001'' WHERE id = ''e2000000-0000-4000-8000-000000000002''',
    format('INSERT INTO public.order_lines(order_id, user_id, platform_line_id, title, quantity) VALUES (''e2000000-0000-4000-8000-000000000001'', %s, ''x'', ''x'', 1)', me),
    format('INSERT INTO public.order_lines(order_id, user_id, platform_line_id, title, quantity, product_id) VALUES (''e2000000-0000-4000-8000-000000000002'', %s, ''x'', ''x'', 1, ''e8000000-0000-4000-8000-000000000001'')', me),
    format('INSERT INTO public.cuppings(user_id, roast_profile_id, scores, total_score) VALUES (%s, ''e9000000-0000-4000-8000-000000000001'', ''{}'', 1)', me),
    format('INSERT INTO public.cupping_samples(user_id, event_id, label) VALUES (%s, ''e3000000-0000-4000-8000-000000000001'', ''x'')', me),
    'UPDATE public.cupping_samples SET roast_session_id = ''e4000000-0000-4000-8000-000000000001'' WHERE id = ''e5000000-0000-4000-8000-000000000002''',
    format('INSERT INTO public.cupping_invites(user_id, event_id, token, expires_at) VALUES (%s, ''e3000000-0000-4000-8000-000000000001'', ''x'', now() + interval ''1 day'')', me),
    format('INSERT INTO public.cupping_invites(user_id, sample_id, token, expires_at) VALUES (%s, ''e5000000-0000-4000-8000-000000000001'', ''x'', now() + interval ''1 day'')', me),
    format('INSERT INTO public.cuppings(user_id, sample_id, scores, total_score) VALUES (%s, ''e5000000-0000-4000-8000-000000000001'', ''{}'', 1)', me),
    format('INSERT INTO public.cuppings(user_id, invite_id, scores, total_score) VALUES (%s, ''e6000000-0000-4000-8000-000000000001'', ''{}'', 1)', me),
    format('INSERT INTO public.cuppings(user_id, roast_session_id, scores, total_score) VALUES (%s, ''e4000000-0000-4000-8000-000000000001'', ''{}'', 1)', me),
    format('INSERT INTO public.roast_profiles(user_id, name, target_level, source_session_id) VALUES (%s, ''x'', ''Medium'', ''e4000000-0000-4000-8000-000000000001'')', me),
    format('INSERT INTO public.product_channel_skus(user_id, product_id, platform, external_key) VALUES (%s, ''e8000000-0000-4000-8000-000000000001'', ''shopify'', ''x'')', me),
    'UPDATE public.products SET bean_id = ''ea000000-0000-4000-8000-000000000001'' WHERE id = ''e8000000-0000-4000-8000-000000000002''',
    'UPDATE public.products SET blend_id = ''eb000000-0000-4000-8000-000000000001'' WHERE id = ''e8000000-0000-4000-8000-000000000002''',
    'UPDATE public.products SET roast_profile_id = ''e9000000-0000-4000-8000-000000000001'' WHERE id = ''e8000000-0000-4000-8000-000000000002''',
    'UPDATE public.cupping_events SET form_template_id = ''ec000000-0000-4000-8000-000000000001'' WHERE id = ''e3000000-0000-4000-8000-000000000002''',
    format('INSERT INTO public.inventory_alerts(user_id, bean_id, reason, current_grams, available_grams, reserved_grams, effective_grams) VALUES (%s, ''ea000000-0000-4000-8000-000000000001'', ''low'', 0, 0, 0, 0)', me),
    -- A missing parent fails the same way as a foreign one.
    format('INSERT INTO public.cupping_samples(user_id, event_id, label) VALUES (%s, ''e3000000-0000-4000-8000-000000000009'', ''x'')', me)
  ] LOOP
    BEGIN
      EXECUTE attack;
      RAISE EXCEPTION 'accepted: %', attack;
    EXCEPTION WHEN check_violation THEN
      ASSERT SQLERRM LIKE '% owner mismatch', SQLERRM;
    END;
  END LOOP;

  -- Own references still work.
  INSERT INTO public.roast_profiles(user_id, name, target_level, source_session_id)
    VALUES ('e0000000-0000-4000-8000-000000000002', 'Own', 'Medium', 'e4000000-0000-4000-8000-000000000002');
  UPDATE public.products SET blend_id = 'eb000000-0000-4000-8000-000000000002',
    roast_profile_id = 'e9000000-0000-4000-8000-000000000002' WHERE id = 'e8000000-0000-4000-8000-000000000002';
  UPDATE public.cupping_events SET form_template_id = 'ec000000-0000-4000-8000-000000000002'
    WHERE id = 'e3000000-0000-4000-8000-000000000002';
  INSERT INTO public.product_channel_skus(user_id, product_id, platform, external_key)
    VALUES ('e0000000-0000-4000-8000-000000000002', 'e8000000-0000-4000-8000-000000000002', 'shopify', 'own');
  INSERT INTO public.order_lines(order_id, user_id, platform_line_id, title, quantity, product_id)
    VALUES ('e2000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'own', 'Bag', 1, 'e8000000-0000-4000-8000-000000000002');
  INSERT INTO public.cuppings(user_id, sample_id, invite_id, roast_session_id, roast_profile_id, scores, total_score)
    VALUES ('e0000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002',
            'e6000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000002',
            'e9000000-0000-4000-8000-000000000002', '{}', 80);
END $$;
RESET ROLE;

-- Rows planted before the migration: they stay editable, and they neither capture nor block a real scorecard.
SET LOCAL session_replication_role = replica;
INSERT INTO public.cuppings(id, user_id, invite_id, sample_id, cupped_by, scores, total_score) VALUES
  ('e7000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'e6000000-0000-4000-8000-000000000001',
   'e5000000-0000-4000-8000-000000000001', 'Guest', '{}', 1);
SET LOCAL session_replication_role = origin;
UPDATE public.cuppings SET notes = 'edited', invite_id = invite_id WHERE id = 'e7000000-0000-4000-8000-000000000001';

SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
DO $$
DECLARE seat uuid;
BEGIN
  INSERT INTO public.cupping_participants(invite_id, user_id, cupped_by)
    VALUES ('e6000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'Guest') RETURNING id INTO seat;
  PERFORM public.write_cupping_scorecards_batch(
    p_invite_id => 'e6000000-0000-4000-8000-000000000001', p_participant_id => seat, p_cupped_by => 'Guest', p_publish => true,
    p_cards => '[{"sample_id":"e5000000-0000-4000-8000-000000000001","roast_session_id":"e4000000-0000-4000-8000-000000000001","scores":{},"total_score":88,"defects":0,"notes":null,"descriptors":[],"form_version":"sca_v1"}]');
  ASSERT (SELECT total_score FROM public.cuppings WHERE invite_id = 'e6000000-0000-4000-8000-000000000001'
          AND user_id = 'e0000000-0000-4000-8000-000000000001') = 88, 'owner scorecard written';
  ASSERT (SELECT total_score FROM public.cuppings WHERE id = 'e7000000-0000-4000-8000-000000000001') = 1, 'planted row untouched';
END $$;

-- Deleting parents or the whole account still cascades.
DELETE FROM public.sales_channel_connections WHERE id = 'e1000000-0000-4000-8000-000000000002';
DELETE FROM public.cupping_events WHERE id = 'e3000000-0000-4000-8000-000000000002';
DELETE FROM auth.users WHERE id = 'e0000000-0000-4000-8000-000000000001';
DO $$
BEGIN
  ASSERT (SELECT connection_id IS NULL FROM public.orders WHERE id = 'e2000000-0000-4000-8000-000000000002'), 'order kept, link cleared';
  ASSERT NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = 'e0000000-0000-4000-8000-000000000001'), 'account deleted';
END $$;
ROLLBACK;
