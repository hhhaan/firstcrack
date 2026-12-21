#!/usr/bin/env bash
# Local only. Prints SQL that turns order_production_stub.sql into a ledger fixture for
# roast_qc_dispositions.sql: the real roasted_stock_events constraints and indexes, the session
# columns the inbound is derived from, the stand-in gates on the ledger, and the real
# inbound / correction / delete functions sliced out of their migrations (not stand-ins).
set -euo pipefail
cd "$(dirname "$0")/../../migrations"

# Prints the last `CREATE OR REPLACE FUNCTION [public.]<name>(` block of a file, through its `$$;`.
slice() {
  awk -v name="$2" '
    $0 ~ "CREATE OR REPLACE FUNCTION (public\\.)?" name "\\(" { buf = ""; on = 1 }
    on { buf = buf $0 "\n" }
    on && /^\$\$;/ { last = buf; on = 0 }
    END { printf "%s", last }
  ' "$1"
}

cat <<'SQL'
ALTER TABLE public.roast_sessions
  ADD COLUMN bean_id uuid, ADD COLUMN blend_id uuid,
  ADD COLUMN weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN output_weight_grams integer CHECK (output_weight_grams IS NULL OR output_weight_grams > 0),
  ADD COLUMN roast_level text,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.roast_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY ws ON public.roast_sessions FOR ALL TO authenticated
  USING (public.has_workspace_access(user_id)) WITH CHECK (public.has_workspace_access(user_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roast_sessions TO authenticated;

ALTER TABLE public.roasted_stock_events
  ADD COLUMN note text, ADD COLUMN created_by uuid,
  ADD CONSTRAINT single_source CHECK (num_nonnulls(bean_id, blend_id) = 1),
  ADD CONSTRAINT delta_sign CHECK (
    (event_type IN ('roast_inbound', 'blend_produce') AND delta_grams > 0)
    OR (event_type IN ('packaging', 'blend_consume', 'write_off') AND delta_grams < 0)
    OR (event_type = 'adjustment' AND delta_grams <> 0)),
  ADD CONSTRAINT roasted_event_type CHECK (event_type IN
    ('roast_inbound', 'packaging', 'blend_consume', 'blend_produce', 'adjustment', 'write_off'));
CREATE UNIQUE INDEX roasted_inbound_session_unique ON public.roasted_stock_events(reference_id)
  WHERE event_type = 'roast_inbound';
CREATE UNIQUE INDEX roasted_adjust_ref_unique ON public.roasted_stock_events(reference_id)
  WHERE event_type IN ('adjustment', 'write_off') AND reference_id IS NOT NULL;
CREATE TRIGGER trg_readonly_write_block BEFORE INSERT OR UPDATE ON public.roasted_stock_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_writable();
CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR DELETE OR UPDATE ON public.roasted_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature();
SQL

slice 20261205120000_inventory_ledger_1194.sql upsert_roasted_inbound
slice 20261021124830_atomic_saved_roast_corrections.sql refresh_session_roasted_inbound
slice 20261021124830_atomic_saved_roast_corrections.sql correct_session_output_weight
slice 20260720124353_inventory_flow_hardening_m3_m7.sql delete_roast_session
