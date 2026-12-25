-- =============================================================================
-- Migration: 018_stage3c_production_corrections.sql
-- Stage 3C, part 3: correcting the material that a production actually used.
--
-- STATUS: written and checked offline. Installation needs its own approval; the
-- handover documents record where it is installed.
--
-- Prerequisites:
--   - Migration 017 is installed. Stage 10 migrations 005-012 are not needed.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Adds:
--   production_corrections            append-only: run, number, reason, costs before and after
--   production_correction_materials   append-only: material, actual use before and after, cost
--   movement type and source production_correction, cost history source production_correction
--   correct_production(...)
--
-- Replaces (same signature, owner and grants):
--   reverse_production                also undoes the corrections of its run
--   guard_inventory_movement_insert, check_production_movements, check_production_cost_history
--
-- Rules:
--   * A correction gives the right actual use of one or more materials, with a reason.
--     The run, its lines and its movements never change. The correct use is the original
--     plus all later corrections.
--   * Only the difference moves stock, at the unit cost that the run recorded.
--   * The difference in cost goes into the average cost of the finished good. Its quantity,
--     the expected use, the wastage and the extra cost stay as recorded.
--   * Allowed under the same rule as a full reversal: not reversed, and no stock of the
--     finished good has gone out since. So a saved sale never gets another cost.
--   * A run can be corrected more than once, and still be reversed as a whole afterwards.
--
-- For Profit Report V2 (019): production_runs keeps the original costs. The cost of a corrected
-- run is materials_cost_after of its latest correction + wastage_cost + extra_cost.
--
-- Not included: Profit Report V2 (019).
-- Migrations 002-017 remain unchanged.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.production_run_wastage') IS NULL
     OR pg_catalog.to_regclass('public.production_reversals') IS NULL
     OR pg_catalog.to_regprocedure('public.record_production_v2(uuid,uuid,numeric,jsonb,jsonb,numeric,text)') IS NULL
     OR pg_catalog.to_regprocedure('public.reverse_production(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION '018: migration 017 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.production_corrections') IS NOT NULL
     OR pg_catalog.to_regclass('public.production_correction_materials') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('correct_production', 'production_correction_result', 'check_production_correction')
     ) THEN
    RAISE EXCEPTION '018: one or more production correction objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. Corrections and their lines
