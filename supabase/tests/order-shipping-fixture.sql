-- Disposable fixture only; deliberately not a full Supabase migration replay.
-- Stubs the tables 20261220120000_order_shipping_bulk_fulfill.sql touches, applies it, and asserts
-- fulfill_orders isolation + order_shipping RLS. Run on a throwaway Postgres 15:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/order-shipping-fixture.sql
\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public, extensions TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_workspace_access(target uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT target = auth.uid() $$;

CREATE TABLE public.orders(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users,
  status text NOT NULL DEFAULT 'paid', fulfilled_at timestamptz, updated_at timestamptz DEFAULT now());
CREATE TABLE public.order_lines(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, order_id uuid REFERENCES public.orders ON DELETE CASCADE,
  product_id uuid, quantity int NOT NULL, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.product_stock_events(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, product_id uuid, delta_units int,
  event_type text, reference_id uuid, created_by uuid);
CREATE UNIQUE INDEX ON public.product_stock_events(reference_id, product_id, event_type) WHERE reference_id IS NOT NULL;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_stock_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY w ON public.orders USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id));
CREATE POLICY w ON public.order_lines USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id));
CREATE POLICY w ON public.product_stock_events USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id));
GRANT SELECT, INSERT, UPDATE ON public.orders, public.order_lines, public.product_stock_events TO authenticated, service_role;

-- Current fulfill_order body (20261127000000_allow_negative_inventory.sql), unchanged.
CREATE OR REPLACE FUNCTION public.fulfill_order(p_order_id uuid) RETURNS void LANGUAGE plpgsql AS $function$
DECLARE v_status text; v_fulfilled_at timestamptz;
BEGIN
  SELECT o.status, o.fulfilled_at INTO v_status, v_fulfilled_at FROM orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found'; END IF;
  IF v_status IN ('cancelled', 'refunded') THEN RAISE EXCEPTION 'order_terminal_not_fulfillable'; END IF;
  IF v_fulfilled_at IS NULL AND EXISTS (SELECT 1 FROM order_lines ol WHERE ol.order_id = p_order_id AND ol.status = 'active' AND ol.product_id IS NULL)
  THEN RAISE EXCEPTION 'order_has_unmapped_lines'; END IF;
  INSERT INTO product_stock_events (user_id, product_id, delta_units, event_type, reference_id, created_by)
  SELECT ol.user_id, ol.product_id, -ol.quantity, 'order_fulfillment', ol.id, auth.uid()
  FROM order_lines ol WHERE ol.order_id = p_order_id AND ol.status = 'active' AND ol.product_id IS NOT NULL
  ON CONFLICT (reference_id, product_id, event_type) WHERE reference_id IS NOT NULL DO NOTHING;
  UPDATE orders SET fulfilled_at = now(), updated_at = now() WHERE id = p_order_id AND fulfilled_at IS NULL;
END; $function$;
GRANT EXECUTE ON FUNCTION public.fulfill_order(uuid) TO authenticated, service_role;

\ir ../migrations/20261220120000_order_shipping_bulk_fulfill.sql

-- Fixture data: owner A with three orders (ok, unmapped, cancelled); stranger B.
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
INSERT INTO public.orders(id, user_id, status) VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'paid'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'paid'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'cancelled');
INSERT INTO public.order_lines(user_id, order_id, product_id, quantity) VALUES
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', gen_random_uuid(), 2),
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000002', NULL, 1),
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000003', gen_random_uuid(), 1);
INSERT INTO public.order_shipping(order_id, user_id, recipient_name) VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'R');

SET ROLE authenticated;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fulfill_orders(ARRAY[
    '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000009']::uuid[]);
  ASSERT jsonb_array_length(r) = 4, 'one result per order';
  ASSERT (r->0->>'ok')::boolean, 'mapped order fulfils';
  ASSERT r->1->>'error' = 'order_has_unmapped_lines', 'unmapped refused: ' || (r->1)::text;
  ASSERT r->2->>'error' = 'order_terminal_not_fulfillable', 'cancelled refused';
  ASSERT r->3->>'error' = 'order_not_found', 'missing order refused';
  ASSERT (SELECT count(*) FROM product_stock_events) = 1, 'exactly one deduction';
  ASSERT (SELECT fulfilled_at IS NOT NULL FROM orders WHERE id = '10000000-0000-0000-0000-000000000001'), 'stamped';
  -- Idempotent replay.
  r := public.fulfill_orders(ARRAY['10000000-0000-0000-0000-000000000001']::uuid[]);
  ASSERT (r->0->>'ok')::boolean AND (SELECT count(*) FROM product_stock_events) = 1, 'replay deducts nothing';
  ASSERT (SELECT count(*) FROM order_shipping) = 1, 'owner reads shipping';
  BEGIN
    INSERT INTO order_shipping(order_id, user_id) VALUES ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a');
    RAISE EXCEPTION 'client insert should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
DO $$
DECLARE r jsonb;
BEGIN
  ASSERT (SELECT count(*) FROM order_shipping) = 0, 'stranger reads no shipping';
  r := public.fulfill_orders(ARRAY['10000000-0000-0000-0000-000000000002']::uuid[]);
  ASSERT r->0->>'error' = 'order_not_found', 'stranger cannot fulfil: ' || r::text;
  BEGIN
    PERFORM public.fulfill_orders(array_fill('10000000-0000-0000-0000-000000000001'::uuid, ARRAY[501]));
    RAISE EXCEPTION 'cap not enforced';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;
\echo order-shipping fixture: OK
