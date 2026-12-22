-- =============================================================================
-- Migration: 016_stage3c_recipes_production.sql
-- Stage 3C, part 1: recipes, production and full production reversal.
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites:
--   - Migrations 002-004 and 013-015 are installed. Stage 10 migrations 005-012
--     are not needed.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Adds:
--   product_recipes, product_recipe_materials       append-only recipe versions
--   production_runs, production_run_materials       append-only production history
--   production_reversals                            append-only, one per run
--   save_product_recipe(...)                        new version of a recipe
--   record_production(...)                          idempotent, one transaction
--   reverse_production(...)                         idempotent, full reversal only
--
-- Rules (approved 22 December 2026):
--   * One level: raw materials make one finished good.
--   * inventory_movements stays the only stock record.
--   * Production is one step: materials go out and finished goods come in together.
--   * Batch cost = materials at their current cost + one optional extra cost. The
--     finished good's cost uses the weighted average of stock receipts (015).
--   * A run can be reversed only while all of its finished goods are in stock.
--     Stock is not tracked by batch, so this means: no stock of the finished good
--     has gone out since the run.
--
-- Not included: wastage (017), partial corrections (018), Profit Report V2 (019).
-- Trading businesses are unaffected: only raw_material and finished_good products
-- can be used, and 015 allows those only in a manufacturing business.
-- Migrations 002-015 remain unchanged.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.stock_receipts') IS NULL
     OR pg_catalog.to_regclass('public.inventory_units') IS NULL
     OR pg_catalog.to_regprocedure('public.check_receipt_cost_history()') IS NULL
     OR pg_catalog.to_regprocedure('public.guard_inventory_movement_insert()') IS NULL THEN
    RAISE EXCEPTION '016: migration 015 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.product_recipes') IS NOT NULL
     OR pg_catalog.to_regclass('public.product_recipe_materials') IS NOT NULL
     OR pg_catalog.to_regclass('public.production_runs') IS NOT NULL
     OR pg_catalog.to_regclass('public.production_run_materials') IS NOT NULL
     OR pg_catalog.to_regclass('public.production_reversals') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('save_product_recipe', 'record_production', 'reverse_production',
                           'production_run_result', 'production_reversal_result',
                           'check_production_movements', 'check_production_cost_history',
                           'prevent_production_line_mutation')
     ) THEN
    RAISE EXCEPTION '016: one or more Stage 3C production objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. Recipes: every change is a new version, so old versions never change