-- -----------------------------------------------------------------------------
CREATE TABLE public.production_corrections (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  production_run_id uuid NOT NULL,
  -- 1, 2, 3 ... for each run. The highest number is the current state.
  correction_number integer NOT NULL,
  reason text NOT NULL,
  -- Cost of all material used by the run, without its wastage and extra cost.
  materials_cost_before numeric(28,5) NOT NULL,
  materials_cost_after numeric(28,5) NOT NULL,
  -- Average cost of the finished good.
  unit_cost_before numeric(12,2) NOT NULL,
  unit_cost_after numeric(12,2) NOT NULL,
  cost_revision_before bigint NOT NULL,
  cost_revision_after bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT production_corrections_run_fk
    FOREIGN KEY (production_run_id, business_id)
    REFERENCES public.production_runs (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_corrections_id_run_unique UNIQUE (id, production_run_id, business_id),
  CONSTRAINT production_corrections_number_unique UNIQUE (production_run_id, correction_number),
  CONSTRAINT production_corrections_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT production_corrections_number_check CHECK (correction_number >= 1),
  CONSTRAINT production_corrections_reason_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 5 AND 300),
  CONSTRAINT production_corrections_cost_check
    CHECK (materials_cost_before >= 0 AND materials_cost_after >= 0
           AND unit_cost_before >= 0 AND unit_cost_after >= 0),
  CONSTRAINT production_corrections_revision_check
    CHECK (cost_revision_before >= 1
           AND cost_revision_after = cost_revision_before
             + CASE WHEN unit_cost_before <> unit_cost_after THEN 1 ELSE 0 END),
  CONSTRAINT production_corrections_fingerprint_check CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE TABLE public.production_correction_materials (
  production_correction_id uuid NOT NULL,
  production_run_id uuid NOT NULL,
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  -- Actual use, before and after this correction.
  quantity_before numeric(12,3) NOT NULL,
  quantity_after numeric(12,3) NOT NULL,
  stock_unit_label text NOT NULL,
  unit_cost numeric(12,2) NOT NULL,
  cost_change numeric(28,5) NOT NULL,

  PRIMARY KEY (production_correction_id, product_id),
  CONSTRAINT production_correction_materials_correction_fk
    FOREIGN KEY (production_correction_id, production_run_id, business_id)
    REFERENCES public.production_corrections (id, production_run_id, business_id)
    ON DELETE RESTRICT,
  -- Only a material of the same run can be corrected.
  CONSTRAINT production_correction_materials_material_fk
    FOREIGN KEY (production_run_id, product_id)
    REFERENCES public.production_run_materials (production_run_id, product_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_correction_materials_quantity_check
    CHECK (quantity_before > 0 AND quantity_after > 0 AND quantity_before <> quantity_after),
  CONSTRAINT production_correction_materials_cost_check
    CHECK (unit_cost >= 0 AND cost_change = (quantity_after - quantity_before) * unit_cost)
);

ALTER TABLE public.production_corrections OWNER TO postgres;
ALTER TABLE public.production_correction_materials OWNER TO postgres;

CREATE INDEX idx_production_correction_materials_product
  ON public.production_correction_materials (product_id);

-- Same protection as production_reversals and production_run_materials (016).
CREATE TRIGGER trg_prevent_correction_mutation
  BEFORE UPDATE OR DELETE ON public.production_corrections
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_correction_truncate
  BEFORE TRUNCATE ON public.production_corrections
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_correction_material_mutation
  BEFORE UPDATE OR DELETE ON public.production_correction_materials
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_correction_material_truncate
  BEFORE TRUNCATE ON public.production_correction_materials
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_production_line_mutation();

ALTER TABLE public.production_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_correction_materials ENABLE ROW LEVEL SECURITY;
CREATE POLICY production_corrections_select_own ON public.production_corrections
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY production_correction_materials_select_own ON public.production_correction_materials
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
REVOKE ALL ON TABLE public.production_corrections, public.production_correction_materials
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.production_corrections, public.production_correction_materials
  TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. inventory_movements: one more production type with its own source
-- -----------------------------------------------------------------------------
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT inventory_movements_type_check,
  ADD CONSTRAINT inventory_movements_type_check
    CHECK (movement_type IN ('initial_import', 'import_overwrite', 'restock', 'manual_adjustment', 'sale', 'return', 'shrinkage',
                             'production_output', 'production_consumption', 'production_wastage', 'production_correction',
                             'production_reversal')),
  DROP CONSTRAINT inventory_movements_reference_type_check,
  ADD CONSTRAINT inventory_movements_reference_type_check
    CHECK (reference_type IS NULL OR reference_type IN ('sale', 'inventory_import_batch', 'stock_receipt',
                                                       'production_run', 'production_correction', 'production_reversal')),
  DROP CONSTRAINT inventory_movements_production_reference_check,
  ADD CONSTRAINT inventory_movements_production_reference_check
    CHECK ((reference_type IS NOT DISTINCT FROM 'production_run')
             = (movement_type IN ('production_output', 'production_consumption', 'production_wastage'))
           AND (reference_type IS NOT DISTINCT FROM 'production_correction')
             = (movement_type = 'production_correction')
           AND (reference_type IS NOT DISTINCT FROM 'production_reversal')
             = (movement_type = 'production_reversal')
           AND (reverses_movement_id IS NOT NULL) = (movement_type = 'production_reversal'));

-- One movement per correction and material: no difference moves stock twice.
CREATE UNIQUE INDEX idx_inventory_movements_correction_unique
  ON public.inventory_movements (reference_id, product_id)
  WHERE reference_type = 'production_correction';

-- Body identical to 017 except the marked changes. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.guard_inventory_movement_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'inventory_movements can only be written by trusted stock functions.'
      USING ERRCODE = '42501';
  END IF;

  -- [016 change 1] Only a production reversal may reverse a movement.
  IF NEW.reverses_movement_id IS NOT NULL AND NEW.movement_type <> 'production_reversal' THEN
    RAISE EXCEPTION 'Only a production reversal can reverse a movement.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.reference_type IS NULL AND NEW.reference_id IS NOT NULL THEN
    NEW.reference_type := CASE
      WHEN NEW.movement_type = 'sale' THEN 'sale'
      WHEN NEW.movement_type IN ('initial_import', 'import_overwrite') THEN 'inventory_import_batch'
      ELSE NULL
    END;
  END IF;

  -- Historical untyped references are preserved by backfill; new writes must
  -- either have a recognised source type or be unreferenced adjustments.
  IF NEW.reference_id IS NOT NULL AND NEW.reference_type IS NULL THEN
    RAISE EXCEPTION 'New movement reference must identify its source type.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.movement_type = 'sale' THEN
    IF NEW.reference_type IS DISTINCT FROM 'sale' OR NEW.reference_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.sale_items AS si
         WHERE si.sale_id = NEW.reference_id AND si.business_id = NEW.business_id
           AND si.product_id = NEW.product_id AND si.quantity = -NEW.quantity_delta
           AND si.unit_cost = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Sale movement must match its immutable sale item.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.movement_type IN ('initial_import', 'import_overwrite') THEN
    IF NEW.reference_type IS DISTINCT FROM 'inventory_import_batch' OR NEW.reference_id IS NULL THEN
      RAISE EXCEPTION 'Import movement requires its batch reference.' USING ERRCODE = '23514';
    END IF;
  -- [016 change 2] Production movements must match their immutable source rows.
  ELSIF NEW.movement_type = 'production_output' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_run' OR NOT EXISTS (
         SELECT 1 FROM public.production_runs AS r
         WHERE r.id = NEW.reference_id AND r.business_id = NEW.business_id
           AND r.product_id = NEW.product_id AND r.quantity = NEW.quantity_delta
           AND r.output_unit_cost = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Production output must match its production run.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.movement_type = 'production_consumption' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_run' OR NOT EXISTS (
         SELECT 1 FROM public.production_run_materials AS l
         WHERE l.production_run_id = NEW.reference_id AND l.business_id = NEW.business_id
           AND l.product_id = NEW.product_id AND l.actual_quantity = -NEW.quantity_delta
           AND l.unit_cost = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Material consumption must match its production run.' USING ERRCODE = '23514';
    END IF;
  -- [017] Wastage must match the wastage line of its run.
  ELSIF NEW.movement_type = 'production_wastage' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_run' OR NOT EXISTS (
         SELECT 1 FROM public.production_run_wastage AS w
         WHERE w.production_run_id = NEW.reference_id AND w.business_id = NEW.business_id
           AND w.product_id = NEW.product_id AND w.quantity = -NEW.quantity_delta
           AND w.unit_cost = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Production wastage must match its production run.' USING ERRCODE = '23514';
    END IF;
  -- [018 change 1] A correction must match its line. More use takes stock out, less use brings it back.
  ELSIF NEW.movement_type = 'production_correction' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_correction' OR NOT EXISTS (
         SELECT 1 FROM public.production_correction_materials AS l
         WHERE l.production_correction_id = NEW.reference_id AND l.business_id = NEW.business_id
           AND l.product_id = NEW.product_id AND l.quantity_before - l.quantity_after = NEW.quantity_delta
           AND l.unit_cost = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Production correction must match its correction line.' USING ERRCODE = '23514';
    END IF;
  -- [018 change 2] A reversal also undoes the corrections of its run.
  ELSIF NEW.movement_type = 'production_reversal' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_reversal' OR NOT EXISTS (
         SELECT 1 FROM public.production_reversals AS v
         JOIN public.inventory_movements AS o
           ON (o.reference_type = 'production_run' AND o.reference_id = v.production_run_id)
             OR (o.reference_type = 'production_correction' AND o.reference_id IN (
                   SELECT c.id FROM public.production_corrections AS c
                   WHERE c.production_run_id = v.production_run_id))
         WHERE v.id = NEW.reference_id AND v.business_id = NEW.business_id
           AND o.id = NEW.reverses_movement_id AND o.business_id = NEW.business_id
           AND o.product_id = NEW.product_id AND o.quantity_delta = -NEW.quantity_delta
           AND o.unit_cost_snapshot = NEW.unit_cost_snapshot
       ) THEN
      RAISE EXCEPTION 'Production reversal must exactly undo a movement of its run.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reference_type = 'stock_receipt' OR NEW.stock_receipt_id IS NOT NULL THEN
    IF NEW.movement_type <> 'restock' OR NEW.reference_type IS DISTINCT FROM 'stock_receipt'
       OR NEW.stock_receipt_id IS NULL OR NEW.reference_id IS DISTINCT FROM NEW.stock_receipt_id THEN
      RAISE EXCEPTION 'Receipt movement must use its canonical reference.' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_receipts s WHERE s.id=NEW.stock_receipt_id
        AND s.unit_cost_snapshot IS DISTINCT FROM NEW.unit_cost_snapshot) THEN
      RAISE EXCEPTION 'Receipt movement cost does not match its snapshot.' USING ERRCODE='23514';
    END IF;
  -- [016 change 3, 018 change 3] The production sources are refused for every other type too.
  ELSIF NEW.reference_type IN ('sale', 'inventory_import_batch', 'production_run', 'production_reversal',
                               'production_correction') THEN
    RAISE EXCEPTION 'Movement source does not match the movement type.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- Body identical to 017 except the marked change. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.check_production_movements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expected bigint;
  v_found bigint;
