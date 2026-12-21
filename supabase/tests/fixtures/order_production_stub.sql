CREATE SCHEMA IF NOT EXISTS private;
-- Local only. Minimal stand-in for the hosted baseline schema, which the repository does not hold
-- (the first migrations are empty placeholders, so `supabase db reset --local` cannot replay from
-- scratch). It recreates only the columns, grants and policies that
-- 20261221120000_order_production_plans.sql and supabase/tests/order_production_plans.sql touch.
-- Load into a bare supabase/postgres container, then apply the migration and the test:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/fixtures/order_production_stub.sql
--   psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261221120000_order_production_plans.sql
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/order_production_plans.sql
CREATE TABLE public.profiles (id uuid PRIMARY KEY, plan text NOT NULL DEFAULT 'enterprise');
CREATE TABLE public.organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL);
CREATE TABLE public.organization_members (org_id uuid NOT NULL, user_id uuid NOT NULL);

CREATE FUNCTION public.has_workspace_access(target_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() = target_owner OR EXISTS (
    SELECT 1 FROM organizations o JOIN organization_members m ON m.org_id = o.id
    WHERE o.owner_id = target_owner AND m.user_id = auth.uid());
$$;

CREATE TABLE public.beans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), name text NOT NULL);
CREATE TABLE public.blends (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), name text NOT NULL);
CREATE TABLE public.blend_components (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), blend_id uuid NOT NULL REFERENCES public.blends(id), bean_id uuid NOT NULL REFERENCES public.beans(id), ratio_pct numeric NOT NULL);
CREATE TABLE public.roast_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, name text NOT NULL DEFAULT 'p', batch_size_kg numeric);
CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), name text NOT NULL,
  bean_id uuid REFERENCES public.beans(id), blend_id uuid REFERENCES public.blends(id), roast_profile_id uuid REFERENCES public.roast_profiles(id),
  net_weight_grams integer NOT NULL, yield_pct numeric NOT NULL DEFAULT 0.85, is_active boolean NOT NULL DEFAULT true, sku text);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), platform text NOT NULL DEFAULT 'manual',
  platform_order_id text NOT NULL DEFAULT gen_random_uuid()::text, status text NOT NULL, ordered_at timestamptz NOT NULL DEFAULT now(),
  fulfilled_at timestamptz);
CREATE TABLE public.order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL, product_id uuid REFERENCES public.products(id), quantity integer NOT NULL, status text NOT NULL DEFAULT 'active',
  title text NOT NULL DEFAULT '', platform_line_id text NOT NULL DEFAULT gen_random_uuid()::text);
CREATE TABLE public.roast_day_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id), date date NOT NULL,
  notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, date));
CREATE TABLE public.roast_plan_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid NOT NULL REFERENCES public.roast_day_plans(id) ON DELETE CASCADE,
  bean_id uuid REFERENCES public.beans(id), blend_id uuid REFERENCES public.blends(id), roast_profile_id uuid,
  bean_name text NOT NULL DEFAULT '', green_lot text NOT NULL DEFAULT '', machine_id text, notes text NOT NULL DEFAULT '',
  batch_type text NOT NULL DEFAULT '', batch_size_kg numeric NOT NULL DEFAULT 0, target_roasted_kg numeric NOT NULL DEFAULT 0,
  yield_pct numeric NOT NULL DEFAULT 0, order_index integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'pending',
  exception_type text, recurrence_rule_id uuid, scheduled_date date, original_date date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  batch_count integer NOT NULL GENERATED ALWAYS AS (
    CASE WHEN batch_size_kg <= 0 OR target_roasted_kg <= 0 THEN 1
    ELSE ceil(target_roasted_kg / (batch_size_kg * greatest(coalesce(yield_pct, 1), 0.0001)))::integer END) STORED);
CREATE TABLE public.roast_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, plan_batch_id uuid REFERENCES public.roast_plan_batches(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'completed');
CREATE TABLE public.bean_stock_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, bean_id uuid NOT NULL, delta_grams integer NOT NULL,
  event_type text NOT NULL, reference_id uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.roasted_stock_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, bean_id uuid, blend_id uuid, delta_grams integer NOT NULL,
  event_type text NOT NULL, reference_id uuid, is_estimate boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.product_stock_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, product_id uuid NOT NULL, delta_units integer NOT NULL,
  event_type text NOT NULL, reference_id uuid, created_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION public.roast_deduction_blocked(p_reference_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM bean_stock_events WHERE reference_id = p_reference_id AND event_type = 'roast');
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['beans','blends','products','orders','order_lines','roast_day_plans','bean_stock_events',
    'roasted_stock_events','product_stock_events','roast_profiles'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY ws ON public.%I FOR ALL TO authenticated USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
  END LOOP;
END $$;
ALTER TABLE public.roast_plan_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY ws ON public.roast_plan_batches FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.roast_day_plans d WHERE d.id = plan_id AND public.has_workspace_access(d.user_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.roast_day_plans d WHERE d.id = plan_id AND public.has_workspace_access(d.user_id)));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roast_plan_batches TO authenticated;
GRANT SELECT ON public.blend_components, public.profiles TO authenticated;
GRANT SELECT, INSERT ON public.roast_sessions TO authenticated;