-- -----------------------------------------------------------------------------
-- No table below has a direct FK to businesses, for the same reason as
-- product_cost_changes (014): it would lock the business row after a product row.
CREATE TABLE public.product_recipes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  version integer NOT NULL,
  -- The materials below make this quantity of the finished good.
  output_quantity numeric(12,3) NOT NULL,
  stock_unit_label text NOT NULL,
  content_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT product_recipes_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT product_recipes_version_unique UNIQUE (product_id, version),
  CONSTRAINT product_recipes_id_business_product_unique UNIQUE (id, business_id, product_id),
  CONSTRAINT product_recipes_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT product_recipes_version_check CHECK (version >= 1),
  CONSTRAINT product_recipes_output_check
    CHECK (output_quantity > 0 AND output_quantity <= 999999999.999),
  CONSTRAINT product_recipes_fingerprint_check CHECK (content_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE TABLE public.product_recipe_materials (
  recipe_id uuid NOT NULL,
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  line_number integer NOT NULL,
  -- As entered by the user, and the same amount in the material's stock unit.
  entered_quantity numeric(12,3) NOT NULL,
  entered_unit_label text NOT NULL,
  stock_quantity numeric(18,6) NOT NULL,
  stock_unit_label text NOT NULL,

  PRIMARY KEY (recipe_id, product_id),
  CONSTRAINT product_recipe_materials_line_unique UNIQUE (recipe_id, line_number),
  CONSTRAINT product_recipe_materials_recipe_fk
    FOREIGN KEY (recipe_id, business_id)
    REFERENCES public.product_recipes (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT product_recipe_materials_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT product_recipe_materials_line_check CHECK (line_number BETWEEN 1 AND 50),
  CONSTRAINT product_recipe_materials_quantity_check
    CHECK (entered_quantity > 0 AND entered_quantity <= 999999999.999
           AND stock_quantity > 0 AND stock_quantity <= 999999999.999),
  CONSTRAINT product_recipe_materials_same_unit_check
    CHECK (entered_unit_label <> stock_unit_label OR entered_quantity = stock_quantity)
);

-- -----------------------------------------------------------------------------
-- 2. Production runs with their own copy of quantities and costs
-- -----------------------------------------------------------------------------
CREATE TABLE public.production_runs (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  recipe_id uuid NOT NULL,
  recipe_version integer NOT NULL,
  recipe_output_quantity numeric(12,3) NOT NULL,
  quantity numeric(12,3) NOT NULL,
  stock_unit_label text NOT NULL,
  -- Exact amounts: quantities have 3 decimals and unit costs have 2.
  materials_cost numeric(28,5) NOT NULL,
  extra_cost numeric(12,2) NOT NULL,
  total_cost numeric(28,5) NOT NULL,
  -- Cost per finished unit of this run, then the product's average before and after.
  output_unit_cost numeric(12,2) NOT NULL,
  unit_cost_before numeric(12,2) NOT NULL,
  unit_cost_after numeric(12,2) NOT NULL,
  cost_revision_before bigint NOT NULL,
  cost_revision_after bigint NOT NULL,
  note text,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT production_runs_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_runs_recipe_fk
    FOREIGN KEY (recipe_id, business_id, product_id)
    REFERENCES public.product_recipes (id, business_id, product_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_runs_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT production_runs_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT production_runs_quantity_check
    CHECK (quantity > 0 AND quantity <= 999999999.999 AND recipe_output_quantity > 0),
  CONSTRAINT production_runs_cost_check
    CHECK (materials_cost >= 0 AND extra_cost >= 0
           AND total_cost = materials_cost + extra_cost
           AND output_unit_cost = pg_catalog.round(total_cost / quantity, 2)
           AND unit_cost_before >= 0 AND unit_cost_after >= 0),
  CONSTRAINT production_runs_revision_check
    CHECK (cost_revision_before >= 1
           AND cost_revision_after = cost_revision_before
             + CASE WHEN unit_cost_before <> unit_cost_after THEN 1 ELSE 0 END),
  CONSTRAINT production_runs_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  CONSTRAINT production_runs_fingerprint_check CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE TABLE public.production_run_materials (
  production_run_id uuid NOT NULL,
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  line_number integer NOT NULL,
  -- What the recipe asks for, and what was really used.
  expected_quantity numeric(12,3) NOT NULL,
  actual_quantity numeric(12,3) NOT NULL,
  stock_unit_label text NOT NULL,
  unit_cost numeric(12,2) NOT NULL,
  line_cost numeric(28,5) NOT NULL,

  PRIMARY KEY (production_run_id, product_id),
  CONSTRAINT production_run_materials_line_unique UNIQUE (production_run_id, line_number),
  CONSTRAINT production_run_materials_run_fk
    FOREIGN KEY (production_run_id, business_id)
    REFERENCES public.production_runs (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_run_materials_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_run_materials_quantity_check
    CHECK (expected_quantity > 0 AND actual_quantity > 0),
  CONSTRAINT production_run_materials_cost_check
    CHECK (unit_cost >= 0 AND line_cost = actual_quantity * unit_cost)
);

-- A run can be reversed once, and only as a whole.
CREATE TABLE public.production_reversals (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  production_run_id uuid NOT NULL,
  reason text NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT production_reversals_run_fk
    FOREIGN KEY (production_run_id, business_id)
    REFERENCES public.production_runs (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT production_reversals_run_unique UNIQUE (production_run_id),
  CONSTRAINT production_reversals_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT production_reversals_reason_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 5 AND 300),
  CONSTRAINT production_reversals_fingerprint_check CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

ALTER TABLE public.product_recipes OWNER TO postgres;
ALTER TABLE public.product_recipe_materials OWNER TO postgres;
ALTER TABLE public.production_runs OWNER TO postgres;
ALTER TABLE public.production_run_materials OWNER TO postgres;
ALTER TABLE public.production_reversals OWNER TO postgres;

CREATE INDEX idx_product_recipe_materials_product
  ON public.product_recipe_materials (product_id);
CREATE INDEX idx_production_runs_business_created
  ON public.production_runs (business_id, created_at DESC);
CREATE INDEX idx_production_runs_product_created
  ON public.production_runs (product_id, created_at DESC);
CREATE INDEX idx_production_run_materials_product
  ON public.production_run_materials (product_id);

-- -----------------------------------------------------------------------------
-- 3. Append-only protection, RLS and read-only grants
-- -----------------------------------------------------------------------------
-- The two *_materials tables have no created_by; prevent_movement_mutation() reads
-- that column on UPDATE, so they use their own trigger function.
CREATE FUNCTION public.prevent_production_line_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '% is strictly append-only; updates, deletes and truncation are forbidden.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;
ALTER FUNCTION public.prevent_production_line_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_production_line_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_prevent_product_recipe_mutation
  BEFORE UPDATE OR DELETE ON public.product_recipes
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_product_recipe_truncate
  BEFORE TRUNCATE ON public.product_recipes
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_recipe_material_mutation
  BEFORE UPDATE OR DELETE ON public.product_recipe_materials
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_recipe_material_truncate
  BEFORE TRUNCATE ON public.product_recipe_materials
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_production_run_mutation
  BEFORE UPDATE OR DELETE ON public.production_runs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_production_run_truncate
  BEFORE TRUNCATE ON public.production_runs
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_run_material_mutation
  BEFORE UPDATE OR DELETE ON public.production_run_materials
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_run_material_truncate
  BEFORE TRUNCATE ON public.production_run_materials
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_production_line_mutation();
CREATE TRIGGER trg_prevent_production_reversal_mutation
  BEFORE UPDATE OR DELETE ON public.production_reversals
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_production_reversal_truncate
  BEFORE TRUNCATE ON public.production_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();

ALTER TABLE public.product_recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_recipe_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_run_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_reversals ENABLE ROW LEVEL SECURITY;

CREATE POLICY product_recipes_select_own ON public.product_recipes
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY product_recipe_materials_select_own ON public.product_recipe_materials
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY production_runs_select_own ON public.production_runs
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY production_run_materials_select_own ON public.production_run_materials
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY production_reversals_select_own ON public.production_reversals
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));

REVOKE ALL ON TABLE public.product_recipes, public.product_recipe_materials, public.production_runs,
  public.production_run_materials, public.production_reversals
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.product_recipes, public.product_recipe_materials, public.production_runs,
  public.production_run_materials, public.production_reversals
  TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. inventory_movements: production types and the first real use of reversals
-- -----------------------------------------------------------------------------
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT inventory_movements_type_check,
  ADD CONSTRAINT inventory_movements_type_check
    CHECK (movement_type IN ('initial_import', 'import_overwrite', 'restock', 'manual_adjustment', 'sale', 'return', 'shrinkage',
                             'production_output', 'production_consumption', 'production_reversal')),
  DROP CONSTRAINT inventory_movements_reference_type_check,
  ADD CONSTRAINT inventory_movements_reference_type_check
    CHECK (reference_type IS NULL OR reference_type IN ('sale', 'inventory_import_batch', 'stock_receipt',
                                                       'production_run', 'production_reversal')),
  ADD CONSTRAINT inventory_movements_production_reference_check
    CHECK ((reference_type IS NOT DISTINCT FROM 'production_run')
             = (movement_type IN ('production_output', 'production_consumption'))
           AND (reference_type IS NOT DISTINCT FROM 'production_reversal')
             = (movement_type = 'production_reversal')
           AND (reverses_movement_id IS NOT NULL) = (movement_type = 'production_reversal'));

-- One movement per product and run (or reversal): nothing is consumed twice.
CREATE UNIQUE INDEX idx_inventory_movements_production_unique
  ON public.inventory_movements (reference_id, product_id)
  WHERE reference_type IN ('production_run', 'production_reversal');

-- Body identical to 015 except the marked changes. Owner and grants are kept.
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

-- -----------------------------------------------------------------------------
-- 5. Cost history: two more sources
-- -----------------------------------------------------------------------------
ALTER TABLE public.product_cost_changes
  DROP CONSTRAINT product_cost_changes_source_check,
  ADD CONSTRAINT product_cost_changes_source_check
    CHECK (change_source IN ('update_product_unit_cost', 'inventory_import', 'stock_receipt',
                             'production_run', 'production_reversal')),
  DROP CONSTRAINT product_cost_changes_rpc_key_check,
  ADD CONSTRAINT product_cost_changes_rpc_key_check CHECK (
    (change_source = 'update_product_unit_cost' AND idempotency_key IS NOT NULL AND source_reference_id IS NULL)
    OR (change_source IN ('inventory_import', 'stock_receipt', 'production_run', 'production_reversal')
        AND idempotency_key IS NULL AND source_reference_id IS NOT NULL));

CREATE UNIQUE INDEX idx_cost_change_production
  ON public.product_cost_changes (source_reference_id, product_id)
  WHERE change_source IN ('production_run', 'production_reversal');

-- History -> source. The other direction (no cost change without history) is
-- already enforced for every product by products_cost_transition_logged (014).
CREATE FUNCTION public.check_production_cost_history()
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
ALTER FUNCTION public.check_production_cost_history() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_production_cost_history()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER production_cost_history_matches
  AFTER INSERT ON public.product_cost_changes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.change_source IN ('production_run', 'production_reversal'))
  EXECUTE FUNCTION public.check_production_cost_history();

-- A run or reversal without all of its movements cannot be committed. The insert
-- guard already proved that each movement matches; the unique index that none is
-- doubled. So equal counts mean complete.
CREATE FUNCTION public.check_production_movements()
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
    SELECT pg_catalog.count(*) + 1 INTO v_expected
    FROM public.production_run_materials AS l WHERE l.production_run_id = NEW.id;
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
ALTER FUNCTION public.check_production_movements() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_production_movements()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER production_run_complete
  AFTER INSERT ON public.production_runs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_production_movements();
CREATE CONSTRAINT TRIGGER production_reversal_complete
  AFTER INSERT ON public.production_reversals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_production_movements();

-- -----------------------------------------------------------------------------
-- 6. save_product_recipe
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
-- p_materials: [{"product_id": uuid, "quantity": number, "unit": text (optional)}].
-- "unit" may be the material's stock unit (default) or a standard unit of the same
-- dimension, for example g for a material stocked in kg. Saving the current recipe
-- again changes nothing, so a repeated request is safe without a key.
CREATE FUNCTION public.save_product_recipe(
  p_product_id uuid,
  p_output_quantity numeric,
  p_materials jsonb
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
  v_product public.products%ROWTYPE;
  v_material public.products%ROWTYPE;
  v_current public.product_recipes%ROWTYPE;
  v_from public.inventory_units%ROWTYPE;
  v_to public.inventory_units%ROWTYPE;
  v_rec record;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_id uuid;
  v_quantity numeric;
  v_stock_quantity numeric;
  v_unit text;
  v_lines jsonb := '[]'::jsonb;
  v_content jsonb := '{}'::jsonb;
  v_fingerprint text;
  v_recipe_id uuid;
  v_version integer;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'p_product_id is required.' USING ERRCODE = '22023';
  END IF;
  IF p_output_quantity IS NULL OR NOT (p_output_quantity > 0 AND p_output_quantity <= 999999999.999)
     OR p_output_quantity <> pg_catalog.round(p_output_quantity, 3) THEN
    RAISE EXCEPTION 'Recipe output must be a positive quantity with at most 3 decimal places.' USING ERRCODE = '22023';
  END IF;
  IF p_materials IS NULL OR pg_catalog.jsonb_typeof(p_materials) <> 'array' THEN
    RAISE EXCEPTION 'p_materials must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_array_length(p_materials) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'A recipe needs between 1 and 50 materials.' USING ERRCODE = '22023';
  END IF;

  FOR v_rec IN
    SELECT t.elem, t.ord FROM pg_catalog.jsonb_array_elements(p_materials) WITH ORDINALITY AS t(elem, ord) ORDER BY t.ord
  LOOP
    BEGIN
      v_id := (v_rec.elem->>'product_id')::uuid;
      v_quantity := (v_rec.elem->>'quantity')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Material %: invalid product or quantity.', v_rec.ord USING ERRCODE = '22023';
    END;
    IF v_id IS NULL OR v_quantity IS NULL OR NOT (v_quantity > 0 AND v_quantity <= 999999999.999)
       OR v_quantity <> pg_catalog.round(v_quantity, 3) THEN
      RAISE EXCEPTION 'Material %: a product and a positive quantity with at most 3 decimal places are required.', v_rec.ord
        USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'Material %: each material can appear only once.', v_rec.ord USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_id;
  END LOOP;

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.' USING ERRCODE = '42501';
  END IF;
  SELECT p.business_id INTO v_business_id
  FROM public.products AS p
  JOIN public.businesses AS b ON b.id = p.business_id
  WHERE p.id = p_product_id AND b.owner_user_id = v_uid AND b.is_active = true
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.products AS p
  WHERE p.business_id = v_business_id AND p.id = ANY (v_ids || p_product_id)
  ORDER BY p.id FOR UPDATE;

  SELECT p.* INTO v_product FROM public.products AS p
  WHERE p.id = p_product_id AND p.business_id = v_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.' USING ERRCODE = '42501';
  END IF;
  IF v_product.product_classification <> 'finished_good' OR NOT v_product.is_active THEN
    RAISE EXCEPTION 'A recipe can only be saved for an active finished good.' USING ERRCODE = '22023';
  END IF;

  FOR v_rec IN
    SELECT t.elem, t.ord FROM pg_catalog.jsonb_array_elements(p_materials) WITH ORDINALITY AS t(elem, ord) ORDER BY t.ord
  LOOP
    v_id := (v_rec.elem->>'product_id')::uuid;
    v_quantity := (v_rec.elem->>'quantity')::numeric;
    SELECT p.* INTO v_material FROM public.products AS p
    WHERE p.id = v_id AND p.business_id = v_business_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Material not found or access denied.' USING ERRCODE = '42501';
    END IF;
    IF v_material.product_classification <> 'raw_material' OR NOT v_material.is_active THEN
      RAISE EXCEPTION 'Material %: only active raw materials can be used in a recipe.', v_rec.ord USING ERRCODE = '22023';
    END IF;

    v_unit := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unit', '')), ''), v_material.unit_label);
    IF v_unit = v_material.unit_label THEN
      v_stock_quantity := v_quantity;
    ELSE
      SELECT u.* INTO v_from FROM public.inventory_units AS u WHERE u.code = v_unit;
      SELECT u.* INTO v_to FROM public.inventory_units AS u WHERE u.code = v_material.stock_unit_code;
      IF v_from.code IS NULL OR v_to.code IS NULL OR v_from.dimension <> v_to.dimension THEN
        RAISE EXCEPTION 'Material %: unit % cannot be converted to %.', v_rec.ord, v_unit, v_material.unit_label
          USING ERRCODE = '22023';
      END IF;
      v_stock_quantity := pg_catalog.round(v_quantity * v_from.base_factor / v_to.base_factor, 6);
      IF v_stock_quantity * v_to.base_factor <> v_quantity * v_from.base_factor
         OR NOT (v_stock_quantity > 0 AND v_stock_quantity <= 999999999.999) THEN
        RAISE EXCEPTION 'Material %: the quantity cannot be converted exactly.', v_rec.ord USING ERRCODE = '22023';
      END IF;
    END IF;

    v_lines := v_lines || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', v_id, 'line_number', v_rec.ord,
      'entered_quantity', v_quantity, 'entered_unit_label', v_unit,
      'stock_quantity', v_stock_quantity, 'stock_unit_label', v_material.unit_label));
    v_content := v_content || pg_catalog.jsonb_build_object(v_id::text, pg_catalog.jsonb_build_array(
      v_quantity::numeric(12,3), v_unit, v_stock_quantity::numeric(18,6), v_material.unit_label));
  END LOOP;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'output_quantity', p_output_quantity::numeric(12,3),
      'stock_unit_label', v_product.unit_label,
      'materials', v_content
    )::text, 'UTF8')), 'hex');

  SELECT r.* INTO v_current FROM public.product_recipes AS r
  WHERE r.product_id = p_product_id ORDER BY r.version DESC LIMIT 1;
  IF FOUND AND v_current.content_fingerprint = v_fingerprint THEN
    RETURN pg_catalog.jsonb_build_object('recipe_id', v_current.id, 'product_id', p_product_id,
      'version', v_current.version, 'replayed', true);
  END IF;
  v_version := COALESCE(v_current.version, 0) + 1;

  INSERT INTO public.product_recipes (
    business_id, product_id, version, output_quantity, stock_unit_label, content_fingerprint, created_by
  ) VALUES (
    v_business_id, p_product_id, v_version, p_output_quantity, v_product.unit_label, v_fingerprint, v_uid
  ) RETURNING id INTO v_recipe_id;

  INSERT INTO public.product_recipe_materials (
    recipe_id, business_id, product_id, line_number,
    entered_quantity, entered_unit_label, stock_quantity, stock_unit_label
  )
  SELECT v_recipe_id, v_business_id, l.product_id, l.line_number,
         l.entered_quantity, l.entered_unit_label, l.stock_quantity, l.stock_unit_label
  FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
    product_id uuid, line_number integer, entered_quantity numeric, entered_unit_label text,
    stock_quantity numeric, stock_unit_label text);

  RETURN pg_catalog.jsonb_build_object('recipe_id', v_recipe_id, 'product_id', p_product_id,
    'version', v_version, 'replayed', false);