BEGIN
  IF TG_TABLE_NAME = 'production_runs' THEN
    -- [017 change 1] The wastage cost of the run is the sum of its wastage lines.
    IF NEW.wastage_cost <> (SELECT COALESCE(pg_catalog.sum(w.line_cost), 0)
                            FROM public.production_run_wastage AS w WHERE w.production_run_id = NEW.id) THEN
      RAISE EXCEPTION 'Production wastage cost does not match its wastage lines.'
        USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    SELECT pg_catalog.count(*) + 1 INTO v_expected
    FROM public.production_run_materials AS l WHERE l.production_run_id = NEW.id;
    -- [017 change 2] One more movement for each wastage line.
    SELECT v_expected + pg_catalog.count(*) INTO v_expected
    FROM public.production_run_wastage AS w WHERE w.production_run_id = NEW.id;
    SELECT pg_catalog.count(*) INTO v_found
    FROM public.inventory_movements AS m
    WHERE m.reference_type = 'production_run' AND m.reference_id = NEW.id;
    -- At least one material and the finished good.
    IF v_expected < 2 THEN v_expected := 2; END IF;
  ELSE
    SELECT pg_catalog.count(*) INTO v_expected
    FROM public.inventory_movements AS m
    JOIN public.production_reversals AS v ON v.production_run_id = m.reference_id
    WHERE m.reference_type = 'production_run' AND v.id = NEW.id;
    -- [018] And one more for each movement of the corrections of that run.
    SELECT v_expected + pg_catalog.count(*) INTO v_expected
    FROM public.inventory_movements AS m
    JOIN public.production_corrections AS c ON c.id = m.reference_id
    WHERE m.reference_type = 'production_correction' AND c.production_run_id = NEW.production_run_id;
    SELECT pg_catalog.count(*) INTO v_found
    FROM public.inventory_movements AS m
    WHERE m.reference_type = 'production_reversal' AND m.reference_id = NEW.id;
  END IF;

  IF v_found <> v_expected THEN
    RAISE EXCEPTION 'Production record has % of its % stock movements.', v_found, v_expected
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;

-- A correction is complete only with its lines and movements, and it must continue
-- exactly where the run or the correction before it ended.
CREATE FUNCTION public.check_production_correction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lines bigint;
  v_found bigint;
  v_change numeric;
  v_previous_cost numeric;
BEGIN
  SELECT pg_catalog.count(*), COALESCE(pg_catalog.sum(l.cost_change), 0) INTO v_lines, v_change
  FROM public.production_correction_materials AS l WHERE l.production_correction_id = NEW.id;
  SELECT pg_catalog.count(*) INTO v_found
  FROM public.inventory_movements AS m
  WHERE m.reference_type = 'production_correction' AND m.reference_id = NEW.id;
  IF v_lines < 1 OR v_found <> v_lines THEN
    RAISE EXCEPTION 'Production correction has % lines and % stock movements.', v_lines, v_found
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;

  IF NEW.correction_number = 1 THEN
    SELECT r.materials_cost INTO v_previous_cost
    FROM public.production_runs AS r WHERE r.id = NEW.production_run_id;
  ELSE
    SELECT c.materials_cost_after INTO v_previous_cost
    FROM public.production_corrections AS c
    WHERE c.production_run_id = NEW.production_run_id AND c.correction_number = NEW.correction_number - 1;
  END IF;
  IF NEW.materials_cost_before IS DISTINCT FROM v_previous_cost
     OR NEW.materials_cost_after <> NEW.materials_cost_before + v_change THEN
    RAISE EXCEPTION 'Production correction cost does not match its lines and the state before it.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.production_correction_materials AS l
    JOIN public.production_run_materials AS o
      ON o.production_run_id = l.production_run_id AND o.product_id = l.product_id
    WHERE l.production_correction_id = NEW.id
      AND (l.unit_cost <> o.unit_cost
           OR l.quantity_before <> o.actual_quantity + (
             SELECT COALESCE(pg_catalog.sum(e.quantity_after - e.quantity_before), 0)
             FROM public.production_correction_materials AS e
             JOIN public.production_corrections AS c ON c.id = e.production_correction_id
             WHERE e.production_run_id = l.production_run_id AND e.product_id = l.product_id
               AND c.correction_number < NEW.correction_number))
  ) THEN
    RAISE EXCEPTION 'Production correction line does not continue from the recorded use.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.check_production_correction() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_production_correction()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER production_correction_complete
  AFTER INSERT ON public.production_corrections
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_production_correction();

