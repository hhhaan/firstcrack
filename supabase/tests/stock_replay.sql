-- Run on a local database with psql -v ON_ERROR_STOP=1 -v owner=<profile uuid>.
BEGIN;
SELECT set_config('test.owner', :'owner', true);
DO $$
DECLARE
  owner_id uuid := current_setting('test.owner')::uuid;
  sku uuid := gen_random_uuid();
  alternate uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  order_key uuid := gen_random_uuid();
  line_key uuid := gen_random_uuid();
  inbound jsonb;
BEGIN
  INSERT INTO products(id,user_id,name,net_weight_grams)
  VALUES (sku,owner_id,'Fixture',200),(alternate,owner_id,'Other',200);
  inbound := jsonb_build_array(jsonb_build_object('user_id',owner_id,'product_id',sku,
    'reference_id',op,'event_type','roast_inbound','delta_units',1));
  PERFORM insert_packaging_op(inbound,'[]');
  PERFORM insert_packaging_op(inbound,'[]');
  BEGIN
    PERFORM insert_packaging_op(jsonb_set(inbound,'{0,delta_units}','2'),'[]');
    RAISE EXCEPTION 'changed units accepted';
  EXCEPTION WHEN unique_violation THEN ASSERT SQLERRM = 'production_exists';
  END;
  BEGIN
    PERFORM insert_packaging_op(jsonb_set(inbound,'{0,product_id}',to_jsonb(alternate)),'[]');
    RAISE EXCEPTION 'changed product accepted';
  EXCEPTION WHEN unique_violation THEN ASSERT SQLERRM = 'production_exists';
  END;
  ASSERT (SELECT count(*) = 1 AND sum(delta_units) = 1 FROM product_stock_events WHERE reference_id=op);

  INSERT INTO orders(id,user_id,platform,platform_order_id,status,ordered_at)
  VALUES (order_key,owner_id,'manual',order_key::text,'paid',now());
  INSERT INTO order_lines(id,order_id,user_id,platform_line_id,product_id,title,quantity)
  VALUES (line_key,order_key,owner_id,'line',sku,'Fixture',2);
  PERFORM fulfill_order(order_key);
  PERFORM fulfill_order(order_key);
  ASSERT (SELECT sum(delta_units) = -1 FROM product_stock_events WHERE product_id=sku), 'negative stock allowed';
  UPDATE order_lines SET quantity=5,product_id=alternate WHERE id=line_key;
  PERFORM cancel_order(order_key);
  PERFORM cancel_order(order_key);
  ASSERT (SELECT count(*) = 2 AND sum(delta_units) = 0 AND bool_and(product_id=sku)
    FROM product_stock_events WHERE reference_id=line_key), 'manual compensation changed';
END $$;
ROLLBACK;
