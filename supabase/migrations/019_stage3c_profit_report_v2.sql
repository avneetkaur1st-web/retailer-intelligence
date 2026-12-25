-- =============================================================================
-- Migration: 019_stage3c_profit_report_v2.sql
-- Stage 3C, part 4: the database part of Profit Report V2.
--
-- STATUS: written and checked offline only. Not yet run against PostgreSQL. Tests and
-- installation each need their own approval.
--
-- Prerequisites:
--   - Migration 018 is installed (013 to 018).
--   - Migration 012 is installed (Stage 10, 005 to 012). 019 cannot work without it.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Adds:
--   production_report_counters       one row per business: the last number of each sequence
--   production_report_numbers        append-only: the number of each run, correction and reversal
--   number_production_event()        private trigger function that gives out the numbers
--   get_report_watermark_v2(...)     the cutoff of a report: four sequences
--   get_production_cost_breakdown(...)  production cost of a period, at a cutoff
--
-- How the numbers work:
--   * Each new run gets the next production number of its business. Each new correction or
--     reversal gets the next correction number; the two kinds share one sequence.
--   * The number is given inside the statement that saves the run, correction or reversal, so
--     both are saved together or not at all. A failed request leaves no gap.
--   * Taking a number locks the counter row of the business until COMMIT. So numbers are
--     committed in their own order: a change that is saved later always gets a number above
--     every cutoff that was returned earlier. No timestamp is used for this.
--   * record_production, record_production_v2, correct_production and reverse_production lock
--     their products before they save the row, and lock no other product afterwards. The counter
--     is therefore always the last lock, and it adds no way to deadlock. Two productions of one
--     business now wait for each other, also when they share no product. Sales never wait for it.
--   * A report only reads. It takes no lock and never waits for a production.
--
-- Rules of the breakdown:
--   * A run belongs to the India date on which it was produced, whenever it was corrected.
--   * It counts at its corrected cost as of the cutoff. A run that was reversed by then is left out.
--   * total = materials + wastage + extra cost.
--   * This is information, not another deduction. Production cost reaches the profit through
--     the cost of the goods sold. Profit stays sales - cost of sales - payroll - staff expenses.
--
-- Existing rows, functions and policies of 002 to 018 remain unchanged. Three existing tables
-- each get one more trigger. Runs, corrections and reversals that exist already are numbered
-- here in the order in which they moved stock.
--
-- Not included: the report screen (Stage 4).
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF pg_catalog.to_regprocedure('public.correct_production(uuid,uuid,jsonb,text)') IS NULL
     OR pg_catalog.to_regclass('public.production_corrections') IS NULL
     OR pg_catalog.to_regclass('public.production_reversals') IS NULL
     OR pg_catalog.to_regprocedure('public.prevent_production_line_mutation()') IS NULL THEN
    RAISE EXCEPTION '019: migration 018 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regprocedure('public.get_report_watermark(uuid)') IS NULL
     OR pg_catalog.to_regclass('public.business_staff_counters') IS NULL THEN
    RAISE EXCEPTION '019: migration 012 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.production_report_counters') IS NOT NULL
     OR pg_catalog.to_regclass('public.production_report_numbers') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('number_production_event', 'get_report_watermark_v2', 'get_production_cost_breakdown')
     ) THEN
    RAISE EXCEPTION '019: one or more Profit Report V2 objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Section 3 must see everything that was committed before its lock was granted.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '019: must run in a READ COMMITTED transaction.' USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- No run, correction or reversal can be saved between numbering the existing ones and
-- COMMIT. Reading stays possible.
LOCK TABLE public.production_runs, public.production_corrections, public.production_reversals
  IN SHARE ROW EXCLUSIVE MODE;

-- -----------------------------------------------------------------------------
-- 1. Counters and numbers
-- -----------------------------------------------------------------------------
CREATE TABLE public.production_report_counters (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE RESTRICT,
  last_production_seq bigint NOT NULL DEFAULT 0,
  last_correction_seq bigint NOT NULL DEFAULT 0,

  CONSTRAINT production_report_counters_seq_check
    CHECK (last_production_seq >= 0 AND last_correction_seq >= 0)
);