-- -----------------------------------------------------------------------------
-- 3. Cost history: one more source
-- -----------------------------------------------------------------------------
ALTER TABLE public.product_cost_changes
  DROP CONSTRAINT product_cost_changes_source_check,
  ADD CONSTRAINT product_cost_changes_source_check
    CHECK (change_source IN ('update_product_unit_cost', 'inventory_import', 'stock_receipt',
                             'production_run', 'production_correction', 'production_reversal')),
  DROP CONSTRAINT product_cost_changes_rpc_key_check,
  ADD CONSTRAINT product_cost_changes_rpc_key_check CHECK (
    (change_source = 'update_product_unit_cost' AND idempotency_key IS NOT NULL AND source_reference_id IS NULL)
    OR (change_source IN ('inventory_import', 'stock_receipt', 'production_run', 'production_correction', 'production_reversal')
        AND idempotency_key IS NULL AND source_reference_id IS NOT NULL));

CREATE UNIQUE INDEX idx_cost_change_correction
  ON public.product_cost_changes (source_reference_id, product_id)
  WHERE change_source = 'production_correction';

-- Body identical to 016 except the marked branch. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.check_production_cost_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.change_source = 'production_run' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.production_runs AS r
      WHERE r.id = NEW.source_reference_id AND r.business_id = NEW.business_id AND r.product_id = NEW.product_id
        AND r.unit_cost_before = NEW.unit_cost_before AND r.unit_cost_after = NEW.unit_cost_after
        AND r.cost_revision_before = NEW.cost_revision_before AND r.cost_revision_after = NEW.cost_revision_after
    ) THEN
      RAISE EXCEPTION 'Production cost history must match its production run.'
        USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
  -- [018] The finished good must have exactly the change that its correction recorded.
  -- A material must have moved in that correction.
  ELSIF NEW.change_source = 'production_correction' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.production_corrections AS c
      JOIN public.production_runs AS r ON r.id = c.production_run_id
      WHERE c.id = NEW.source_reference_id AND c.business_id = NEW.business_id AND r.product_id = NEW.product_id
        AND c.unit_cost_before = NEW.unit_cost_before AND c.unit_cost_after = NEW.unit_cost_after
        AND c.cost_revision_before = NEW.cost_revision_before AND c.cost_revision_after = NEW.cost_revision_after
    ) AND NOT EXISTS (
      SELECT 1 FROM public.inventory_movements AS m
      WHERE m.reference_type = 'production_correction' AND m.reference_id = NEW.source_reference_id
        AND m.business_id = NEW.business_id AND m.product_id = NEW.product_id
    ) THEN
      RAISE EXCEPTION 'Correction cost history must match its production correction.'
        USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.inventory_movements AS m
    WHERE m.reference_type = 'production_reversal' AND m.reference_id = NEW.source_reference_id
      AND m.business_id = NEW.business_id AND m.product_id = NEW.product_id
  ) THEN
    RAISE EXCEPTION 'Reversal cost history must belong to a reversed product.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;

-- The trigger of 016 keeps its own two sources. This one adds the third.
CREATE CONSTRAINT TRIGGER production_correction_cost_matches
  AFTER INSERT ON public.product_cost_changes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.change_source = 'production_correction')
  EXECUTE FUNCTION public.check_production_cost_history();

-- -----------------------------------------------------------------------------
-- 4. correct_production (idempotent)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.production_correction_result(p_correction_id uuid, p_replayed boolean)
RETURNS jsonb
LANGUAGE sql
VOLATILE -- a STABLE function might not see the rows that its caller just wrote
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'production_correction_id', c.id,
    'production_run_id', c.production_run_id,
    'correction_number', c.correction_number,
    'reason', c.reason,
    'materials_cost_before', c.materials_cost_before,
    'materials_cost_after', c.materials_cost_after,
    'total_cost_before', c.materials_cost_before + r.wastage_cost + r.extra_cost,
    'total_cost_after', c.materials_cost_after + r.wastage_cost + r.extra_cost,
    'output_unit_cost_after',
      pg_catalog.round((c.materials_cost_after + r.wastage_cost + r.extra_cost) / r.quantity, 2),
    'unit_cost_before', c.unit_cost_before,
    'unit_cost_after', c.unit_cost_after,
    'materials', (
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'product_id', l.product_id,
        'quantity_before', l.quantity_before,
        'quantity_after', l.quantity_after,
        'unit_cost', l.unit_cost,
        'cost_change', l.cost_change,
        'stock_before', m.stock_before,
        'stock_after', m.stock_after) ORDER BY m.movement_seq)
      FROM public.production_correction_materials AS l
      JOIN public.inventory_movements AS m
        ON m.reference_type = 'production_correction' AND m.reference_id = l.production_correction_id
          AND m.product_id = l.product_id
      WHERE l.production_correction_id = c.id),
    'replayed', p_replayed)
  FROM public.production_corrections AS c
  JOIN public.production_runs AS r ON r.id = c.production_run_id
  WHERE c.id = p_correction_id;
