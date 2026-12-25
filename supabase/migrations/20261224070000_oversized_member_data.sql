-- One member's oversized data must not freeze another member's app or the shared database.
-- Function bodies start from 20261017160200 and 20261021142433. CREATE OR REPLACE keeps owner, grants and
-- security mode.

-- The app stores RRULE:FREQ=DAILY|WEEKLY|MONTHLY with INTERVAL, COUNT or UNTIL. DTSTART, WKST and weekdays are
-- allowed in case an older client stored them, so that such a rule can still be edited or ended. Time parts (BYHOUR,
-- BYMINUTE, BYSECOND) and FREQ=HOURLY and faster expand without limit in the client. src/shared/lib/rrule.ts uses
-- the same shape.
-- A trigger, not a CHECK: a CHECK also runs when a rule stored earlier is cancelled, or loses its bean through
-- ON DELETE SET NULL, and would block both.
CREATE FUNCTION private.enforce_recurrence_rule_shape() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF length(NEW.rrule) > 300
     OR NEW.rrule !~ (
       '^(DTSTART:[0-9]{8}(T[0-9]{6}Z?)?\n)?(RRULE:)?FREQ=(DAILY|WEEKLY|MONTHLY)'
       || '(;(INTERVAL=[1-9][0-9]{0,2}|COUNT=[1-9][0-9]{0,2}|UNTIL=[0-9]{8}(T[0-9]{6}Z?)?'
       || '|WKST=(MO|TU|WE|TH|FR|SA|SU)|BYDAY=(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU)){0,6})){0,6}$'
     )
     OR (NEW.rrule LIKE '%FREQ=DAILY%' AND NEW.rrule LIKE '%BYDAY=%') THEN
    RAISE EXCEPTION 'unsupported recurrence rule' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_recurrence_rule_shape() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER validate_recurrence_rule_shape_insert BEFORE INSERT ON public.recurrence_rules
  FOR EACH ROW EXECUTE FUNCTION private.enforce_recurrence_rule_shape();
CREATE TRIGGER validate_recurrence_rule_shape_update BEFORE UPDATE OF rrule ON public.recurrence_rules
  FOR EACH ROW WHEN (NEW.rrule IS DISTINCT FROM OLD.rrule) EXECUTE FUNCTION private.enforce_recurrence_rule_shape();