END;
$$;

ALTER FUNCTION public.save_product_recipe(uuid, numeric, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.save_product_recipe(uuid, numeric, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_product_recipe(uuid, numeric, jsonb) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. record_production (idempotent)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
-- The answer for a run. A retry gets the same answer as the first request.
CREATE FUNCTION public.production_run_result(p_run_id uuid, p_replayed boolean)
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
    'replayed', p_replayed)
  FROM public.production_runs AS r
  JOIN public.inventory_movements AS m
    ON m.reference_type = 'production_run' AND m.reference_id = r.id AND m.product_id = r.product_id
  WHERE r.id = p_run_id;
$$;
ALTER FUNCTION public.production_run_result(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.production_run_result(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- p_actual_materials: [{"product_id": uuid, "quantity": number}] in stock units, only
-- for materials whose real use was different. All others use the recipe's quantity.
CREATE FUNCTION public.record_production(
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
  v_lines jsonb := '[]'::jsonb;
  v_short text := NULL;
  -- Same types as the stored columns, so that the CHECKs repeat the same arithmetic.
  v_quantity numeric(12,3);
  v_materials_cost numeric(28,5) := 0;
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

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'request', 'record_production',
      'recipe_id', p_recipe_id,
      'quantity', p_quantity::numeric(12,3),
      'actual_materials', v_actuals,
      'extra_cost', p_extra_cost::numeric(12,2),
      'note', v_clean_note
    )::text, 'UTF8')), 'hex');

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
    IF v_actual > v_rec.current_stock THEN
      v_short := COALESCE(v_short || '; ', '') || v_rec.product_name || ': needs ' || v_actual::text
        || ' ' || v_rec.unit_label || ', has ' || v_rec.current_stock::text;
    END IF;
    v_materials_cost := v_materials_cost + v_actual * v_rec.unit_cost;
    v_lines := v_lines || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', v_rec.id, 'line_number', v_rec.line_number,
      'expected_quantity', v_expected, 'actual_quantity', v_actual,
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
  v_total_cost := v_materials_cost + p_extra_cost;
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
      materials_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after,
      cost_revision_before, cost_revision_after, note, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_run_id, v_business_id, v_product.id, v_recipe.id, v_recipe.version, v_recipe.output_quantity, p_quantity,
      v_product.unit_label, v_materials_cost, p_extra_cost, v_total_cost, v_output_cost, v_product.unit_cost,
      v_after_cost, v_product.cost_revision, v_after_revision, v_clean_note, p_idempotency_key, v_fingerprint, v_uid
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

  -- Materials out. Taking stock at its average cost leaves that average unchanged.
  FOR v_rec IN
    SELECT l.product_id, l.actual_quantity, l.unit_cost, l.stock_before
    FROM pg_catalog.jsonb_to_recordset(v_lines) AS l(
      product_id uuid, line_number integer, actual_quantity numeric, unit_cost numeric, stock_before numeric)
    ORDER BY l.line_number
  LOOP
    UPDATE public.products SET current_stock = v_rec.stock_before - v_rec.actual_quantity
    WHERE id = v_rec.product_id;
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
      unit_cost_snapshot, reference_type, reference_id, note, created_by
    ) VALUES (
      v_business_id, v_rec.product_id, 'production_consumption', -v_rec.actual_quantity, v_rec.stock_before,
      v_rec.stock_before - v_rec.actual_quantity, v_rec.unit_cost, 'production_run', v_run_id,
      'Used in production', v_uid
    );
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