$$;
ALTER FUNCTION public.production_correction_result(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.production_correction_result(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- p_actual_materials: [{"product_id": uuid, "quantity": number}], the right actual use in
-- stock units, without wastage. Materials that are left out stay as they are.
CREATE FUNCTION public.correct_production(
  p_idempotency_key uuid,
  p_production_run_id uuid,
  p_actual_materials jsonb,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_run public.production_runs%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_existing public.production_corrections%ROWTYPE;
  v_last public.production_corrections%ROWTYPE;
  v_correction_id uuid := pg_catalog.gen_random_uuid();
  v_output record;
  v_rec record;
  v_id uuid;
  v_actual numeric;
  v_actuals jsonb := '{}'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_short text := NULL;
  v_number integer;
  v_cost_before numeric;
  v_cost_change numeric := 0;
  v_other_cost numeric;
  v_expected_cost numeric;
  v_new_stock numeric;
  v_new_cost numeric;
  v_after_cost numeric;
  v_after_revision bigint;
  v_reason text;
  v_fingerprint text;
  v_constraint text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.' USING ERRCODE = '22023';
  END IF;
  IF p_production_run_id IS NULL THEN
    RAISE EXCEPTION 'p_production_run_id is required.' USING ERRCODE = '22023';
  END IF;
  v_reason := pg_catalog.btrim(COALESCE(p_reason, ''));
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'A reason of 5 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  IF p_actual_materials IS NULL OR pg_catalog.jsonb_typeof(p_actual_materials) <> 'array' THEN
    RAISE EXCEPTION 'p_actual_materials must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_array_length(p_actual_materials) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Between 1 and 50 actual quantities are required.' USING ERRCODE = '22023';
  END IF;
  FOR v_rec IN SELECT t.elem FROM pg_catalog.jsonb_array_elements(p_actual_materials) AS t(elem) LOOP
    BEGIN
      v_id := (v_rec.elem->>'product_id')::uuid;
      v_actual := (v_rec.elem->>'quantity')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Actual use: invalid product or quantity.' USING ERRCODE = '22023';
    END;
    IF v_id IS NULL OR v_actual IS NULL OR NOT (v_actual > 0 AND v_actual <= 999999999.999)
       OR v_actual <> pg_catalog.round(v_actual, 3) THEN
      RAISE EXCEPTION 'Actual use must be a positive quantity with at most 3 decimal places.' USING ERRCODE = '22023';
    END IF;
    IF v_actuals ? v_id::text THEN
      RAISE EXCEPTION 'Actual use: each material can appear only once.' USING ERRCODE = '22023';
    END IF;
    v_actuals := v_actuals || pg_catalog.jsonb_build_object(v_id::text, v_actual::numeric(12,3));
  END LOOP;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'request', 'correct_production',
      'production_run_id', p_production_run_id,
      'actual_materials', v_actuals,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  SELECT b.id INTO v_business_id
  FROM public.production_runs AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_production_run_id AND b.owner_user_id = v_uid AND b.is_active = true
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Production not found or access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT r.* INTO v_run FROM public.production_runs AS r WHERE r.id = p_production_run_id;

  -- The same products in the same order as reverse_production, so two corrections, or a
  -- correction and a reversal, of one run take turns here.
  PERFORM 1 FROM public.products AS p
  WHERE p.business_id = v_business_id
    AND (p.id = v_run.product_id
         OR p.id IN (SELECT l.product_id FROM public.production_run_materials AS l WHERE l.production_run_id = v_run.id))
  ORDER BY p.id FOR UPDATE;

  SELECT c.* INTO v_existing FROM public.production_corrections AS c
  WHERE c.business_id = v_business_id AND c.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different correction.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RETURN public.production_correction_result(v_existing.id, true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.production_run_id = v_run.id) THEN
    RAISE EXCEPTION 'This production was already reversed.' USING ERRCODE = '22023', HINT = 'already_reversed';
  END IF;

  -- Same rule as in reverse_production.
  IF EXISTS (
    SELECT 1
    FROM public.inventory_movements AS o
    JOIN public.inventory_movements AS later
      ON later.product_id = o.product_id AND later.movement_seq > o.movement_seq
    WHERE o.reference_type = 'production_run' AND o.reference_id = v_run.id AND o.product_id = v_run.product_id
      AND later.quantity_delta < 0 AND later.reverses_movement_id IS NULL
  ) THEN
    RAISE EXCEPTION 'This production cannot be corrected, because stock of the finished good has gone out since.'
      USING ERRCODE = '22023', HINT = 'finished_goods_used';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_actuals) AS k(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.production_run_materials AS l
                               WHERE l.production_run_id = v_run.id AND l.product_id::text = k.id)) THEN
    RAISE EXCEPTION 'Actual use names a material that was not used in this production.' USING ERRCODE = '22023';
  END IF;
  SELECT p.* INTO v_product FROM public.products AS p
  WHERE p.id = v_run.product_id AND p.business_id = v_business_id;
  IF NOT v_product.is_active THEN
    RAISE EXCEPTION 'Product % is archived. Reactivate it first.', v_product.product_name USING ERRCODE = '22023';
  END IF;

  -- The state that this correction starts from.
  SELECT c.* INTO v_last FROM public.production_corrections AS c
  WHERE c.production_run_id = v_run.id ORDER BY c.correction_number DESC LIMIT 1;
  IF FOUND THEN
    v_number := v_last.correction_number + 1;
    v_cost_before := v_last.materials_cost_after;
  ELSE
    v_number := 1;
    v_cost_before := v_run.materials_cost;
  END IF;

  -- Validate everything before the first write.
  FOR v_rec IN
    SELECT l.line_number, l.unit_cost AS run_unit_cost, l.stock_unit_label,
           l.actual_quantity + (
             SELECT COALESCE(pg_catalog.sum(e.quantity_after - e.quantity_before), 0)
             FROM public.production_correction_materials AS e
             WHERE e.production_run_id = l.production_run_id AND e.product_id = l.product_id) AS quantity_before,
           (v_actuals->>(l.product_id::text))::numeric AS quantity_after,
           p.id, p.product_name, p.is_active, p.current_stock, p.unit_cost, p.cost_revision
    FROM public.production_run_materials AS l
    JOIN public.products AS p ON p.id = l.product_id AND p.business_id = l.business_id
    WHERE l.production_run_id = v_run.id AND v_actuals ? l.product_id::text
    ORDER BY l.line_number
  LOOP
    CONTINUE WHEN v_rec.quantity_after = v_rec.quantity_before;
    IF NOT v_rec.is_active THEN
      RAISE EXCEPTION 'Product % is archived. Reactivate it first.', v_rec.product_name USING ERRCODE = '22023';
    END IF;
    v_new_stock := v_rec.current_stock + v_rec.quantity_before - v_rec.quantity_after;
    IF v_new_stock < 0 THEN
      v_short := COALESCE(v_short || '; ', '') || v_rec.product_name || ': needs '
        || (v_rec.quantity_after - v_rec.quantity_before)::text || ' ' || v_rec.stock_unit_label
        || ' more, has ' || v_rec.current_stock::text;
      CONTINUE;
    END IF;
    IF v_new_stock > 999999999.999 THEN
      RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.' USING ERRCODE = '22023';
    END IF;
    -- The difference moves at the cost that the run recorded, as if the right quantity
    -- had been entered then.
    IF v_new_stock = 0 THEN
      v_new_cost := v_rec.unit_cost;
    ELSE
      v_new_cost := pg_catalog.round(
        (v_rec.current_stock * v_rec.unit_cost
          + (v_rec.quantity_before - v_rec.quantity_after) * v_rec.run_unit_cost) / v_new_stock, 2);
    END IF;
    -- Normally possible only when the cost has changed since the production.
    IF NOT (v_new_cost >= 0 AND v_new_cost <= 999999999.99) THEN
      RAISE EXCEPTION 'The cost of % was changed after this production, so the correction cannot be worked out. Correct the cost first.',
        v_rec.product_name USING ERRCODE = '22023', HINT = 'cost_changed';
    END IF;
    v_cost_change := v_cost_change + (v_rec.quantity_after - v_rec.quantity_before) * v_rec.run_unit_cost;
    v_lines := v_lines || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', v_rec.id, 'line_number', v_rec.line_number,
      'quantity_before', v_rec.quantity_before, 'quantity_after', v_rec.quantity_after,
      'stock_unit_label', v_rec.stock_unit_label, 'run_unit_cost', v_rec.run_unit_cost,
      'stock_before', v_rec.current_stock, 'stock_after', v_new_stock,
      'unit_cost_before', v_rec.unit_cost, 'unit_cost_after', v_new_cost,
      'cost_revision', v_rec.cost_revision));
  END LOOP;
  IF v_short IS NOT NULL THEN
    RAISE EXCEPTION 'Not enough material. %', v_short USING ERRCODE = '22023', HINT = 'insufficient_materials';
  END IF;
  IF pg_catalog.jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'These quantities are already recorded. There is nothing to correct.'
      USING ERRCODE = '22023', HINT = 'nothing_to_correct';
  END IF;

  -- The finished good: same quantity, new average. All units of the run are still in stock.
  v_other_cost := v_run.wastage_cost + v_run.extra_cost;
  SELECT m.stock_before, m.stock_after INTO v_output
  FROM public.inventory_movements AS m
  WHERE m.reference_type = 'production_run' AND m.reference_id = v_run.id AND m.product_id = v_run.product_id;
  -- The average if nothing but this run and its corrections has changed the product.
  v_expected_cost := pg_catalog.round(
    (v_output.stock_before * v_run.unit_cost_before + v_cost_before + v_other_cost) / v_output.stock_after, 2);
  IF v_product.unit_cost = v_expected_cost AND v_product.current_stock = v_output.stock_after THEN
    -- So give exactly the average that the right quantities would have given.
    v_after_cost := pg_catalog.round(
      (v_output.stock_before * v_run.unit_cost_before + v_cost_before + v_cost_change + v_other_cost)
        / v_output.stock_after, 2);
  ELSE
    -- Otherwise put only the difference into the present average.
    v_after_cost := pg_catalog.round(
      (v_product.current_stock * v_product.unit_cost + v_cost_change) / v_product.current_stock, 2);
  END IF;
  IF NOT (v_after_cost >= 0 AND v_after_cost <= 999999999.99) THEN
    RAISE EXCEPTION 'The cost of % was changed after this production, so the correction cannot be worked out. Correct the cost first.',
      v_product.product_name USING ERRCODE = '22023', HINT = 'cost_changed';
  END IF;
  IF pg_catalog.round((v_cost_before + v_cost_change + v_other_cost) / v_run.quantity, 2) > 999999999.99 THEN
    RAISE EXCEPTION 'Production cost exceeds supported maximum.' USING ERRCODE = '22003';
  END IF;
  v_after_revision := v_product.cost_revision + CASE WHEN v_after_cost <> v_product.unit_cost THEN 1 ELSE 0 END;

  SET CONSTRAINTS public.production_correction_complete, public.production_correction_cost_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;

  BEGIN
    INSERT INTO public.production_corrections (
      id, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after,
      unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after,
      idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_correction_id, v_business_id, v_run.id, v_number, v_reason, v_cost_before, v_cost_before + v_cost_change,
      v_product.unit_cost, v_after_cost, v_product.cost_revision, v_after_revision,
      p_idempotency_key, v_fingerprint, v_uid
    );
  EXCEPTION WHEN unique_violation THEN
    -- Same key used at the same moment for another production.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'production_corrections_idempotency_unique' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different correction.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  INSERT INTO public.production_correction_materials (
    production_correction_id, production_run_id, business_id, product_id,
    quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change
  )
  SELECT v_correction_id, v_run.id, v_business_id, l.product_id, l.quantity_before, l.quantity_after,
         l.stock_unit_label, l.run_unit_cost, (l.quantity_after - l.quantity_before) * l.run_unit_cost
  FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
    product_id uuid, quantity_before numeric, quantity_after numeric, stock_unit_label text, run_unit_cost numeric);

  FOR v_rec IN
    SELECT l.*
    FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
      product_id uuid, line_number integer, run_unit_cost numeric, stock_before numeric, stock_after numeric,
      unit_cost_before numeric, unit_cost_after numeric, cost_revision bigint)
    ORDER BY l.line_number
  LOOP
    UPDATE public.products
    SET
      current_stock = v_rec.stock_after,
      unit_cost = v_rec.unit_cost_after,
      baseline_stock_at = CASE WHEN v_rec.stock_before = 0 THEN pg_catalog.now() ELSE baseline_stock_at END,
      imported_unsold_days = CASE WHEN v_rec.stock_before = 0 THEN NULL ELSE imported_unsold_days END,
      imported_aging_recorded_at = CASE WHEN v_rec.stock_before = 0 THEN NULL ELSE imported_aging_recorded_at END
    WHERE id = v_rec.product_id;
    IF v_rec.unit_cost_after <> v_rec.unit_cost_before THEN
      PERFORM public.write_product_cost_change(
        v_business_id, v_rec.product_id, v_rec.unit_cost_before, v_rec.unit_cost_after,
        v_rec.cost_revision, v_rec.cost_revision + 1, 'production_correction', v_correction_id, v_reason, NULL, NULL, v_uid);
    END IF;
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
      unit_cost_snapshot, reference_type, reference_id, note, created_by
    ) VALUES (
      v_business_id, v_rec.product_id, 'production_correction', v_rec.stock_after - v_rec.stock_before,
      v_rec.stock_before, v_rec.stock_after, v_rec.run_unit_cost, 'production_correction', v_correction_id,
      'Production corrected: ' || v_reason, v_uid
    );
  END LOOP;

  IF v_after_cost <> v_product.unit_cost THEN
    UPDATE public.products SET unit_cost = v_after_cost WHERE id = v_product.id;
    PERFORM public.write_product_cost_change(
      v_business_id, v_product.id, v_product.unit_cost, v_after_cost,
      v_product.cost_revision, v_after_revision, 'production_correction', v_correction_id, v_reason, NULL, NULL, v_uid);
  END IF;

  SET CONSTRAINTS public.production_correction_complete, public.production_correction_cost_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;

  RETURN public.production_correction_result(v_correction_id, false);