CREATE OR REPLACE FUNCTION public.get_stock_summary_rows(
  p_user_id uuid,
  p_horizon_days integer DEFAULT 28,
  p_bean_id uuid DEFAULT NULL
)
RETURNS TABLE (
  bean_id uuid,
  current_grams integer,
  available_grams integer,
  reserved_grams integer,
  effective_grams integer
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid := p_user_id;
BEGIN
  IF v_owner_id IS NULL AND p_bean_id IS NOT NULL THEN
    SELECT b.user_id INTO v_owner_id
    FROM public.beans b
    WHERE b.id = p_bean_id;
  END IF;
  IF p_user_id IS NOT NULL AND NOT public.has_workspace_access(p_user_id) THEN
    RAISE EXCEPTION 'access_denied';
  END IF;
  IF p_user_id IS NULL AND p_bean_id IS NULL THEN
    RAISE EXCEPTION 'access_denied';
  END IF;
  -- Each recurrence rule yields up to one row per day, so the caller must not choose an unlimited range.
  -- The app offers 1 to 365 days.
  p_horizon_days := LEAST(GREATEST(COALESCE(p_horizon_days, 28), 0), 366);

  RETURN QUERY
  WITH target_beans AS MATERIALIZED (
    SELECT b.id, b.user_id
    FROM public.beans b
    WHERE b.user_id = v_owner_id
      AND (p_bean_id IS NULL OR b.id = p_bean_id)
  ),
  ledger AS (
    SELECT e.bean_id, SUM(e.delta_grams)::integer AS grams
    FROM public.bean_stock_events e
    JOIN target_beans t ON t.id = e.bean_id
    WHERE e.user_id = v_owner_id
    GROUP BY e.bean_id
  ),
  materialized_candidates AS MATERIALIZED (
    SELECT b.*
    FROM public.roast_plan_batches b
    JOIN public.roast_day_plans p ON p.id = b.plan_id AND p.user_id = v_owner_id
    WHERE b.status IN ('pending', 'in-progress')
      AND b.exception_type IS DISTINCT FROM 'cancelled'
      AND (b.scheduled_date IS NULL OR b.scheduled_date <= CURRENT_DATE + p_horizon_days)
      AND (
        b.bean_id IN (SELECT id FROM target_beans)
        OR EXISTS (
          SELECT 1
          FROM public.blends bl
          JOIN public.blend_components bc ON bc.blend_id = bl.id
          JOIN target_beans t ON t.id = bc.bean_id
          WHERE bl.id = b.blend_id
            AND bl.user_id = v_owner_id
        )
      )
  ),
  completed_sessions AS (
    SELECT s.plan_batch_id, COUNT(*)::integer AS completed
    FROM public.roast_sessions s
    JOIN materialized_candidates b ON b.id = s.plan_batch_id
    -- The daily job bypasses RLS: another workspace's session must not reduce this reservation.
    WHERE s.user_id = v_owner_id
    GROUP BY s.plan_batch_id
  ),
  materialized_reservations AS (
    SELECT x.bean_id, SUM(x.grams)::integer AS grams
    FROM (
      SELECT
        b.bean_id,
        (
          GREATEST(
            0,
            public.calc_plan_batch_count(
              b.target_roasted_kg, b.batch_size_kg, b.yield_pct, b.batch_count
            ) - COALESCE(s.completed, 0)
          ) * b.batch_size_kg * 1000
        )::integer AS grams
      FROM materialized_candidates b
      JOIN target_beans t ON t.id = b.bean_id
      LEFT JOIN completed_sessions s ON s.plan_batch_id = b.id

      UNION ALL

      SELECT
        alloc.bean_id,
        alloc.grams
      FROM materialized_candidates b
      JOIN public.blends bl ON bl.id = b.blend_id AND bl.user_id = v_owner_id
      LEFT JOIN completed_sessions s ON s.plan_batch_id = b.id
      CROSS JOIN LATERAL public.allocate_blend_grams(
        bl.id,
        round(
          GREATEST(
            0,
            public.calc_plan_batch_count(
              b.target_roasted_kg, b.batch_size_kg, b.yield_pct, b.batch_count
            ) - COALESCE(s.completed, 0)
          ) * b.batch_size_kg * 1000
        )::integer
      ) alloc
      JOIN target_beans t ON t.id = alloc.bean_id
      WHERE b.blend_id IS NOT NULL
    ) x
    GROUP BY x.bean_id
  ),
  recurrence_candidates AS MATERIALIZED (
    SELECT
      r.id,
      r.bean_id,
      r.blend_id,
      r.rrule,
      r.dtstart,
      r."until",
      r.batch_size_kg,
      public.calc_plan_batch_count(
        r.target_roasted_kg, r.batch_size_kg, r.yield_pct, NULL
      ) AS batch_count
    FROM public.recurrence_rules r
    WHERE r.user_id = v_owner_id
      AND r.status = 'active'
      AND (r."until" IS NULL OR r."until" >= CURRENT_DATE)
      AND (
        r.bean_id IN (SELECT id FROM target_beans)
        OR EXISTS (
          SELECT 1
          FROM public.blends bl
          JOIN public.blend_components bc ON bc.blend_id = bl.id
          JOIN target_beans t ON t.id = bc.bean_id
          WHERE bl.id = r.blend_id
            AND bl.user_id = v_owner_id
        )
      )
  ),
  recurrence_occurrences AS MATERIALIZED (
    SELECT r.*, occurrence.day
    FROM recurrence_candidates r
    CROSS JOIN LATERAL public.expand_rrule_in_range(
      r.rrule,
      r.dtstart,
      CURRENT_DATE,
      CURRENT_DATE + p_horizon_days,
      r."until"
    ) occurrence(day)
    -- Rows planted before 20261224050000 can belong to another workspace's plan.
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.roast_plan_batches ex
      JOIN public.roast_day_plans ep ON ep.id = ex.plan_id AND ep.user_id = v_owner_id
      WHERE ex.recurrence_rule_id = r.id
        AND ex.original_date = occurrence.day
    )
  ),
  virtual_reservations AS (
    SELECT x.bean_id, SUM(x.grams)::integer AS grams
    FROM (
      SELECT
        r.bean_id,
        (r.batch_count * r.batch_size_kg * 1000)::integer AS grams
      FROM recurrence_occurrences r
      JOIN target_beans t ON t.id = r.bean_id

      UNION ALL

      SELECT
        alloc.bean_id,
        alloc.grams
      FROM recurrence_occurrences r
      JOIN public.blends bl ON bl.id = r.blend_id AND bl.user_id = v_owner_id
      CROSS JOIN LATERAL public.allocate_blend_grams(
        bl.id,
        round(r.batch_count * r.batch_size_kg * 1000)::integer
      ) alloc
      JOIN target_beans t ON t.id = alloc.bean_id
      WHERE r.blend_id IS NOT NULL
    ) x
    GROUP BY x.bean_id
  ),
  summary AS (
    SELECT
      t.id AS bean_id,
      COALESCE(l.grams, 0) AS current_grams,
      COALESCE(l.grams, 0) AS available_grams,
      COALESCE(m.grams, 0) + COALESCE(v.grams, 0) AS reserved_grams
    FROM target_beans t
    LEFT JOIN ledger l ON l.bean_id = t.id
    LEFT JOIN materialized_reservations m ON m.bean_id = t.id
    LEFT JOIN virtual_reservations v ON v.bean_id = t.id
  )
  SELECT
    s.bean_id,
    s.current_grams,
    s.available_grams,
    s.reserved_grams,
    s.available_grams - s.reserved_grams AS effective_grams
  FROM summary s;