ALTER FUNCTION public.record_production(uuid, uuid, numeric, jsonb, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_production(uuid, uuid, numeric, jsonb, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_production(uuid, uuid, numeric, jsonb, numeric, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. reverse_production (idempotent, whole run only)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products by id (UPDATE)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.production_reversal_result(p_reversal_id uuid, p_replayed boolean)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'production_reversal_id', v.id,
    'production_run_id', v.production_run_id,
    'products', (
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'product_id', m.product_id,
        'quantity_delta', m.quantity_delta,
        'stock_before', m.stock_before,
        'stock_after', m.stock_after) ORDER BY m.movement_seq)
      FROM public.inventory_movements AS m
      WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id),
    'replayed', p_replayed)
  FROM public.production_reversals AS v
  WHERE v.id = p_reversal_id;
$$;
ALTER FUNCTION public.production_reversal_result(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.production_reversal_result(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.reverse_production(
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
  FOR v_rec IN
    SELECT m.id AS movement_id, m.quantity_delta, m.stock_after AS run_stock_after, m.unit_cost_snapshot,
           p.id AS product_id, p.product_name, p.current_stock, p.unit_cost, p.cost_revision, p.is_active
    FROM public.inventory_movements AS m
    JOIN public.products AS p ON p.id = m.product_id AND p.business_id = m.business_id
    WHERE m.reference_type = 'production_run' AND m.reference_id = v_run.id
    ORDER BY (m.product_id = v_run.product_id) DESC, m.movement_seq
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
        (v_rec.current_stock * v_rec.unit_cost - v_rec.quantity_delta * v_rec.unit_cost_snapshot) / v_new_stock, 2);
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
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after,
      unit_cost_snapshot, reference_type, reference_id, reverses_movement_id, note, created_by
    ) VALUES (
      v_business_id, v_rec.product_id, 'production_reversal', -v_rec.quantity_delta, v_rec.current_stock, v_new_stock,
      v_rec.unit_cost_snapshot, 'production_reversal', v_reversal_id, v_rec.movement_id,
      'Production reversed: ' || v_reason, v_uid
    );
  END LOOP;

  SET CONSTRAINTS public.production_reversal_complete, public.production_cost_history_matches,
    public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;

  RETURN public.production_reversal_result(v_reversal_id, false);
END;
$$;

ALTER FUNCTION public.reverse_production(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reverse_production(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reverse_production(uuid, uuid, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 9. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['product_recipes', 'product_recipe_materials', 'production_runs',
                                'production_run_materials', 'production_reversals'] LOOP
    IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c
            WHERE c.oid = pg_catalog.to_regclass('public.' || v_name)) THEN
      RAISE EXCEPTION '016: row level security is off for %.', v_name USING ERRCODE = 'P0001';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF pg_catalog.has_table_privilege(v_role, 'public.' || v_name, 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
        RAISE EXCEPTION '016: % can write %.', v_role, v_name USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
      WHERE t.tgname IN ('production_run_complete', 'production_reversal_complete', 'production_cost_history_matches')
        AND t.tgdeferrable AND t.tginitdeferred) <> 3 THEN
    RAISE EXCEPTION '016: the production checks do not run at COMMIT.' USING ERRCODE = 'P0001';
  END IF;
END
$post$;

COMMIT;