END;
$$;
ALTER FUNCTION public.correct_production(uuid, uuid, jsonb, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.correct_production(uuid, uuid, jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.correct_production(uuid, uuid, jsonb, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. reverse_production: a full reversal also undoes the corrections
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
-- Body identical to 017 except the changes marked [018]. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.reverse_production(
  p_idempotency_key uuid,
  p_production_run_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_run public.production_runs%ROWTYPE;
  v_existing public.production_reversals%ROWTYPE;
  v_run_total numeric;
  v_run_cost_after numeric;
  v_reversal_id uuid := pg_catalog.gen_random_uuid();
  v_rec record;
  v_move record;
  v_stock numeric;
  v_new_stock numeric;
  v_new_cost numeric;
  v_reason text;
  v_fingerprint text;
  v_constraint text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.' USING ERRCODE = '22023';
  END IF;
  IF p_production_run_id IS NULL THEN
    RAISE EXCEPTION 'p_production_run_id is required.' USING ERRCODE = '22023';
  END IF;
  v_reason := pg_catalog.btrim(COALESCE(p_reason, ''));
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'A reason of 5 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'request', 'reverse_production',
      'production_run_id', p_production_run_id,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  SELECT b.id INTO v_business_id
  FROM public.production_runs AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_production_run_id AND b.owner_user_id = v_uid AND b.is_active = true
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Production not found or access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT r.* INTO v_run FROM public.production_runs AS r WHERE r.id = p_production_run_id;

  PERFORM 1 FROM public.products AS p
  WHERE p.business_id = v_business_id
    AND (p.id = v_run.product_id
         OR p.id IN (SELECT l.product_id FROM public.production_run_materials AS l WHERE l.production_run_id = v_run.id))
  ORDER BY p.id FOR UPDATE;

  SELECT v.* INTO v_existing FROM public.production_reversals AS v
  WHERE v.business_id = v_business_id AND v.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different reversal.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RETURN public.production_reversal_result(v_existing.id, true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.production_run_id = v_run.id) THEN
    RAISE EXCEPTION 'This production was already reversed.' USING ERRCODE = '22023', HINT = 'already_reversed';
  END IF;

  -- Any later stock that went out may have been from this run. The reversal of
  -- another run only takes back that run's own goods, so it does not count.
  IF EXISTS (
    SELECT 1
    FROM public.inventory_movements AS o
    JOIN public.inventory_movements AS later
      ON later.product_id = o.product_id AND later.movement_seq > o.movement_seq
    WHERE o.reference_type = 'production_run' AND o.reference_id = v_run.id AND o.product_id = v_run.product_id
      AND later.quantity_delta < 0 AND later.reverses_movement_id IS NULL
  ) THEN
    RAISE EXCEPTION 'This production cannot be reversed, because stock of the finished good has gone out since.'
      USING ERRCODE = '22023', HINT = 'finished_goods_used';
  END IF;

  SET CONSTRAINTS public.production_reversal_complete, public.production_cost_history_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;

  BEGIN
    INSERT INTO public.production_reversals (
      id, business_id, production_run_id, reason, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_reversal_id, v_business_id, v_run.id, v_reason, p_idempotency_key, v_fingerprint, v_uid
    );
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'production_reversals_idempotency_unique' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different reversal.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  -- [018 change 1] After corrections: the corrected cost of the batch, and the average that
  -- the product has if nothing but this run and its corrections has changed it.
  SELECT c.materials_cost_after + v_run.wastage_cost + v_run.extra_cost INTO v_run_total
  FROM public.production_corrections AS c
  WHERE c.production_run_id = v_run.id
  ORDER BY c.correction_number DESC LIMIT 1;
  IF FOUND THEN
    SELECT pg_catalog.round((m.stock_before * v_run.unit_cost_before + v_run_total) / m.stock_after, 2)
    INTO v_run_cost_after
    FROM public.inventory_movements AS m
    WHERE m.reference_type = 'production_run' AND m.reference_id = v_run.id AND m.product_id = v_run.product_id;
  ELSE
    v_run_total := v_run.total_cost;
    v_run_cost_after := v_run.unit_cost_after;
  END IF;

  -- Finished good out first, then the materials back in.
  -- [017 change 1] One pass per product instead of per movement: a wasted material has
  -- two movements, but gets one new stock and at most one cost change.
  FOR v_rec IN
    SELECT pg_catalog.sum(m.quantity_delta) AS quantity_delta,
           pg_catalog.sum(m.quantity_delta * m.unit_cost_snapshot) AS value_delta,
           pg_catalog.max(m.stock_after) AS run_stock_after, -- used for the finished good only: one movement
           p.id AS product_id, p.product_name, p.current_stock, p.unit_cost, p.cost_revision, p.is_active
    FROM public.inventory_movements AS m
    JOIN public.products AS p ON p.id = m.product_id AND p.business_id = m.business_id
    -- [018 change 2] The movements of the run and of its corrections.
    WHERE (m.reference_type = 'production_run' AND m.reference_id = v_run.id)
       OR (m.reference_type = 'production_correction' AND m.reference_id IN (
             SELECT c.id FROM public.production_corrections AS c WHERE c.production_run_id = v_run.id))
    GROUP BY p.id
    ORDER BY (p.id = v_run.product_id) DESC, pg_catalog.min(m.movement_seq)
  LOOP
    IF NOT v_rec.is_active THEN
      RAISE EXCEPTION 'Product % is archived. Reactivate it first.', v_rec.product_name USING ERRCODE = '22023';
    END IF;
    v_new_stock := v_rec.current_stock - v_rec.quantity_delta;
    IF NOT (v_new_stock >= 0 AND v_new_stock <= 999999999.999) THEN
      RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.' USING ERRCODE = '22023';
    END IF;

    IF v_rec.product_id = v_run.product_id THEN
      IF v_rec.unit_cost = v_run_cost_after AND v_rec.current_stock = v_rec.run_stock_after THEN
        -- Same stock and cost as just after the run or its latest correction: restore the earlier cost exactly.
        v_new_cost := v_run.unit_cost_before;
      ELSIF v_new_stock = 0 THEN
        v_new_cost := v_rec.unit_cost;
      ELSE
        -- Take the exact batch cost out of the average again.
        v_new_cost := pg_catalog.round(
          (v_rec.current_stock * v_rec.unit_cost - v_run_total) / v_new_stock, 2);
      END IF;
    ELSE
      -- Materials return at the cost they went out with.
      v_new_cost := pg_catalog.round(
        (v_rec.current_stock * v_rec.unit_cost - v_rec.value_delta) / v_new_stock, 2);
    END IF;
    -- Normally possible only when a cost was changed by hand after the production.
    IF NOT (v_new_cost >= 0 AND v_new_cost <= 999999999.99) THEN
      RAISE EXCEPTION 'The cost of % was changed after this production, so its earlier cost cannot be worked out. Correct the cost first.',
        v_rec.product_name USING ERRCODE = '22023', HINT = 'cost_changed';
    END IF;

    UPDATE public.products
    SET
      current_stock = v_new_stock,
      unit_cost = v_new_cost,
      baseline_stock_at = CASE WHEN v_rec.current_stock = 0 THEN pg_catalog.now() ELSE baseline_stock_at END,
      imported_unsold_days = CASE WHEN v_rec.current_stock = 0 THEN NULL ELSE imported_unsold_days END,
      imported_aging_recorded_at = CASE WHEN v_rec.current_stock = 0 THEN NULL ELSE imported_aging_recorded_at END
    WHERE id = v_rec.product_id;
    IF v_new_cost <> v_rec.unit_cost THEN
      PERFORM public.write_product_cost_change(
        v_business_id, v_rec.product_id, v_rec.unit_cost, v_new_cost,
        v_rec.cost_revision, v_rec.cost_revision + 1, 'production_reversal', v_reversal_id, v_reason, NULL, NULL, v_uid);
    END IF;
    -- [017 change 2] Undo each movement of this product, in order.
    v_stock := v_rec.current_stock;
    FOR v_move IN
      SELECT m.id, m.quantity_delta, m.unit_cost_snapshot
      FROM public.inventory_movements AS m
      WHERE m.product_id = v_rec.product_id
        AND ((m.reference_type = 'production_run' AND m.reference_id = v_run.id)
         OR (m.reference_type = 'production_correction' AND m.reference_id IN (
               SELECT c.id FROM public.production_corrections AS c WHERE c.production_run_id = v_run.id)))
      ORDER BY m.movement_seq
    LOOP
      INSERT INTO public.inventory_movements (
        business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
        unit_cost_snapshot, reference_type, reference_id, reverses_movement_id, note, created_by
      ) VALUES (
        v_business_id, v_rec.product_id, 'production_reversal', -v_move.quantity_delta, v_stock,
        v_stock - v_move.quantity_delta, v_move.unit_cost_snapshot, 'production_reversal', v_reversal_id,
        v_move.id, 'Production reversed: ' || v_reason, v_uid
      );
      v_stock := v_stock - v_move.quantity_delta;
    END LOOP;
  END LOOP;

  SET CONSTRAINTS public.production_reversal_complete, public.production_cost_history_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;

  RETURN public.production_reversal_result(v_reversal_id, false);
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['production_corrections', 'production_correction_materials'] LOOP
    IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c
            WHERE c.oid = pg_catalog.to_regclass('public.' || v_name)) THEN
      RAISE EXCEPTION '018: row level security is off for %.', v_name USING ERRCODE = 'P0001';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF pg_catalog.has_table_privilege(v_role, 'public.' || v_name, 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION '018: % can write %.', v_role, v_name USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
      WHERE t.tgname IN ('production_correction_complete', 'production_correction_cost_matches')
        AND t.tgdeferrable AND t.tginitdeferred) <> 2 THEN
    RAISE EXCEPTION '018: the correction checks do not run at COMMIT.' USING ERRCODE = 'P0001';
  END IF;
END
$post$;

COMMIT;
