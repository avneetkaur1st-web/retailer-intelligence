-- =============================================================================
-- Migration: 017_stage3c_production_wastage.sql
-- Stage 3C, part 2: raw materials wasted during production.
--
-- STATUS: written and checked offline. Installation needs its own approval; the
-- handover documents record where it is installed.
--
-- Prerequisites:
--   - Migration 016 is installed. Stage 10 migrations 005-012 are not needed.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Adds:
--   production_run_wastage          append-only: run, material, quantity, reason, cost
--   production_runs.wastage_cost    sum of those lines, 0 for every earlier run
--   movement type production_wastage
--   record_production_v2(...)       record_production plus p_wastage
--
-- Replaces (same signature, owner and grants):
--   record_production               now calls record_production_v2 without wastage
--   reverse_production              also returns the wasted materials
--   production_run_result, check_production_movements, guard_inventory_movement_insert
--
-- Rules:
--   * Wastage is recorded together with its production, in one transaction. It comes
--     on top of the actual use: stock goes down by actual use + wastage.
--   * Expected use, actual use and wastage stay three separate quantities.
--   * total_cost = materials_cost + wastage_cost + extra_cost.
--   * Losses outside production stay ordinary `shrinkage` adjustments.
--
-- For Profit Report V2 (019): total_cost already contains wastage_cost. It becomes the
-- cost of the finished good, and so the cost of sales once that good is sold. A report
-- may show wastage_cost as a breakdown, but must NOT deduct it again.
--
-- Not included: partial corrections (018), Profit Report V2 (019).
-- Migrations 002-016 remain unchanged.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.production_runs') IS NULL
     OR pg_catalog.to_regclass('public.production_run_materials') IS NULL
     OR pg_catalog.to_regclass('public.idx_inventory_movements_production_unique') IS NULL
     OR pg_catalog.to_regprocedure('public.record_production(uuid,uuid,numeric,jsonb,numeric,text)') IS NULL
     OR pg_catalog.to_regprocedure('public.reverse_production(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION '017: migration 016 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.production_run_wastage') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute AS a
       WHERE a.attrelid = 'public.production_runs'::regclass AND a.attname = 'wastage_cost' AND NOT a.attisdropped
     )
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_production_v2'
     ) THEN
    RAISE EXCEPTION '017: one or more production wastage objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. Wastage lines, and their total on the run
-- -----------------------------------------------------------------------------
-- Every earlier run keeps its values and gets wastage_cost 0.
ALTER TABLE public.production_runs
  ADD COLUMN wastage_cost numeric(28,5) NOT NULL DEFAULT 0,
  DROP CONSTRAINT production_runs_cost_check,
  ADD CONSTRAINT production_runs_cost_check
    CHECK (materials_cost >= 0 AND wastage_cost >= 0 AND extra_cost >= 0
           AND total_cost = materials_cost + wastage_cost + extra_cost
           AND output_unit_cost = pg_catalog.round(total_cost / quantity, 2)
           AND unit_cost_before >= 0 AND unit_cost_after >= 0);

CREATE TABLE public.production_run_wastage (
  production_run_id uuid NOT NULL,
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity numeric(12,3) NOT NULL,
  stock_unit_label text NOT NULL,
  unit_cost numeric(12,2) NOT NULL,
  line_cost numeric(28,5) NOT NULL,
  reason text NOT NULL,

  PRIMARY KEY (production_run_id, product_id),
  CONSTRAINT production_run_wastage_run_fk
    FOREIGN KEY (production_run_id, business_id)
    REFERENCES public.production_runs (id, business_id)
    ON DELETE RESTRICT,
  -- Only a material of the same run can be wasted in it.
  CONSTRAINT production_run_wastage_material_fk
    FOREIGN KEY (production_run_id, product_id)
    REFERENCES public.production_run_materials (production_run_id, product_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_run_wastage_quantity_check CHECK (quantity > 0),
  CONSTRAINT production_run_wastage_cost_check
    CHECK (unit_cost >= 0 AND line_cost = quantity * unit_cost),
  CONSTRAINT production_run_wastage_reason_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 5 AND 300)
);
ALTER TABLE public.production_run_wastage OWNER TO postgres;