CREATE TABLE public.production_report_numbers (
  business_id uuid NOT NULL,
  -- 'production': a run. 'correction': a correction or a reversal.
  sequence_name text NOT NULL,
  seq bigint NOT NULL,
  -- The run itself, or the run that was corrected or reversed.
  production_run_id uuid NOT NULL,
  production_correction_id uuid,
  production_reversal_id uuid,

  PRIMARY KEY (business_id, sequence_name, seq),
  CONSTRAINT production_report_numbers_run_fk
    FOREIGN KEY (production_run_id, business_id)
    REFERENCES public.production_runs (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_report_numbers_correction_fk
    FOREIGN KEY (production_correction_id, production_run_id, business_id)
    REFERENCES public.production_corrections (id, production_run_id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_report_numbers_reversal_fk
    FOREIGN KEY (production_reversal_id)
    REFERENCES public.production_reversals (id)
    ON DELETE RESTRICT,
  CONSTRAINT production_report_numbers_correction_unique UNIQUE (production_correction_id),
  CONSTRAINT production_report_numbers_reversal_unique UNIQUE (production_reversal_id),
  CONSTRAINT production_report_numbers_seq_check CHECK (seq >= 1),
  CONSTRAINT production_report_numbers_kind_check
    CHECK ((sequence_name = 'production'
            AND pg_catalog.num_nonnulls(production_correction_id, production_reversal_id) = 0)
        OR (sequence_name = 'correction'
            AND pg_catalog.num_nonnulls(production_correction_id, production_reversal_id) = 1))
);

ALTER TABLE public.production_report_counters OWNER TO postgres;
ALTER TABLE public.production_report_numbers OWNER TO postgres;

-- One production number per run. The second index serves the breakdown.
CREATE UNIQUE INDEX idx_production_report_numbers_run
  ON public.production_report_numbers (production_run_id) WHERE sequence_name = 'production';
CREATE INDEX idx_production_report_numbers_run_changes
  ON public.production_report_numbers (production_run_id, seq) WHERE sequence_name = 'correction';

-- Same protection as production_run_materials (016).
CREATE TRIGGER trg_prevent_report_number_mutation
  BEFORE UPDATE OR DELETE ON public.production_report_numbers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_report_number_truncate
  BEFORE TRUNCATE ON public.production_report_numbers
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_production_line_mutation();

-- Internal tables: no policy and no privilege for any client role.
ALTER TABLE public.production_report_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_report_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_report_counters, public.production_report_numbers
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Giving out numbers
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.number_production_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_seq bigint;
BEGIN
  -- One statement creates or raises the counter and keeps its row locked until COMMIT.
  IF TG_TABLE_NAME = 'production_runs' THEN
    INSERT INTO public.production_report_counters AS c (business_id, last_production_seq)
    VALUES (NEW.business_id, 1)
    ON CONFLICT (business_id) DO UPDATE SET last_production_seq = c.last_production_seq + 1
    RETURNING c.last_production_seq INTO STRICT v_seq;

    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id)
    VALUES (NEW.business_id, 'production', v_seq, NEW.id);
    RETURN NULL;
  END IF;

  INSERT INTO public.production_report_counters AS c (business_id, last_correction_seq)
  VALUES (NEW.business_id, 1)
  ON CONFLICT (business_id) DO UPDATE SET last_correction_seq = c.last_correction_seq + 1
  RETURNING c.last_correction_seq INTO STRICT v_seq;

  IF TG_TABLE_NAME = 'production_corrections' THEN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id)
    VALUES (NEW.business_id, 'correction', v_seq, NEW.production_run_id, NEW.id);
  ELSIF TG_TABLE_NAME = 'production_reversals' THEN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_reversal_id)
    VALUES (NEW.business_id, 'correction', v_seq, NEW.production_run_id, NEW.id);
  ELSE
    RAISE EXCEPTION 'number_production_event() does not belong on table %.', TG_TABLE_NAME;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.number_production_event() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.number_production_event() FROM PUBLIC, anon, authenticated, service_role;

-- Not deferred: the number is taken while the calling function still has its own lock_timeout,
-- and a waiting request holds no number yet.
CREATE TRIGGER trg_number_production_run
  AFTER INSERT ON public.production_runs
  FOR EACH ROW EXECUTE FUNCTION public.number_production_event();
CREATE TRIGGER trg_number_production_correction
  AFTER INSERT ON public.production_corrections
  FOR EACH ROW EXECUTE FUNCTION public.number_production_event();
CREATE TRIGGER trg_number_production_reversal
  AFTER INSERT ON public.production_reversals
  FOR EACH ROW EXECUTE FUNCTION public.number_production_event();

-- -----------------------------------------------------------------------------
-- 3. Numbers for what exists already, in the order of the stock movements
-- -----------------------------------------------------------------------------
INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id)
SELECT r.business_id, 'production',
       pg_catalog.row_number() OVER (PARTITION BY r.business_id ORDER BY m.first_seq, r.id), r.id
