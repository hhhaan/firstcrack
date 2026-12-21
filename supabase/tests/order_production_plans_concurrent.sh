#!/usr/bin/env bash
# Local only. Two planners race for the same demand; exactly one plan may be written.
# Needs psql and PG* env pointing at a scratch database that already has the migration
# 20261221120000_order_production_plans.sql (or the stub fixture + migration). Leaves seed rows behind.
set -euo pipefail

owner=$(psql -Atqc "SELECT gen_random_uuid()")
psql -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO public.profiles(id, plan) VALUES ('$owner', 'enterprise');
WITH b AS (INSERT INTO public.beans(user_id, name) VALUES ('$owner', 'Race') RETURNING id),
     p AS (INSERT INTO public.products(user_id, name, bean_id, net_weight_grams, yield_pct)
           SELECT '$owner', 'Race 1kg', id, 1000, 0.8 FROM b RETURNING id),
     o AS (INSERT INTO public.orders(user_id, status) VALUES ('$owner', 'paid') RETURNING id)
INSERT INTO public.order_lines(order_id, user_id, product_id, quantity) SELECT o.id, '$owner', p.id, 4 FROM o, p;
SQL
bean=$(psql -Atqc "SELECT id FROM public.beans WHERE user_id = '$owner'")

plan() {
  psql -Atq -v ON_ERROR_STOP=1 <<SQL 2>&1 || true
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '$owner', false), set_config('request.jwt.claims', json_build_object('sub', '$owner', 'role', 'authenticated')::text, false) \g /dev/null
BEGIN;
SELECT 'ok' FROM public.create_order_production_plan('$owner', '2099-02-01',
  '[{"bean_id":"$bean","batch_count":1,"batch_size_kg":5,"yield_pct":0.8}]', gen_random_uuid());
SELECT pg_sleep(1);
COMMIT;
SQL
}

plan > /tmp/plan_a.out & a=$!
plan > /tmp/plan_b.out & b=$!
wait $a $b

rows=$(psql -Atqc "SELECT count(*) FROM public.roast_plan_batches b JOIN public.roast_day_plans d ON d.id = b.plan_id WHERE d.user_id = '$owner'")
refused=$(cat /tmp/plan_a.out /tmp/plan_b.out | grep -c 'production_already_planned' || true)
echo "batches=$rows refused=$refused"
[ "$rows" = 1 ] && [ "$refused" = 1 ] || { cat /tmp/plan_a.out /tmp/plan_b.out; exit 1; }
echo PASS