CREATE INDEX idx_production_run_wastage_product
  ON public.production_run_wastage (product_id);

-- Same protection as production_run_materials (016).
CREATE TRIGGER trg_prevent_run_wastage_mutation
  BEFORE UPDATE OR DELETE ON public.production_run_wastage
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_run_wastage_truncate
  BEFORE TRUNCATE ON public.production_run_wastage
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_production_line_mutation();

ALTER TABLE public.production_run_wastage ENABLE ROW LEVEL SECURITY;
CREATE POLICY production_run_wastage_select_own ON public.production_run_wastage
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
REVOKE ALL ON TABLE public.production_run_wastage FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.production_run_wastage TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. inventory_movements: one more production type
-- -----------------------------------------------------------------------------
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT inventory_movements_type_check,
  ADD CONSTRAINT inventory_movements_type_check
    CHECK (movement_type IN ('initial_import', 'import_overwrite', 'restock', 'manual_adjustment', 'sale', 'return', 'shrinkage',
                             'production_output', 'production_consumption', 'production_wastage', 'production_reversal')),
  DROP CONSTRAINT inventory_movements_production_reference_check,
  ADD CONSTRAINT inventory_movements_production_reference_check
    CHECK ((reference_type IS NOT DISTINCT FROM 'production_run')
             = (movement_type IN ('production_output', 'production_consumption', 'production_wastage'))
           AND (reference_type IS NOT DISTINCT FROM 'production_reversal')
             = (movement_type = 'production_reversal')
           AND (reverses_movement_id IS NOT NULL) = (movement_type = 'production_reversal'));

-- One movement per run, product and type: nothing is consumed or wasted twice. For
-- reversals, idx_inventory_movements_reverses_unique (013) already allows each
-- movement to be reversed only once.
DROP INDEX public.idx_inventory_movements_production_unique;
CREATE UNIQUE INDEX idx_inventory_movements_production_unique
  ON public.inventory_movements (reference_id, product_id, movement_type)
  WHERE reference_type = 'production_run';

-- Body identical to 016 except the branch marked [017]. Owner and grants are kept.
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
  ELSIF NEW.movement_type = 'production_reversal' THEN
    IF NEW.reference_type IS DISTINCT FROM 'production_reversal' OR NOT EXISTS (
         SELECT 1 FROM public.production_reversals AS v
         JOIN public.inventory_movements AS o
           ON o.reference_type = 'production_run' AND o.reference_id = v.production_run_id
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
  -- [016 change 3] The production sources are refused for every other type too.
  ELSIF NEW.reference_type IN ('sale', 'inventory_import_batch', 'production_run', 'production_reversal') THEN
    RAISE EXCEPTION 'Movement source does not match the movement type.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- Body identical to 016 except the marked changes. Owner and grants are kept.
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

-- -----------------------------------------------------------------------------
-- 3. record_production_v2: record_production (016) plus wastage (idempotent)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
-- Same as 016, with the wastage added. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.production_run_result(p_run_id uuid, p_replayed boolean)
RETURNS jsonb
LANGUAGE sql
VOLATILE -- a STABLE function might not see the rows that its caller just wrote
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'production_run_id', r.id,
    'product_id', r.product_id,
    'recipe_id', r.recipe_id,
    'recipe_version', r.recipe_version,
    'quantity', r.quantity,
    'materials_cost', r.materials_cost,
    'wastage_cost', r.wastage_cost, -- [017]
    'extra_cost', r.extra_cost,
    'total_cost', r.total_cost,
    'output_unit_cost', r.output_unit_cost,
    'unit_cost_before', r.unit_cost_before,
    'unit_cost_after', r.unit_cost_after,
    'stock_before', m.stock_before,
    'stock_after', m.stock_after,
    'materials', (
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'product_id', l.product_id,
        'expected_quantity', l.expected_quantity,
        'actual_quantity', l.actual_quantity,
        'unit_cost', l.unit_cost,
        'line_cost', l.line_cost) ORDER BY l.line_number)
      FROM public.production_run_materials AS l WHERE l.production_run_id = r.id),
    'wastage', ( -- [017]
      SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'product_id', w.product_id,
        'quantity', w.quantity,
        'unit_cost', w.unit_cost,
        'line_cost', w.line_cost,
        'reason', w.reason) ORDER BY l.line_number), '[]'::jsonb)
      FROM public.production_run_wastage AS w
      JOIN public.production_run_materials AS l
        ON l.production_run_id = w.production_run_id AND l.product_id = w.product_id
      WHERE w.production_run_id = r.id),
    'replayed', p_replayed)
  FROM public.production_runs AS r
  JOIN public.inventory_movements AS m
    ON m.reference_type = 'production_run' AND m.reference_id = r.id AND m.product_id = r.product_id
  WHERE r.id = p_run_id;