FROM public.production_runs AS r
LEFT JOIN (
  SELECT i.reference_id, pg_catalog.min(i.movement_seq) AS first_seq
  FROM public.inventory_movements AS i WHERE i.reference_type = 'production_run'
  GROUP BY i.reference_id
) AS m ON m.reference_id = r.id;

INSERT INTO public.production_report_numbers (
  business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id)
SELECT e.business_id, 'correction',
       pg_catalog.row_number() OVER (PARTITION BY e.business_id ORDER BY m.first_seq, e.event_id),
       e.production_run_id, e.correction_id, e.reversal_id
FROM (
  SELECT c.business_id, c.production_run_id, c.id AS event_id, c.id AS correction_id, NULL::uuid AS reversal_id
  FROM public.production_corrections AS c
  UNION ALL
  SELECT v.business_id, v.production_run_id, v.id, NULL::uuid, v.id
  FROM public.production_reversals AS v
) AS e
LEFT JOIN (
  SELECT i.reference_id, pg_catalog.min(i.movement_seq) AS first_seq
  FROM public.inventory_movements AS i WHERE i.reference_type IN ('production_correction', 'production_reversal')
  GROUP BY i.reference_id
) AS m ON m.reference_id = e.event_id;

INSERT INTO public.production_report_counters (business_id, last_production_seq, last_correction_seq)
SELECT n.business_id,
       pg_catalog.count(*) FILTER (WHERE n.sequence_name = 'production'),
       pg_catalog.count(*) FILTER (WHERE n.sequence_name = 'correction')
FROM public.production_report_numbers AS n
GROUP BY n.business_id;

-- -----------------------------------------------------------------------------
-- 4. The cutoff of a report
-- -----------------------------------------------------------------------------
-- get_report_watermark (012) with two more sequences. All values come from one statement in a
-- STABLE function, so they belong to one moment.
CREATE FUNCTION public.get_report_watermark_v2(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_watermark jsonb;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'business_id', b.id,
    'sales_seq', COALESCE((SELECT pg_catalog.max(s.invoice_seq)
                           FROM public.sales AS s
                           WHERE s.business_id = b.id), 0),
    'staff_seq', COALESCE((SELECT c.last_ledger_seq
                           FROM public.business_staff_counters AS c
                           WHERE c.business_id = b.id), 0),
    'production_seq', COALESCE((SELECT p.last_production_seq
                                FROM public.production_report_counters AS p
                                WHERE p.business_id = b.id), 0),
    'correction_seq', COALESCE((SELECT p.last_correction_seq
                                FROM public.production_report_counters AS p
                                WHERE p.business_id = b.id), 0),
    'rules_version', 'profit-report-2-rules-1',
    'timezone', 'Asia/Kolkata',
    'captured_at', pg_catalog.statement_timestamp())
  INTO v_watermark
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = auth.uid()
    AND b.is_active AND b.archived_at IS NULL
    AND public.is_retailer();

  IF v_watermark IS NULL THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;
  RETURN v_watermark;
