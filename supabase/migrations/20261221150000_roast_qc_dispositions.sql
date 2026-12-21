-- QC disposition per saved roast (actual output / QC, Phase 6).
--
-- * roast_qc_events is the append-only history of pass / fail decisions on one roast session.
--   The latest event is the current decision. Clients only read it; writes go through
--   record_roast_qc, which also books the roasted-ledger compensation in the same transaction.
-- * Fail writes off the session's roasted inbound (write_off, reference = the QC event id);
--   a later pass after a fail books the same grams back (adjustment). Nothing is deleted:
--   the inbound row, the green deduction and the session stay as they were.
-- * While a roast is failed its weights, roast level and bean/blend cannot change and it
--   cannot be deleted, so the write-off never goes stale. Revert (pass), correct, fail again.
-- * Rework is a new batch: the write-off lowers roasted stock, roasting requirements reopen the
--   order demand and create_order_production_plan allocates the top-up batch.
-- * No new plan gate. The ledger and this table keep the read-only and starter triggers.

-- ── 1. History ────────────────────────────────────────────────────────────────

CREATE TABLE public.roast_qc_events (
  -- Client request id: a replay returns the stored row instead of booking again.
  id           uuid PRIMARY KEY,
  seq          bigint GENERATED ALWAYS AS IDENTITY,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Plain uuid, no FK: the decision history outlives a roast deleted after a revert.
  session_id   uuid NOT NULL,
  decision     text NOT NULL CHECK (decision IN ('pass', 'fail')),
  reason       text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
  bean_id      uuid,
  blend_id     uuid,
  -- Signed roasted grams this event booked (write_off < 0, adjustment > 0, 0 when none).
  ledger_grams integer NOT NULL DEFAULT 0,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT roast_qc_fail_has_reason CHECK (decision <> 'fail' OR reason IS NOT NULL)
);

COMMENT ON TABLE public.roast_qc_events IS
  'Append-only QC decisions per roast session. Latest seq is current. Written only by record_roast_qc.';

CREATE INDEX roast_qc_events_session_idx ON public.roast_qc_events(session_id, seq DESC);
CREATE INDEX roast_qc_events_owner_idx ON public.roast_qc_events(user_id);

ALTER TABLE public.roast_qc_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY roast_qc_events_select ON public.roast_qc_events
  FOR SELECT TO authenticated USING (public.has_workspace_access(user_id));

-- Default privileges grant ALL to anon/authenticated on new tables: take them back.
REVOKE ALL ON public.roast_qc_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.roast_qc_events TO authenticated;
GRANT ALL ON public.roast_qc_events TO service_role;

CREATE TRIGGER trg_readonly_write_block BEFORE INSERT OR UPDATE ON public.roast_qc_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_writable();
CREATE TRIGGER trg_starter_paid_feature BEFORE INSERT OR DELETE OR UPDATE ON public.roast_qc_events
  FOR EACH ROW EXECUTE FUNCTION private.enforce_starter_paid_feature();