$$;

-- p_actual_materials: as in 016. It does not include wastage.
-- p_wastage: [{"product_id": uuid, "quantity": number, "reason": text}] in stock units,
-- at most one entry for each material of the recipe.
CREATE FUNCTION public.record_production_v2(
  p_idempotency_key uuid,
  p_recipe_id uuid,
  p_quantity numeric,
  p_actual_materials jsonb DEFAULT NULL,
  p_wastage jsonb DEFAULT NULL,
  p_extra_cost numeric DEFAULT 0,
  p_note text DEFAULT NULL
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
  v_recipe public.product_recipes%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_existing public.production_runs%ROWTYPE;
  v_run_id uuid := pg_catalog.gen_random_uuid();
  v_rec record;
  v_id uuid;
  v_actual numeric;
  v_expected numeric;
  v_actuals jsonb := '{}'::jsonb;
  v_wasted numeric;
  v_reason text;
  v_wastage jsonb := '{}'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_short text := NULL;
  -- Same types as the stored columns, so that the CHECKs repeat the same arithmetic.
  v_quantity numeric(12,3);
  v_materials_cost numeric(28,5) := 0;
  v_wastage_cost numeric(28,5) := 0;
  v_total_cost numeric(28,5);
  v_output_cost numeric;
  v_new_stock numeric;
  v_after_cost numeric;
  v_after_revision bigint;
  v_clean_note text;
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
  IF p_recipe_id IS NULL THEN
    RAISE EXCEPTION 'p_recipe_id is required.' USING ERRCODE = '22023';
  END IF;
  IF p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 999999999.999)
     OR p_quantity <> pg_catalog.round(p_quantity, 3) THEN
    RAISE EXCEPTION 'Produced quantity must be positive with at most 3 decimal places.' USING ERRCODE = '22023';
  END IF;
  v_quantity := p_quantity;
  IF p_extra_cost IS NULL OR NOT (p_extra_cost >= 0 AND p_extra_cost <= 999999999.99)
     OR p_extra_cost <> pg_catalog.round(p_extra_cost, 2) THEN
    RAISE EXCEPTION 'Extra cost must be zero or more with at most 2 decimal places.' USING ERRCODE = '22023';
  END IF;
  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Production note must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  IF p_actual_materials IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_actual_materials) <> 'array' THEN
      RAISE EXCEPTION 'p_actual_materials must be a JSON array.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_array_length(p_actual_materials) > 50 THEN
      RAISE EXCEPTION 'At most 50 actual quantities can be given.' USING ERRCODE = '22023';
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
  END IF;

  IF p_wastage IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_wastage) <> 'array' THEN
      RAISE EXCEPTION 'p_wastage must be a JSON array.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_array_length(p_wastage) > 50 THEN
      RAISE EXCEPTION 'At most 50 wasted materials can be given.' USING ERRCODE = '22023';
    END IF;
    FOR v_rec IN SELECT t.elem FROM pg_catalog.jsonb_array_elements(p_wastage) AS t(elem) LOOP
      BEGIN
        v_id := (v_rec.elem->>'product_id')::uuid;
        v_wasted := (v_rec.elem->>'quantity')::numeric;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'Wastage: invalid product or quantity.' USING ERRCODE = '22023';
      END;
      IF v_id IS NULL OR v_wasted IS NULL OR NOT (v_wasted > 0 AND v_wasted <= 999999999.999)
         OR v_wasted <> pg_catalog.round(v_wasted, 3) THEN
        RAISE EXCEPTION 'Wastage must be a positive quantity with at most 3 decimal places.' USING ERRCODE = '22023';
      END IF;
      v_reason := pg_catalog.btrim(COALESCE(v_rec.elem->>'reason', ''));
      IF pg_catalog.char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
        RAISE EXCEPTION 'Wastage needs a reason of 5 to 300 characters.' USING ERRCODE = '22023';
      END IF;
      IF v_wastage ? v_id::text THEN
        RAISE EXCEPTION 'Wastage: each material can appear only once.' USING ERRCODE = '22023';
      END IF;
      v_wastage := v_wastage || pg_catalog.jsonb_build_object(v_id::text,
        pg_catalog.jsonb_build_object('quantity', v_wasted::numeric(12,3), 'reason', v_reason));
    END LOOP;
  END IF;

  -- Without wastage this is the fingerprint of 016, so a retry of an older request,
  -- or of one sent through record_production, is still recognised.
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    (pg_catalog.jsonb_build_object(
      'request', 'record_production',
      'recipe_id', p_recipe_id,
      'quantity', p_quantity::numeric(12,3),
      'actual_materials', v_actuals,
      'extra_cost', p_extra_cost::numeric(12,2),
      'note', v_clean_note
    ) || CASE WHEN v_wastage = '{}'::jsonb THEN '{}'::jsonb
              ELSE pg_catalog.jsonb_build_object('wastage', v_wastage) END)::text, 'UTF8')), 'hex');

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  SELECT b.id INTO v_business_id
  FROM public.product_recipes AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_recipe_id AND b.owner_user_id = v_uid AND b.is_active = true
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recipe not found or access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT r.* INTO v_recipe FROM public.product_recipes AS r WHERE r.id = p_recipe_id;

  -- The finished good and all materials, in one fixed order. Two runs that share a
  -- product wait for each other here, so stock is never consumed twice.
  PERFORM 1 FROM public.products AS p
  WHERE p.business_id = v_business_id
    AND (p.id = v_recipe.product_id
         OR p.id IN (SELECT rm.product_id FROM public.product_recipe_materials AS rm WHERE rm.recipe_id = p_recipe_id))
  ORDER BY p.id FOR UPDATE;

  SELECT r.* INTO v_existing FROM public.production_runs AS r
  WHERE r.business_id = v_business_id AND r.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different production.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RETURN public.production_run_result(v_existing.id, true);
  END IF;

  IF EXISTS (SELECT 1 FROM public.product_recipes AS r
             WHERE r.product_id = v_recipe.product_id AND r.version > v_recipe.version) THEN
    RAISE EXCEPTION 'This recipe has a newer version. Use the current recipe.'
      USING ERRCODE = '22023', HINT = 'recipe_outdated';
  END IF;

  SELECT p.* INTO v_product FROM public.products AS p
  WHERE p.id = v_recipe.product_id AND p.business_id = v_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.' USING ERRCODE = '42501';
  END IF;
  IF NOT v_product.is_active THEN
    RAISE EXCEPTION 'Cannot produce an archived product. Reactivate the product first.' USING ERRCODE = '22023';
  END IF;
  -- An unused product may still change its unit or classification (015).
  IF v_product.product_classification <> 'finished_good' OR v_product.unit_label <> v_recipe.stock_unit_label THEN
    RAISE EXCEPTION 'The finished good has changed since this recipe was saved. Save the recipe again.'
      USING ERRCODE = '22023', HINT = 'recipe_outdated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_actuals) AS k(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.product_recipe_materials AS rm
                               WHERE rm.recipe_id = p_recipe_id AND rm.product_id::text = k.id)) THEN
    RAISE EXCEPTION 'Actual use names a material that is not in the recipe.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_wastage) AS k(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.product_recipe_materials AS rm
                               WHERE rm.recipe_id = p_recipe_id AND rm.product_id::text = k.id)) THEN
    RAISE EXCEPTION 'Wastage names a material that is not in the recipe.' USING ERRCODE = '22023';
  END IF;

  -- Validate everything before the first write.
  FOR v_rec IN
    SELECT rm.line_number, rm.stock_quantity, rm.stock_unit_label, p.id, p.product_name, p.unit_label,
           p.product_classification, p.is_active, p.current_stock, p.unit_cost
    FROM public.product_recipe_materials AS rm
    JOIN public.products AS p ON p.id = rm.product_id AND p.business_id = rm.business_id
    WHERE rm.recipe_id = p_recipe_id
    ORDER BY rm.line_number
  LOOP
    IF NOT v_rec.is_active THEN
      RAISE EXCEPTION 'Material % is archived. Reactivate it first.', v_rec.product_name USING ERRCODE = '22023';
    END IF;
    IF v_rec.product_classification <> 'raw_material' OR v_rec.unit_label <> v_rec.stock_unit_label THEN
      RAISE EXCEPTION 'Material % has changed since this recipe was saved. Save the recipe again.', v_rec.product_name
        USING ERRCODE = '22023', HINT = 'recipe_outdated';
    END IF;
    v_expected := pg_catalog.round(v_rec.stock_quantity * p_quantity / v_recipe.output_quantity, 3);
    IF NOT (v_expected > 0 AND v_expected <= 999999999.999) THEN
      RAISE EXCEPTION 'The produced quantity is too small or too large for material %.', v_rec.product_name
        USING ERRCODE = '22023';
    END IF;
    v_actual := COALESCE((v_actuals->>(v_rec.id::text))::numeric, v_expected);
    -- Wastage comes on top of the actual use. Both must be in stock.
    v_wasted := COALESCE((v_wastage->(v_rec.id::text)->>'quantity')::numeric, 0);
    IF v_actual + v_wasted > v_rec.current_stock THEN
      v_short := COALESCE(v_short || '; ', '') || v_rec.product_name || ': needs ' || (v_actual + v_wasted)::text
        || ' ' || v_rec.unit_label || ', has ' || v_rec.current_stock::text;
    END IF;
    v_materials_cost := v_materials_cost + v_actual * v_rec.unit_cost;
    v_wastage_cost := v_wastage_cost + v_wasted * v_rec.unit_cost;
    v_lines := v_lines || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', v_rec.id, 'line_number', v_rec.line_number,
      'expected_quantity', v_expected, 'actual_quantity', v_actual,
      'wasted_quantity', v_wasted, 'waste_reason', v_wastage->(v_rec.id::text)->>'reason',
      'stock_unit_label', v_rec.unit_label, 'unit_cost', v_rec.unit_cost,
      'stock_before', v_rec.current_stock));
  END LOOP;
  IF v_short IS NOT NULL THEN
    RAISE EXCEPTION 'Not enough material. %', v_short USING ERRCODE = '22023', HINT = 'insufficient_materials';
  END IF;

  v_new_stock := v_product.current_stock + p_quantity;
  IF NOT (v_new_stock <= 999999999.999) THEN
    RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.' USING ERRCODE = '22023';
  END IF;
  -- Same weighted average as a stock receipt, from the exact batch cost.
  v_total_cost := v_materials_cost + v_wastage_cost + p_extra_cost;
  v_output_cost := pg_catalog.round(v_total_cost / v_quantity, 2);
  v_after_cost := pg_catalog.round((v_product.current_stock * v_product.unit_cost + v_total_cost) / v_new_stock, 2);
  IF v_output_cost > 999999999.99 OR v_after_cost > 999999999.99 THEN
    RAISE EXCEPTION 'Production cost exceeds supported maximum.' USING ERRCODE = '22003';
  END IF;
  v_after_revision := v_product.cost_revision + CASE WHEN v_after_cost <> v_product.unit_cost THEN 1 ELSE 0 END;

  SET CONSTRAINTS public.production_run_complete, public.production_cost_history_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;

  BEGIN
    INSERT INTO public.production_runs (
      id, business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label,
      materials_cost, wastage_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after,
      cost_revision_before, cost_revision_after, note, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_run_id, v_business_id, v_product.id, v_recipe.id, v_recipe.version, v_recipe.output_quantity, p_quantity,
      v_product.unit_label, v_materials_cost, v_wastage_cost, p_extra_cost, v_total_cost, v_output_cost,
      v_product.unit_cost, v_after_cost, v_product.cost_revision, v_after_revision, v_clean_note, p_idempotency_key, v_fingerprint, v_uid
    );
  EXCEPTION WHEN unique_violation THEN
    -- Same key used at the same moment for another product.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'production_runs_idempotency_unique' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different production.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  INSERT INTO public.production_run_materials (
    production_run_id, business_id, product_id, line_number,
    expected_quantity, actual_quantity, stock_unit_label, unit_cost, line_cost
  )
  SELECT v_run_id, v_business_id, l.product_id, l.line_number,
         l.expected_quantity, l.actual_quantity, l.stock_unit_label, l.unit_cost, l.actual_quantity * l.unit_cost
  FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
    product_id uuid, line_number integer, expected_quantity numeric, actual_quantity numeric,
    stock_unit_label text, unit_cost numeric);

  INSERT INTO public.production_run_wastage (
    production_run_id, business_id, product_id, quantity, stock_unit_label, unit_cost, line_cost, reason
  )
  SELECT v_run_id, v_business_id, l.product_id, l.wasted_quantity, l.stock_unit_label,
         l.unit_cost, l.wasted_quantity * l.unit_cost, l.waste_reason
  FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
    product_id uuid, wasted_quantity numeric, stock_unit_label text, unit_cost numeric, waste_reason text)
  WHERE l.wasted_quantity > 0;

  -- Materials out. Taking stock at its average cost leaves that average unchanged.
  -- Use and wastage are two separate movements.
  FOR v_rec IN
    SELECT l.product_id, l.actual_quantity, l.wasted_quantity, l.waste_reason, l.unit_cost, l.stock_before
    FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
      product_id uuid, line_number integer, actual_quantity numeric, wasted_quantity numeric,
      waste_reason text, unit_cost numeric, stock_before numeric)
    ORDER BY l.line_number
  LOOP
    UPDATE public.products SET current_stock = v_rec.stock_before - v_rec.actual_quantity - v_rec.wasted_quantity
    WHERE id = v_rec.product_id;
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
      unit_cost_snapshot, reference_type, reference_id, note, created_by
    ) VALUES (
      v_business_id, v_rec.product_id, 'production_consumption', -v_rec.actual_quantity, v_rec.stock_before,
      v_rec.stock_before - v_rec.actual_quantity, v_rec.unit_cost, 'production_run', v_run_id,
      'Used in production', v_uid
    );
    IF v_rec.wasted_quantity > 0 THEN
      INSERT INTO public.inventory_movements (
        business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
        unit_cost_snapshot, reference_type, reference_id, note, created_by
      ) VALUES (
        v_business_id, v_rec.product_id, 'production_wastage', -v_rec.wasted_quantity,
        v_rec.stock_before - v_rec.actual_quantity,
        v_rec.stock_before - v_rec.actual_quantity - v_rec.wasted_quantity, v_rec.unit_cost,
        'production_run', v_run_id, 'Wasted in production: ' || v_rec.waste_reason, v_uid
      );
    END IF;
  END LOOP;

  -- Finished goods in. Same aging rules as a stock receipt.
  UPDATE public.products
  SET
    current_stock = v_new_stock,
    unit_cost = v_after_cost,
    baseline_stock_at = CASE WHEN v_product.current_stock = 0 THEN pg_catalog.now() ELSE baseline_stock_at END,
    imported_unsold_days = CASE WHEN v_product.current_stock = 0 THEN NULL ELSE imported_unsold_days END,
    imported_aging_recorded_at = CASE WHEN v_product.current_stock = 0 THEN NULL ELSE imported_aging_recorded_at END
  WHERE id = v_product.id;
  IF v_after_cost <> v_product.unit_cost THEN
    PERFORM public.write_product_cost_change(
      v_business_id, v_product.id, v_product.unit_cost, v_after_cost,
      v_product.cost_revision, v_after_revision, 'production_run', v_run_id, v_clean_note, NULL, NULL, v_uid);
  END IF;
  INSERT INTO public.inventory_movements (
    business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
    unit_cost_snapshot, reference_type, reference_id, note, created_by
  ) VALUES (
    v_business_id, v_product.id, 'production_output', p_quantity, v_product.current_stock, v_new_stock,
    v_output_cost, 'production_run', v_run_id,
    CASE WHEN v_clean_note IS NULL THEN 'Production' ELSE 'Production: ' || v_clean_note END, v_uid
  );

  SET CONSTRAINTS public.production_run_complete, public.production_cost_history_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;

  RETURN public.production_run_result(v_run_id, false);