END;
$$;

create or replace function public.update_roast_session_record(
  p_session_id uuid,
  p_expected_events jsonb,
  p_expected_heater_events jsonb,
  p_events jsonb,
  p_heater_events jsonb,
  p_drop_temp_celsius integer,
  p_duration_seconds integer,
  p_profile_summary jsonb
) returns public.roast_sessions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old public.roast_sessions;
  v_new public.roast_sessions;
begin
  select * into v_old from public.roast_sessions where id = p_session_id for update;
  if not found then
    raise exception 'roast_record_not_found' using errcode = 'PT404';
  end if;
  if v_old.status <> 'completed' then
    raise exception 'roast_record_not_completed' using errcode = 'PT422';
  end if;
  if v_old.events is distinct from p_expected_events
     or v_old.heater_events is distinct from p_expected_heater_events then
    raise exception 'roast_record_conflict' using errcode = 'PT409';
  end if;

  if jsonb_typeof(p_events) is distinct from 'array'
     or (v_old.events is not null and jsonb_typeof(v_old.events) is distinct from 'array') then
    raise exception 'roast_record_invalid_events' using errcode = 'PT422';
  end if;

  -- Far above any real roast. Every member loads these arrays, and the checks below read all of them.
  -- A record that is already larger stays editable as long as it does not grow.
  if jsonb_array_length(p_events) > greatest(5000, coalesce(jsonb_array_length(v_old.events), 0))
     or length(p_events::text) > greatest(1000000, coalesce(length(v_old.events::text), 0))
     or exists (
       -- Hashed: a member can store thousands of long notes, and comparing every pair would take minutes.
       with stored as materialized (
         select array_agg(md5((e ->> 'id') || ':' || (e ->> 'note'))) as keys
         from jsonb_array_elements(coalesce(v_old.events, '[]'::jsonb)) as o(e)
         where length(e ->> 'note') > 10000
       ),
       changed as materialized (
         select md5((e ->> 'id') || ':' || (e ->> 'note')) as key
         from jsonb_array_elements(p_events) as n(e)
         where length(e ->> 'note') > 10000
       )
       select key from changed
       except
       select unnest(keys) from stored
     ) then
    raise exception 'roast_record_invalid_events' using errcode = 'PT422';
  end if;

  -- Counts are grouped once and joined by id or type, so the work stays linear in the number of events.
  if exists (
    with old_e as (
      select e, e->>'id' as id
      from jsonb_array_elements(coalesce(v_old.events, '[]'::jsonb)) as t(e)
    ),
    old_ids as (
      select distinct id from old_e where id is not null
    ),
    old_types as (
      select distinct e ->> 'type' as type from old_e where e ->> 'type' is not null
    ),
    new_e as (
      select
        t.e,
        t.e ->> 'id' as id,
        count(*) over (partition by t.e ->> 'id') as id_count,
        oi.id is not null as is_stored,
        ot.type is not null as type_is_stored,
        count(*) filter (where oi.id is null) over (partition by t.e ->> 'type') as added_of_type
      from jsonb_array_elements(p_events) as t(e)
      left join old_ids oi on oi.id = t.e ->> 'id'
      left join old_types ot on ot.type = t.e ->> 'type'
    ),
    new_ids as (
      select id, count(*) as id_count from new_e where id is not null group by id
    ),
    -- Materialized: inside EXISTS the planner expects an early hit and compares every pair instead.
    kept as materialized (
      select n.e as new_row, o.e as old_row from new_e n join old_e o on o.id = n.id
    )
    select 1
    from (
      select 1
      from new_e n
      where jsonb_typeof(n.e) is distinct from 'object'
         or jsonb_typeof(n.e -> 'id') is distinct from 'string'
         or n.id = ''
         or n.id_count <> 1
      union all
      select 1
      from old_e o
      left join new_ids ni on ni.id = o.id
      where jsonb_typeof(o.e) is distinct from 'object'
         or jsonb_typeof(o.e -> 'id') is distinct from 'string'
         or o.id = ''
         or ni.id_count > 1
         or (
           ni.id is null
           and coalesce(o.e ->> 'type', '') in (
             'Charge', 'Drop', 'Now', 'Control'
           )
         )
      union all
      select 1
      from kept
      cross join lateral (select kept.new_row as e) n
      cross join lateral (select kept.old_row as e) o
      where jsonb_typeof(n.e) = 'object'
        and jsonb_typeof(o.e) = 'object'
        and (
          case
            when o.e ->> 'type' = 'Heater' then
              (n.e - 'time_sec' - 'temp_c' - 'note')
                is distinct from
              (o.e - 'time_sec' - 'temp_c' - 'note')
              or jsonb_typeof(n.e -> 'note') is distinct from 'string'
              or length(coalesce(n.e ->> 'note', '')) = 0
            when o.e ->> 'type' = 'Note' then
              (n.e - 'time_sec' - 'temp_c' - 'note' - 'gas' - 'airflow' - 'drum')
                is distinct from
              (o.e - 'time_sec' - 'temp_c' - 'note' - 'gas' - 'airflow' - 'drum')
              or (
                n.e ? 'note'
                and jsonb_typeof(n.e -> 'note') not in ('string', 'null')
              )
              or (n.e ? 'gas' and jsonb_typeof(n.e -> 'gas') is distinct from 'string')
              or (n.e ? 'airflow' and jsonb_typeof(n.e -> 'airflow') is distinct from 'string')
              or (n.e ? 'drum' and jsonb_typeof(n.e -> 'drum') is distinct from 'string')
            when o.e ->> 'type' = 'Control' then
              (n.e - 'time_sec' - 'temp_c' - 'applied_control')
                is distinct from
              (o.e - 'time_sec' - 'temp_c' - 'applied_control')
              or (
                (n.e -> 'applied_control') is distinct from (o.e -> 'applied_control')
                and (
                  jsonb_typeof(n.e -> 'applied_control') is distinct from 'object'
                  or exists (
                    select 1 from jsonb_object_keys(n.e -> 'applied_control') as k(key)
                    where k.key not in ('heater', 'fan', 'drum')
                       or jsonb_typeof((n.e -> 'applied_control') -> k.key) is distinct from 'number'
                  )
                )
              )
            else (n.e - 'time_sec' - 'temp_c') is distinct from (o.e - 'time_sec' - 'temp_c')
          end
          or case
               when jsonb_typeof(n.e -> 'time_sec') is distinct from 'number' then true
               when (n.e ->> 'time_sec')::numeric < 0
                    and coalesce(o.e ->> 'type', '') not in ('Note', 'Heater', 'Control') then true
               when o.e ->> 'type' = 'Charge'
                    and (n.e -> 'time_sec') is distinct from (o.e -> 'time_sec')
                    and (n.e ->> 'time_sec')::numeric <> 0 then true
               else false
             end
          or case
               when (n.e -> 'temp_c') is not distinct from (o.e -> 'temp_c') then false
               when not (n.e ? 'temp_c') or jsonb_typeof(n.e -> 'temp_c') = 'null' then false
               when jsonb_typeof(n.e -> 'temp_c') is distinct from 'number' then true
               when (n.e ->> 'temp_c')::numeric < 0 or (n.e ->> 'temp_c')::numeric > 400 then true
               else false
             end
        )
      union all
      select 1
      from new_e n
      where not n.is_stored
        and case
              when jsonb_typeof(n.e) is distinct from 'object' then true
              when coalesce(n.e ->> 'type', '') = 'Note' then
                exists (
                  select 1 from jsonb_object_keys(n.e) as k(key)
                  where k.key not in ('id', 'type', 'time_sec', 'temp_c', 'note', 'gas', 'airflow', 'drum')
                )
                or case jsonb_typeof(n.e -> 'note')
                     when 'string' then false
                     when 'null' then not (
                       (n.e ? 'gas' and jsonb_typeof(n.e -> 'gas') = 'string')
                       or (n.e ? 'airflow' and jsonb_typeof(n.e -> 'airflow') = 'string')
                       or (n.e ? 'drum' and jsonb_typeof(n.e -> 'drum') = 'string')
                     )
                     else true
                   end
                or (n.e ? 'gas' and jsonb_typeof(n.e -> 'gas') is distinct from 'string')
                or (n.e ? 'airflow' and jsonb_typeof(n.e -> 'airflow') is distinct from 'string')
                or (n.e ? 'drum' and jsonb_typeof(n.e -> 'drum') is distinct from 'string')
                or jsonb_typeof(n.e -> 'time_sec') is distinct from 'number'
                or (n.e ->> 'time_sec')::numeric > 5999
                or (n.e ? 'temp_c' and jsonb_typeof(n.e -> 'temp_c') not in ('number', 'null'))
                or (
                  jsonb_typeof(n.e -> 'temp_c') = 'number'
                  and ((n.e ->> 'temp_c')::numeric < 0 or (n.e ->> 'temp_c')::numeric > 400)
                )
              when coalesce(n.e ->> 'type', '') in ('TP', 'Yellow', 'FC Start', 'FC Rolling', 'FC End') then
                exists (
                  select 1 from jsonb_object_keys(n.e) as k(key)
                  where k.key not in ('id', 'type', 'time_sec', 'temp_c')
                )
                or jsonb_typeof(n.e -> 'time_sec') is distinct from 'number'
                or (n.e ->> 'time_sec')::numeric < 0
                or (n.e ->> 'time_sec')::numeric > 5999
                or (n.e ? 'temp_c' and jsonb_typeof(n.e -> 'temp_c') not in ('number', 'null'))
                or (
                  jsonb_typeof(n.e -> 'temp_c') = 'number'
                  and ((n.e ->> 'temp_c')::numeric < 0 or (n.e ->> 'temp_c')::numeric > 400)
                )
                or n.type_is_stored
                or n.added_of_type > 1
              when coalesce(n.e ->> 'type', '') in ('Charge', 'Drop', 'End', 'Heater', 'Now', 'Control')
                or length(coalesce(n.e ->> 'type', '')) = 0
                or length(n.e ->> 'type') > 16 then true
              else
                exists (
                  select 1 from jsonb_object_keys(n.e) as k(key)
                  where k.key not in ('id', 'type', 'time_sec', 'temp_c')
                )
                or jsonb_typeof(n.e -> 'time_sec') is distinct from 'number'
                or (n.e ->> 'time_sec')::numeric < 0
                or (n.e ->> 'time_sec')::numeric > 5999
                or (n.e ? 'temp_c' and jsonb_typeof(n.e -> 'temp_c') not in ('number', 'null'))
                or (
                  jsonb_typeof(n.e -> 'temp_c') = 'number'
                  and ((n.e ->> 'temp_c')::numeric < 0 or (n.e ->> 'temp_c')::numeric > 400)
                )
            end
    ) bad
  ) then
    raise exception 'roast_record_invalid_events' using errcode = 'PT422';
  end if;

  -- Key-mark order. Equal times are allowed. An inversion already stored is left alone
  -- until a changed or new time is part of the pair.
  if exists (
    with old_e as (
      select e->>'id' as id, e->'time_sec' as time_sec
      from jsonb_array_elements(coalesce(v_old.events, '[]'::jsonb)) as t(e)
    ),
    ev as (
      select
        case n.e ->> 'type'
          when 'Charge' then 0
          when 'TP' then 1
          when 'Yellow' then 2
          when 'FC Start' then 3
          when 'FC Rolling' then 4
          when 'FC End' then 5
          when 'Drop' then 6
          when 'End' then 7
          else null
        end as rnk,
        (n.e ->> 'time_sec')::numeric as t,
        (o.id is null or o.time_sec is distinct from (n.e -> 'time_sec')) as touched
      from jsonb_array_elements(p_events) as n(e)
      left join old_e o on o.id = n.e ->> 'id'
      where jsonb_typeof(n.e) = 'object'
        and jsonb_typeof(n.e -> 'time_sec') = 'number'
        and n.e ->> 'type' in ('Charge', 'TP', 'Yellow', 'FC Start', 'FC Rolling', 'FC End', 'Drop', 'End')
    ),
    -- Only the latest and earliest time per mark can break the order.
    by_rank as (
      select
        rnk,
        max(t) as latest,
        max(t) filter (where touched) as latest_touched,
        min(t) as earliest,
        min(t) filter (where touched) as earliest_touched
      from ev
      group by rnk
    )
    select 1
    from by_rank a
    join by_rank b on a.rnk < b.rnk and (a.latest_touched > b.earliest or a.latest > b.earliest_touched)
  ) then
    raise exception 'roast_record_invalid_events' using errcode = 'PT422';
  end if;

  if p_heater_events is not null and jsonb_typeof(p_heater_events) <> 'array' then
    raise exception 'roast_record_invalid_heater' using errcode = 'PT422';
  end if;
  -- A plan holds at most 60 steps; the rest is room for retired door rows. A larger stored plan may only shrink.
  if p_heater_events is not null
     and p_heater_events is distinct from v_old.heater_events
     and (jsonb_array_length(p_heater_events) > greatest(1000,
            case when jsonb_typeof(v_old.heater_events) = 'array' then jsonb_array_length(v_old.heater_events) end)
          or length(p_heater_events::text) > greatest(200000, length(v_old.heater_events::text))) then
    raise exception 'roast_record_invalid_heater' using errcode = 'PT422';
  end if;

  update public.roast_sessions
  set events = p_events,
      heater_events = p_heater_events,
      drop_temp_celsius = p_drop_temp_celsius,
      duration_seconds = p_duration_seconds,
      updated_at = now()
  where id = p_session_id
  returning * into v_new;

  if p_profile_summary is not null then
    update public.roast_profiles
    set charge_temp_celsius = (p_profile_summary ->> 'charge_temp_celsius')::integer,
        drop_temp_celsius = (p_profile_summary ->> 'drop_temp_celsius')::integer,
        duration_sec = (p_profile_summary ->> 'duration_sec')::integer,
        dev_time_sec = (p_profile_summary ->> 'dev_time_sec')::integer,
        dev_pct = (p_profile_summary ->> 'dev_pct')::real,
        updated_at = now()
    where source_session_id = p_session_id;
  end if;

  return v_new;
end;
$$;