-- ── 2. Current decision ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION private.roast_qc_failed(p_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT e.decision = 'fail' FROM public.roast_qc_events e
    WHERE e.session_id = p_session_id ORDER BY e.seq DESC LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION private.roast_qc_failed(uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. Record a decision ──────────────────────────────────────────────────────
-- Errors: access_denied (42501), invalid_qc_decision / qc_reason_required (22023),
-- qc_event_conflict (23505, the id was used for another decision), qc_no_inbound (the roast has
-- no roasted inbound of its own, e.g. a batch completed without a saved roast), and
-- qc_stock_consumed (bulk stock of that bean or blend is already below the roast's output, so it
-- was packaged or blended: adjust that stock first). All 23514 unless noted.

CREATE OR REPLACE FUNCTION public.record_roast_qc(
  p_event_id uuid,
  p_session_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_owner uuid;
  v_row public.roast_qc_events;
  v_current text;
  v_inbound public.roasted_stock_events;
  v_fail public.roast_qc_events;
  v_reason text := NULLIF(btrim(p_reason), '');
  v_delta integer := 0;
  v_bean uuid;
  v_blend uuid;
  v_balance bigint;
BEGIN
  IF p_event_id IS NULL OR p_session_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('pass', 'fail') THEN
    RAISE EXCEPTION 'invalid_qc_decision' USING ERRCODE = '22023';
  END IF;

  -- Same lock order as correct_session_output_weight: session first, then its inbound.
  SELECT user_id INTO v_owner FROM public.roast_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_workspace_access(v_owner) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.roast_qc_events WHERE id = p_event_id;
  IF FOUND THEN
    IF v_row.session_id <> p_session_id OR v_row.decision <> p_decision OR v_row.user_id <> v_owner THEN
      RAISE EXCEPTION 'qc_event_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('id', v_row.id, 'session_id', v_row.session_id, 'decision', v_row.decision,
      'ledger_grams', v_row.ledger_grams, 'replayed', true);
  END IF;

  IF p_decision = 'fail' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'qc_reason_required' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'invalid_qc_decision' USING ERRCODE = '22023';
  END IF;

  SELECT decision INTO v_current FROM public.roast_qc_events
  WHERE session_id = p_session_id ORDER BY seq DESC LIMIT 1;

  IF p_decision = 'fail' AND v_current IS DISTINCT FROM 'fail' THEN
    SELECT * INTO v_inbound FROM public.roasted_stock_events
    WHERE reference_id = p_session_id AND event_type = 'roast_inbound'
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'qc_no_inbound' USING ERRCODE = '23514';
    END IF;
    v_bean := v_inbound.bean_id;
    v_blend := v_inbound.blend_id;
    SELECT COALESCE(SUM(delta_grams), 0) INTO v_balance FROM public.roasted_stock_events
    WHERE user_id = v_owner AND bean_id IS NOT DISTINCT FROM v_bean AND blend_id IS NOT DISTINCT FROM v_blend;
    IF v_balance < v_inbound.delta_grams THEN
      RAISE EXCEPTION 'qc_stock_consumed' USING ERRCODE = '23514',
        DETAIL = format('balance=%s output=%s', v_balance, v_inbound.delta_grams);
    END IF;
    v_delta := -v_inbound.delta_grams;
    INSERT INTO public.roasted_stock_events(user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, created_by)
    VALUES (v_owner, v_bean, v_blend, v_delta, 'write_off', p_event_id, 'QC 불합격', auth.uid());
  ELSIF p_decision = 'pass' AND v_current = 'fail' THEN
    -- Book back exactly what is still written off: the session's net QC grams (each earlier
    -- fail/pass pair nets to zero; a repeated fail books nothing). The inbound cannot change
    -- while failed, so this equals the open write-off.
    SELECT * INTO v_fail FROM public.roast_qc_events
    WHERE session_id = p_session_id AND ledger_grams < 0 ORDER BY seq DESC LIMIT 1;
    v_bean := v_fail.bean_id;
    v_blend := v_fail.blend_id;
    SELECT -COALESCE(SUM(ledger_grams), 0) INTO v_delta FROM public.roast_qc_events WHERE session_id = p_session_id;
    IF v_delta > 0 THEN
      INSERT INTO public.roasted_stock_events(user_id, bean_id, blend_id, delta_grams, event_type, reference_id, note, created_by)
      VALUES (v_owner, v_bean, v_blend, v_delta, 'adjustment', p_event_id, 'QC 불합격 해제', auth.uid());
    ELSE
      v_delta := 0;
    END IF;
  END IF;

  INSERT INTO public.roast_qc_events(id, user_id, session_id, decision, reason, bean_id, blend_id, ledger_grams, created_by)
  VALUES (p_event_id, v_owner, p_session_id, p_decision, v_reason, v_bean, v_blend, v_delta, auth.uid())
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('id', v_row.id, 'session_id', v_row.session_id, 'decision', v_row.decision,
    'ledger_grams', v_row.ledger_grams, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.record_roast_qc(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_roast_qc(uuid, uuid, text, text) TO authenticated, service_role;

-- ── 4. Keep the write-off true ────────────────────────────────────────────────
-- A failed roast cannot change what its inbound is based on, and cannot be deleted
-- (delete_roast_session deletes the inbound first, so the whole call rolls back).
-- QC ledger rows are not edited or deleted by clients; a revert is a new row.
-- Non-client roles (account deletion cascades, service jobs) pass, like the other gates.

CREATE OR REPLACE FUNCTION private.refuse_change_of_failed_roast()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT private.roast_qc_failed(OLD.id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE'
     OR NEW.weight_grams IS DISTINCT FROM OLD.weight_grams
     OR NEW.output_weight_grams IS DISTINCT FROM OLD.output_weight_grams
     OR NEW.roast_level IS DISTINCT FROM OLD.roast_level
     OR NEW.bean_id IS DISTINCT FROM OLD.bean_id
     OR NEW.blend_id IS DISTINCT FROM OLD.blend_id THEN
    RAISE EXCEPTION 'roast_qc_failed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.refuse_change_of_failed_roast() FROM PUBLIC, anon, authenticated;

-- Fires only for the columns the inbound is derived from, so live-roast saves stay untouched.
CREATE TRIGGER trg_refuse_change_of_failed_roast
  BEFORE UPDATE OF weight_grams, output_weight_grams, roast_level, bean_id, blend_id OR DELETE ON public.roast_sessions
  FOR EACH ROW EXECUTE FUNCTION private.refuse_change_of_failed_roast();

CREATE OR REPLACE FUNCTION private.guard_roast_qc_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF OLD.reference_id IS NOT NULL AND (
       (OLD.event_type = 'roast_inbound' AND private.roast_qc_failed(OLD.reference_id))
       OR (OLD.event_type IN ('write_off', 'adjustment')
           AND EXISTS (SELECT 1 FROM public.roast_qc_events e WHERE e.id = OLD.reference_id))) THEN
    RAISE EXCEPTION 'roast_qc_failed' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_roast_qc_ledger() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_guard_roast_qc_ledger BEFORE UPDATE OR DELETE ON public.roasted_stock_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_roast_qc_ledger();
