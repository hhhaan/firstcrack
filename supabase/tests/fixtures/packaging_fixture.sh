#!/usr/bin/env bash
# Local only. Prints SQL that extends the stub + roast_qc_fixture.sh for packaging_work_orders.sql:
# the real product ledger constraints, indexes and gates, the packaging index on the roasted ledger,
# the production receipt trigger, and the real packaging / fulfilment functions sliced out of their
# migrations (not stand-ins).
set -euo pipefail
cd "$(dirname "$0")/../../migrations"

# Prints the last block of a file that starts at `CREATE [OR REPLACE] FUNCTION <schema>.<name>(`
# and ends at its closing dollar quote (`$$;`, `$function$;` or `END $$;`).
slice() {
  awk -v name="$2" '
    $0 ~ "^CREATE (OR REPLACE )?FUNCTION (public\\.|private\\.)?" name "\\(" { buf = ""; on = 1 }
    on { buf = buf $0 "\n" }
    on && /^(END )?\$(function)?\$;/ { last = buf; on = 0 }
    END { if (last == "") exit 1; printf "%s", last }
  ' "$1"
}

cat <<'SQL'
ALTER TABLE public.roast_sessions
  ADD COLUMN roasted_at timestamptz DEFAULT now(), ADD COLUMN batch_name text, ADD COLUMN total_batch_number integer;
ALTER TABLE public.orders ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.product_stock_events
  ADD COLUMN note text, ADD COLUMN created_by uuid DEFAULT auth.uid(),
  ADD CONSTRAINT product_stock_events_event_type_check CHECK (event_type IN
    ('roast_inbound', 'order_fulfillment', 'order_cancel', 'adjustment', 'write_off')),
  ADD CONSTRAINT sign_by_type CHECK (
    (event_type IN ('roast_inbound', 'order_cancel') AND delta_units > 0)
    OR (event_type IN ('order_fulfillment', 'write_off') AND delta_units < 0)
    OR (event_type = 'adjustment' AND delta_units <> 0));
CREATE UNIQUE INDEX product_stock_events_reference_unique
  ON public.product_stock_events(reference_id, product_id, event_type) WHERE reference_id IS NOT NULL;
CREATE UNIQUE INDEX roasted_packaging_ref_unique ON public.roasted_stock_events(reference_id)
  WHERE event_type = 'packaging' AND reference_id IS NOT NULL;
CREATE TRIGGER trg_readonly_write_block BEFORE INSERT OR UPDATE ON public.product_stock_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_writable();
CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR DELETE OR UPDATE ON public.product_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature();
CREATE TABLE private.inventory_productions (
  workspace_owner_id uuid NOT NULL, production_id uuid NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('roast', 'packaging')), legs text[] NOT NULL,
  transaction_id bigint NOT NULL DEFAULT txid_current(), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_owner_id, production_id));
SQL

slice 20261101051354_mcp_inventory_production_write.sql remember_inventory_production
slice 20261127000000_allow_negative_inventory.sql guard_inventory_ledger
slice 20261127000000_allow_negative_inventory.sql insert_packaging_op
slice 20261127000000_allow_negative_inventory.sql fulfill_order

cat <<'SQL'
CREATE TRIGGER guard_inventory_owner BEFORE INSERT OR DELETE OR UPDATE ON public.product_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_inventory_ledger('delta_units');
CREATE TRIGGER guard_inventory_owner BEFORE INSERT OR DELETE OR UPDATE ON public.roasted_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_inventory_ledger('delta_grams');
CREATE TRIGGER remember_inventory_production AFTER INSERT ON public.product_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.remember_inventory_production();
CREATE TRIGGER remember_inventory_production AFTER INSERT ON public.roasted_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.remember_inventory_production();
SQL