END;
$$;

ALTER FUNCTION public.record_production_v2(uuid, uuid, numeric, jsonb, jsonb, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_production_v2(uuid, uuid, numeric, jsonb, jsonb, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_production_v2(uuid, uuid, numeric, jsonb, jsonb, numeric, text) TO authenticated;

-- The function of 016 stays available with the same behaviour. Owner and grants are kept.
CREATE OR REPLACE FUNCTION public.record_production(
  p_idempotency_key uuid,
  p_recipe_id uuid,
  p_quantity numeric,
  p_actual_materials jsonb DEFAULT NULL,
  p_extra_cost numeric DEFAULT 0,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
BEGIN
  RETURN public.record_production_v2(
    p_idempotency_key, p_recipe_id, p_quantity, p_actual_materials, NULL, p_extra_cost, p_note);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. reverse_production: a full reversal also returns the wasted materials
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
-- Body identical to 016 except the marked changes. Owner and grants are kept.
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
    WHERE m.reference_type = 'production_run' AND m.reference_id = v_run.id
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
      IF v_rec.unit_cost = v_run.unit_cost_after AND v_rec.current_stock = v_rec.run_stock_after THEN
        -- Same stock and cost as just after the run: restore the earlier cost exactly.
        v_new_cost := v_run.unit_cost_before;
      ELSIF v_new_stock = 0 THEN
        v_new_cost := v_rec.unit_cost;
      ELSE
        -- Take the exact batch cost out of the average again.
        v_new_cost := pg_catalog.round(
          (v_rec.current_stock * v_rec.unit_cost - v_run.total_cost) / v_new_stock, 2);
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
      WHERE m.reference_type = 'production_run' AND m.reference_id = v_run.id AND m.product_id = v_rec.product_id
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
-- 5. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
DECLARE
  v_role text;
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c
          WHERE c.oid = 'public.production_run_wastage'::regclass) THEN
    RAISE EXCEPTION '017: row level security is off for production_run_wastage.' USING ERRCODE = 'P0001';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'public.production_run_wastage', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
      RAISE EXCEPTION '017: % can write production_run_wastage.', v_role USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.wastage_cost <> 0) THEN
    RAISE EXCEPTION '017: an earlier production run has a wastage cost.' USING ERRCODE = 'P0001';
  END IF;
END
$post$;

COMMIT;
