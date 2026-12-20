-- Shipping pipeline for high-volume channel orders.
--
-- 1. order_shipping: structured recipient data per order, extracted by the channel adapters
--    (Cafe24 receivers / Naver shippingAddress / Shopify shipping_address). Courier upload
--    exports read this instead of the platform-specific `orders.raw` JSON.
--    Personal data: workspace members read it, only Edge Functions (service role) write it.
-- 2. fulfill_orders(uuid[]): one round trip for bulk fulfil. Each order runs fulfill_order in
--    its own subtransaction, so one refusal (unmapped line, terminal status) never rolls back
--    the others. SECURITY INVOKER: RLS on orders/order_lines/product_stock_events still applies.

CREATE TABLE public.order_shipping (
  order_id        uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_name  text,
  phone           text,
  mobile          text,
  zipcode         text,
  address1        text,
  address2        text,
  message         text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX order_shipping_user_idx ON public.order_shipping(user_id);

ALTER TABLE public.order_shipping ENABLE ROW LEVEL SECURITY;

CREATE POLICY "workspace access order_shipping" ON public.order_shipping
  FOR SELECT USING (public.has_workspace_access(user_id));

GRANT SELECT ON public.order_shipping TO authenticated;
-- INSERT/UPDATE/DELETE: service_role only (order-sync / order-webhook adapters).

CREATE OR REPLACE FUNCTION public.fulfill_orders(p_order_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
AS $function$
DECLARE
  v_id uuid;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(array_length(p_order_ids, 1), 0) > 500 THEN
    RAISE EXCEPTION 'too_many_orders' USING ERRCODE = 'check_violation';
  END IF;

  FOREACH v_id IN ARRAY coalesce(p_order_ids, '{}'::uuid[]) LOOP
    BEGIN
      PERFORM public.fulfill_order(v_id);
      v_results := v_results || jsonb_build_object('order_id', v_id, 'ok', true);
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_object('order_id', v_id, 'ok', false, 'error', SQLERRM);
    END;
  END LOOP;

  RETURN v_results;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fulfill_orders(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fulfill_orders(uuid[]) TO authenticated, service_role;
