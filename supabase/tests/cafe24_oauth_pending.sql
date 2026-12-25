\set ON_ERROR_STOP on
-- Usage: psql "$LOCAL_DB_URL" -f supabase/tests/cafe24_oauth_pending.sql
BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'starter@example.test'),
  ('e0000000-0000-4000-8000-000000000002', 'other@example.test');
INSERT INTO public.cafe24_oauth_pending(id, user_id, owner_id, shop_identifier, display_name, credentials, code, expires_at)
SELECT ('ea000000-0000-4000-8000-00000000000' || n)::uuid, 'e0000000-0000-4000-8000-000000000001',
       'e0000000-0000-4000-8000-000000000001', 'mall', 'Mall', '{"access_token":"t"}', '123456',
       now() + CASE n WHEN 3 THEN interval '-1 second' ELSE interval '10 minutes' END
FROM generate_series(1, 3) AS n;

SET LOCAL ROLE service_role;
DO $$
DECLARE
  starter constant uuid := 'e0000000-0000-4000-8000-000000000001';
  first_id constant uuid := 'ea000000-0000-4000-8000-000000000001';
  second_id constant uuid := 'ea000000-0000-4000-8000-000000000002';
  claimed jsonb;
BEGIN
  ASSERT public.claim_cafe24_oauth_pending(first_id, 'e0000000-0000-4000-8000-000000000002', '123456')->>'result' = 'expired',
    'another user cannot claim';
  ASSERT public.claim_cafe24_oauth_pending(first_id, starter, '000000')->>'result' = 'wrong_code', 'wrong code';
  claimed := public.claim_cafe24_oauth_pending(first_id, starter, '123456');
  ASSERT claimed->>'result' = 'ok' AND claimed->'credentials'->>'access_token' = 't', 'right code';
  ASSERT public.claim_cafe24_oauth_pending(first_id, starter, '123456')->>'result' = 'expired', 'single use';

  FOR i IN 1..5 LOOP
    ASSERT public.claim_cafe24_oauth_pending(second_id, starter, '000000')->>'result' = 'wrong_code', 'attempt ' || i;
  END LOOP;
  ASSERT public.claim_cafe24_oauth_pending(second_id, starter, '123456')->>'result' = 'expired', 'locked after 5';
  ASSERT public.claim_cafe24_oauth_pending('ea000000-0000-4000-8000-000000000003', starter, '123456')->>'result' = 'expired',
    'past its expiry';
END $$;
RESET ROLE;

DO $$
BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'public.cafe24_oauth_pending', 'SELECT'), 'clients cannot read tokens';
  ASSERT NOT has_function_privilege('authenticated', 'public.claim_cafe24_oauth_pending(uuid, uuid, text)', 'EXECUTE'),
    'clients cannot claim';
END $$;
ROLLBACK;