END;
$$;
ALTER FUNCTION public.get_report_watermark_v2(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_report_watermark_v2(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_report_watermark_v2(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Production cost of a period, at a cutoff
-- -----------------------------------------------------------------------------
-- The period is given as in the existing reports: first day, and the day after the last day.
CREATE FUNCTION public.get_production_cost_breakdown(
  p_business_id uuid,
  p_start_date date,
  p_end_date_exclusive date,
  p_production_seq bigint,
  p_correction_seq bigint
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_last_production bigint;
  v_last_correction bigint;
  v_materials numeric;
  v_wastage numeric;
  v_extra numeric;
BEGIN
  SELECT COALESCE(c.last_production_seq, 0), COALESCE(c.last_correction_seq, 0)
  INTO v_last_production, v_last_correction
  FROM public.businesses AS b
  LEFT JOIN public.production_report_counters AS c ON c.business_id = b.id
  WHERE b.id = p_business_id
    AND b.owner_user_id = auth.uid()
    AND b.is_active AND b.archived_at IS NULL
    AND public.is_retailer();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;

  IF p_start_date IS NULL OR p_end_date_exclusive IS NULL OR p_end_date_exclusive <= p_start_date THEN
    RAISE EXCEPTION 'The report period is not valid.' USING ERRCODE = '22023', HINT = 'invalid_period';
  END IF;
  -- A cutoff in the future would give a report that can still change.
  IF p_production_seq IS NULL OR p_production_seq < 0 OR p_production_seq > v_last_production
     OR p_correction_seq IS NULL OR p_correction_seq < 0 OR p_correction_seq > v_last_correction THEN
    RAISE EXCEPTION 'The report cutoff is not valid.' USING ERRCODE = '22023', HINT = 'invalid_cutoff';
  END IF;

  SELECT COALESCE(pg_catalog.sum(COALESCE(latest.materials_cost_after, r.materials_cost)), 0),
         COALESCE(pg_catalog.sum(r.wastage_cost), 0),
         COALESCE(pg_catalog.sum(r.extra_cost), 0)
  INTO v_materials, v_wastage, v_extra
  FROM public.production_runs AS r
  JOIN public.production_report_numbers AS n
    ON n.production_run_id = r.id AND n.sequence_name = 'production' AND n.seq <= p_production_seq
  LEFT JOIN LATERAL (
    SELECT c.materials_cost_after
    FROM public.production_report_numbers AS cn
    JOIN public.production_corrections AS c ON c.id = cn.production_correction_id
    WHERE cn.production_run_id = r.id AND cn.sequence_name = 'correction' AND cn.seq <= p_correction_seq
    ORDER BY c.correction_number DESC
    LIMIT 1
  ) AS latest ON true
  WHERE r.business_id = p_business_id
    AND r.created_at >= (p_start_date::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND r.created_at < (p_end_date_exclusive::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND NOT EXISTS (
      SELECT 1 FROM public.production_report_numbers AS vn
      WHERE vn.production_run_id = r.id AND vn.sequence_name = 'correction'
        AND vn.production_reversal_id IS NOT NULL AND vn.seq <= p_correction_seq);

  RETURN pg_catalog.jsonb_build_object(
    'business_id', p_business_id,
    'start_date', p_start_date,
    'end_date_exclusive', p_end_date_exclusive,
    'production_seq', p_production_seq,
    'correction_seq', p_correction_seq,
    'materials_cost', v_materials,
    'wastage_cost', v_wastage,
    'extra_cost', v_extra,
    'total_cost', v_materials + v_wastage + v_extra);
END;
$$;
ALTER FUNCTION public.get_production_cost_breakdown(uuid, date, date, bigint, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_production_cost_breakdown(uuid, date, date, bigint, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_production_cost_breakdown(uuid, date, date, bigint, bigint) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
DECLARE
  v_name text;
  v_role text;
BEGIN
  -- Every run, correction and reversal has its number, and the numbers have no gap.
  IF EXISTS (SELECT 1 FROM public.production_runs AS r WHERE NOT EXISTS (
       SELECT 1 FROM public.production_report_numbers AS n
       WHERE n.production_run_id = r.id AND n.sequence_name = 'production'))
     OR EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE NOT EXISTS (
       SELECT 1 FROM public.production_report_numbers AS n WHERE n.production_correction_id = c.id))
     OR EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE NOT EXISTS (
       SELECT 1 FROM public.production_report_numbers AS n
       WHERE n.production_reversal_id = v.id AND n.production_run_id = v.production_run_id)) THEN
    RAISE EXCEPTION '019: an existing production, correction or reversal was not numbered.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.production_report_numbers AS n
    LEFT JOIN public.production_report_counters AS c ON c.business_id = n.business_id
    GROUP BY n.business_id, n.sequence_name, c.last_production_seq, c.last_correction_seq
    HAVING pg_catalog.min(n.seq) <> 1 OR pg_catalog.max(n.seq) <> pg_catalog.count(*)
      OR pg_catalog.max(n.seq) IS DISTINCT FROM
         CASE n.sequence_name WHEN 'production' THEN c.last_production_seq ELSE c.last_correction_seq END) THEN
    RAISE EXCEPTION '019: the numbers and the counters do not agree.' USING ERRCODE = 'P0001';
  END IF;

  FOREACH v_name IN ARRAY ARRAY['production_report_counters', 'production_report_numbers'] LOOP
    IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c
            WHERE c.oid = pg_catalog.to_regclass('public.' || v_name)) THEN
      RAISE EXCEPTION '019: row level security is off for %.', v_name USING ERRCODE = 'P0001';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF pg_catalog.has_table_privilege(v_role, 'public.' || v_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION '019: % has access to %.', v_role, v_name USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
      WHERE t.tgfoid = 'public.number_production_event()'::regprocedure
        AND t.tgenabled = 'O' AND NOT t.tgdeferrable) <> 3 THEN
    RAISE EXCEPTION '019: the numbering triggers are not complete.' USING ERRCODE = 'P0001';
  END IF;
END
$post$;

COMMIT;
