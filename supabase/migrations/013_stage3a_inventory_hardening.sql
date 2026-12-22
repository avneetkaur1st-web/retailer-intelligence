-- =============================================================================
-- Migration: 013_stage3a_inventory_hardening.sql
-- Stage 3A (part 1 of 2): existing-inventory hardening + approved new columns.
--
-- STATUS: LOCAL DRAFT. No installation or PostgreSQL run is recorded in this
-- project. Needs its own database tests and an explicit approval first.
--
-- Prerequisites (section 0 checks the objects from 002-004 and the columns):
--   - Stage 0 (public.profiles) and migrations 002, 003, 004 are installed.
--     Stage 10 migrations 005-012 are not needed.
--   - None of the six columns below exist yet.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Scope (Phase 3A only):
--   1. products.cost_revision, products.cost_updated_at
--      (+ trigger that maintains them on every unit_cost change).
--   2. inventory_movements.movement_seq, idempotency_key, reference_type,
--      reverses_movement_id (+ constraints, indexes, insert guard).
--   3. Append-only guard: allow ONLY the FK "created_by -> NULL" update that
--      account deletion performs; block TRUNCATE of the ledger.
--   4. Reorder queue: allow the FK "queued_by -> NULL" update on account
--      deletion; only trusted functions may set status = 'received'.
--   5. Legacy stock RPCs (adjust, import, receive) replaced in place: they lock
--      the caller's profile first (issue L1), use a 5s lock_timeout, and imports
--      return private cost transitions for 014. Legacy import execution is
--      private; the V2 wrapper owns its public contract.
--
-- movement_seq orders the movements of one product. It is not a business-wide
-- reporting cutoff.
--
-- Out of scope: linking receipts to reorders and receipt columns (migration 015),
-- business model / item classification / units (Phase 3B), manufacturing
-- (Phase 3C). Migrations 002-012 are not modified.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION '013: postgres ownership is required.' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.to_regclass('public.products') IS NULL
     OR pg_catalog.to_regclass('public.inventory_movements') IS NULL
     OR pg_catalog.to_regclass('public.reorder_queue_items') IS NULL
     OR pg_catalog.to_regprocedure('public.adjust_inventory_stock(uuid,numeric,text,text)') IS NULL
     OR pg_catalog.to_regprocedure('public.import_inventory_batch(uuid,jsonb,text,boolean)') IS NULL
     OR pg_catalog.to_regprocedure('public.receive_reorder_item(uuid,numeric,text)') IS NULL
     OR pg_catalog.to_regprocedure('public.record_sale(uuid,uuid,text,jsonb,text,text,text)') IS NULL THEN
    RAISE EXCEPTION '013: prerequisite objects from migrations 002-004 are missing.'
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid IN ('public.products'::regclass, 'public.inventory_movements'::regclass)
      AND a.attname IN ('cost_revision', 'cost_updated_at', 'movement_seq',
                        'idempotency_key', 'reference_type', 'reverses_movement_id')
      AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '013: one or more Phase 3A columns already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. products: cost revision tracking
-- -----------------------------------------------------------------------------
-- Revision 1 is the starting cost, for existing and new products. It has no
-- history row in 014: the first cost change makes revision 2, the next one 3.
-- Constant default => no table rewrite and no row triggers fire.
ALTER TABLE public.products
  ADD COLUMN cost_revision bigint NOT NULL DEFAULT 1,
  ADD COLUMN cost_updated_at timestamptz;

ALTER TABLE public.products
  ADD CONSTRAINT products_cost_revision_check CHECK (cost_revision >= 1);

-- PostgreSQL ownership is the approved administrative trust boundary. Application
-- callers cannot directly write cost, revision or ledger data. This is not a
-- defence against arbitrary postgres-owned administrative code.
REVOKE ALL ON TABLE public.products FROM PUBLIC, anon, authenticated, service_role;
-- Explicitly remove the pre-existing column grants as well.
REVOKE INSERT (business_id, sku, product_name, category, unit_label, unit_cost,
  selling_price, reorder_threshold, recovery_tip, is_active)
  ON public.products FROM authenticated;
REVOKE UPDATE (unit_cost, cost_revision, cost_updated_at)
  ON public.products FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.products TO authenticated, service_role;
GRANT UPDATE (product_name, category, unit_label, selling_price, reorder_threshold,
  recovery_tip, is_active) ON public.products TO authenticated;

REVOKE ALL ON TABLE public.inventory_movements, public.businesses,
  public.reorder_queue_items FROM service_role;
GRANT SELECT ON TABLE public.inventory_movements, public.businesses,
  public.reorder_queue_items TO service_role;

REVOKE ALL ON FUNCTION public.protect_product_stock_columns(),
  public.protect_business_columns(), public.archive_business_on_profile_delete()
  FROM PUBLIC, anon, authenticated, service_role;

-- A cost changed and later restored still bumps the revision.
CREATE FUNCTION public.track_product_cost_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF CURRENT_USER <> 'postgres' OR NEW.cost_revision IS DISTINCT FROM 1::bigint
       OR NEW.cost_updated_at IS NOT NULL THEN
      RAISE EXCEPTION 'Initial cost must be established by trusted product creation.'
        USING ERRCODE = '42501';
    END IF;
    NEW.cost_revision := 1;
    NEW.cost_updated_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.cost_revision IS DISTINCT FROM OLD.cost_revision
     OR NEW.cost_updated_at IS DISTINCT FROM OLD.cost_updated_at
     OR (NEW.unit_cost IS DISTINCT FROM OLD.unit_cost AND CURRENT_USER <> 'postgres') THEN
    RAISE EXCEPTION 'Cost and revision may only change through trusted cost mutations.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.unit_cost IS DISTINCT FROM OLD.unit_cost THEN
    NEW.cost_revision := OLD.cost_revision + 1;
    NEW.cost_updated_at := pg_catalog.clock_timestamp();
  ELSE
    NEW.cost_revision := OLD.cost_revision;
    NEW.cost_updated_at := OLD.cost_updated_at;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.track_product_cost_revision() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.track_product_cost_revision()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_track_product_cost_revision
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.track_product_cost_revision();

-- -----------------------------------------------------------------------------
-- 2. inventory_movements: sequence, idempotency, reference type, reversal link
-- -----------------------------------------------------------------------------
LOCK TABLE public.inventory_movements IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.inventory_movements
  ADD COLUMN movement_seq bigint,
  ADD COLUMN idempotency_key uuid,
  ADD COLUMN reference_type text,
  ADD COLUMN reverses_movement_id uuid;

-- One-time backfill of the NEW columns only (original column values are not
-- touched). The append-only trigger is disabled for this statement only and
-- re-enabled inside the same transaction.
-- NOTE: historical movement_seq is a deterministic reconstruction ordered by
-- (created_at, id). It does NOT prove original commit order. Ordering is
-- reliable only for rows inserted after this migration (see guard below).
ALTER TABLE public.inventory_movements DISABLE TRIGGER trg_prevent_movement_mutation;

UPDATE public.inventory_movements AS m
SET
  movement_seq = o.rn,
  reference_type = CASE
    WHEN m.reference_id IS NULL THEN NULL
    WHEN m.movement_type = 'sale' THEN 'sale'
    WHEN m.movement_type IN ('initial_import', 'import_overwrite') THEN 'inventory_import_batch'
    ELSE NULL
  END
FROM (
  SELECT x.id, pg_catalog.row_number() OVER (ORDER BY x.created_at, x.id) AS rn
  FROM public.inventory_movements AS x
) AS o
WHERE o.id = m.id;

ALTER TABLE public.inventory_movements ENABLE TRIGGER trg_prevent_movement_mutation;

-- From here on the database numbers every new movement itself. GENERATED ALWAYS
-- refuses a value supplied by an ordinary INSERT. PostgreSQL names the identity
-- sequence inventory_movements_movement_seq_seq; it continues after the backfill.
ALTER TABLE public.inventory_movements
  ALTER COLUMN movement_seq SET NOT NULL;
ALTER TABLE public.inventory_movements
  ALTER COLUMN movement_seq ADD GENERATED ALWAYS AS IDENTITY;

SELECT pg_catalog.setval(
  'public.inventory_movements_movement_seq_seq',
  COALESCE((SELECT pg_catalog.max(m.movement_seq) FROM public.inventory_movements AS m), 0) + 1,
  false
);

REVOKE ALL ON SEQUENCE public.inventory_movements_movement_seq_seq
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.inventory_movements
  ADD CONSTRAINT inventory_movements_movement_seq_unique UNIQUE (movement_seq),
  ADD CONSTRAINT inventory_movements_id_business_unique UNIQUE (id, business_id),
  ADD CONSTRAINT inventory_movements_reference_type_check
    CHECK (reference_type IS NULL OR reference_type IN ('sale', 'inventory_import_batch')),
  ADD CONSTRAINT inventory_movements_reference_pair_check
    CHECK (reference_type IS NULL OR reference_id IS NOT NULL),
  ADD CONSTRAINT inventory_movements_reverses_not_self_check
    CHECK (reverses_movement_id IS NULL OR reverses_movement_id <> id),
  ADD CONSTRAINT inventory_movements_reverses_fk
    FOREIGN KEY (reverses_movement_id, business_id)
    REFERENCES public.inventory_movements (id, business_id)
    ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_inventory_movements_business_idempotency
  ON public.inventory_movements (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX idx_inventory_movements_reverses_unique
  ON public.inventory_movements (reverses_movement_id)
  WHERE reverses_movement_id IS NOT NULL;

CREATE INDEX idx_inventory_movements_product_seq
  ON public.inventory_movements (product_id, movement_seq DESC);

CREATE INDEX idx_inventory_movements_business_seq
  ON public.inventory_movements (business_id, movement_seq DESC);

-- Insert guard (SECURITY INVOKER). Only postgres-owned trusted functions
-- (CURRENT_USER = 'postgres') may append. Direct application writes are
-- also denied by table privileges.
-- Every trusted function locks the product row (FOR UPDATE, or inserts it in
-- the same transaction) BEFORE inserting the movement, so movement_seq for a
-- given product is allocated in lock order. movement_seq itself comes from the
-- identity column.
CREATE FUNCTION public.guard_inventory_movement_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'inventory_movements can only be written by trusted stock functions.'
      USING ERRCODE = '42501';
  END IF;

  -- No authorised reversal operation exists in Phase 3A. Migration 016 will
  -- replace this reservation with full production-reversal validation.
  IF NEW.reverses_movement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Movement reversal references are reserved for a later migration.'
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
  ELSIF NEW.reference_type IN ('sale', 'inventory_import_batch') THEN
    RAISE EXCEPTION 'Movement source does not match the movement type.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.guard_inventory_movement_insert() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_inventory_movement_insert()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_guard_inventory_movement_insert
  BEFORE INSERT ON public.inventory_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_inventory_movement_insert();

-- -----------------------------------------------------------------------------
-- 3. Shared append-only guard (account-deletion safe, TRUNCATE blocked)
-- -----------------------------------------------------------------------------
-- Same rule already used by public.prevent_sales_mutation() (migration 004):
-- the only permitted UPDATE is the FK action setting created_by to NULL with
-- every other column unchanged. Used by inventory_movements here and by the
-- 014 tables.
CREATE OR REPLACE FUNCTION public.prevent_movement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.created_by IS NOT NULL
       AND NEW.created_by IS NULL
       AND (pg_catalog.to_jsonb(NEW) - 'created_by') = (pg_catalog.to_jsonb(OLD) - 'created_by') THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION '% is strictly append-only; updates, deletes and truncation are forbidden.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.prevent_movement_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_movement_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_prevent_movement_truncate
  BEFORE TRUNCATE ON public.inventory_movements
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_movement_mutation();

-- -----------------------------------------------------------------------------
-- 4. Reorder queue guard (body identical to 002 except the two marked changes)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_reorder_queue_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_is_active boolean;
BEGIN
  -- [013 change 1] Account deletion: allow ONLY the FK action queued_by -> NULL.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.queued_by IS NOT NULL
       AND NEW.queued_by IS NULL
       AND (pg_catalog.to_jsonb(NEW) - 'queued_by') = (pg_catalog.to_jsonb(OLD) - 'queued_by') THEN
      RETURN NEW;
    END IF;
  END IF;

  NEW.note := NULLIF(pg_catalog.btrim(COALESCE(NEW.note, '')), '');

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required to queue reorder.'
        USING ERRCODE = '42501';
    END IF;

    SELECT p.is_active
    INTO v_is_active
    FROM public.products AS p
    WHERE p.id = NEW.product_id
      AND p.business_id = NEW.business_id;

    IF NOT FOUND OR v_is_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Cannot queue reorder for an inactive or missing product.'
        USING ERRCODE = '23503';
    END IF;

    NEW.status := 'queued';
    NEW.queued_by := auth.uid();
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.business_id IS DISTINCT FROM OLD.business_id
      OR NEW.product_id IS DISTINCT FROM OLD.product_id
      OR NEW.queued_by IS DISTINCT FROM OLD.queued_by
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Immutable reorder queue fields cannot be modified.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status IN ('received', 'cancelled') THEN
      RAISE EXCEPTION 'Terminal reorder queue items (%) cannot be modified.', OLD.status
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT COALESCE(
        (OLD.status = 'queued' AND NEW.status IN ('ordered', 'cancelled'))
        OR (OLD.status = 'ordered' AND NEW.status IN ('received', 'cancelled')),
        false
      ) THEN
        RAISE EXCEPTION 'Invalid reorder status transition from % to %.', OLD.status, COALESCE(NEW.status, '<NULL>')
          USING ERRCODE = '22023';
      END IF;

      -- [013 change 2] 'received' must come with a stock movement, so only the
      -- trusted receive_reorder_item() (CURRENT_USER = postgres) may set it.
      IF NEW.status = 'received' AND CURRENT_USER <> 'postgres' THEN
        RAISE EXCEPTION 'Reorder items can only be marked received through receive_reorder_item.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_reorder_queue_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_reorder_queue_columns()
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Legacy stock RPCs: profile-first lock order (issue L1) and 5s lock_timeout
-- -----------------------------------------------------------------------------
-- Based on 002 (adjust, import) and 003 (receive); grants are reconciled
-- explicitly below. The private import returns cost transitions to 014.
-- Lock order: profiles (SHARE) -> businesses (SHARE; UPDATE for imports)
--             -> reorder_queue_items (UPDATE, legacy receiving only)
--             -> products (UPDATE, UUID order).
CREATE OR REPLACE FUNCTION public.adjust_inventory_stock(
  p_product_id uuid,
  p_quantity_delta numeric,
  p_movement_type text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := pg_catalog.now();
  v_product public.products%ROWTYPE;
  v_new_stock numeric;
  v_movement_id uuid;
  v_clean_note text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'p_product_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_quantity_delta IS NULL
    OR p_quantity_delta = 0
    OR NOT (p_quantity_delta >= -999999999.999 AND p_quantity_delta <= 999999999.999) THEN
    RAISE EXCEPTION 'p_quantity_delta must be a finite non-zero number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_quantity_delta <> pg_catalog.round(p_quantity_delta, 3) THEN
    RAISE EXCEPTION 'p_quantity_delta supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  IF p_movement_type IS NULL OR p_movement_type NOT IN ('restock', 'manual_adjustment', 'return', 'shrinkage') THEN
    RAISE EXCEPTION 'Invalid movement type for manual stock adjustment.'
      USING ERRCODE = '22023';
  END IF;

  IF p_movement_type IN ('restock', 'return') AND p_quantity_delta <= 0 THEN
    RAISE EXCEPTION 'Movement type % requires a positive quantity delta.', p_movement_type
      USING ERRCODE = '22023';
  END IF;

  IF p_movement_type = 'shrinkage' AND p_quantity_delta >= 0 THEN
    RAISE EXCEPTION 'Movement type shrinkage requires a negative quantity delta.'
      USING ERRCODE = '22023';
  END IF;

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 500 THEN
    RAISE EXCEPTION 'Adjustment note must be 500 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  -- [013] Lock the caller's profile first, as account deletion does (issue L1).
  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  -- Lock business first (FOR SHARE) then target product (FOR UPDATE) to avoid lock inversion
  PERFORM 1
  FROM public.products AS p
  JOIN public.businesses AS b ON b.id = p.business_id
  WHERE p.id = p_product_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.*
  INTO v_product
  FROM public.products AS p
  JOIN public.businesses AS b ON b.id = p.business_id
  WHERE p.id = p_product_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  v_new_stock := v_product.current_stock + p_quantity_delta;
  IF NOT (v_new_stock >= 0 AND v_new_stock <= 999999999.999) THEN
    RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.'
      USING ERRCODE = '22023';
  END IF;

  -- Preserve last_sold_at; reset baseline aging and reactivate only when restocking from zero stock
  UPDATE public.products
  SET
    current_stock = v_new_stock,
    baseline_stock_at = CASE
      WHEN p_movement_type = 'restock' AND v_product.current_stock = 0 AND v_new_stock > 0 THEN v_now
      ELSE v_product.baseline_stock_at
    END,
    imported_unsold_days = CASE
      WHEN p_movement_type = 'restock' AND v_product.current_stock = 0 AND v_new_stock > 0 THEN NULL
      ELSE v_product.imported_unsold_days
    END,
    imported_aging_recorded_at = CASE
      WHEN p_movement_type = 'restock' AND v_product.current_stock = 0 AND v_new_stock > 0 THEN NULL
      ELSE v_product.imported_aging_recorded_at
    END,
    is_active = CASE
      WHEN p_movement_type = 'restock' THEN true
      ELSE v_product.is_active
    END
  WHERE id = v_product.id;

  INSERT INTO public.inventory_movements (
    business_id,
    product_id,
    movement_type,
    quantity_delta,
    stock_before,
    stock_after,
    unit_cost_snapshot,
    note,
    created_by
  )
  VALUES (
    v_product.business_id,
    v_product.id,
    p_movement_type,
    p_quantity_delta,
    v_product.current_stock,
    v_new_stock,
    v_product.unit_cost,
    v_clean_note,
    v_uid
  )
  RETURNING id INTO v_movement_id;

  RETURN pg_catalog.jsonb_build_object(
    'product_id', v_product.id,
    'movement_id', v_movement_id,
    'stock_before', v_product.current_stock,
    'stock_after', v_new_stock
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.import_inventory_batch(
  p_business_id uuid,
  p_items jsonb,
  p_existing_policy text DEFAULT 'skip',
  p_is_sample_data boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := pg_catalog.now();
  v_batch_id uuid := pg_catalog.gen_random_uuid();
  v_cost_changes jsonb := '[]'::jsonb;
  v_saved_cost numeric(12,2);
  v_saved_revision bigint;
  v_item_count integer;
  v_dup_count integer;
  v_added_count integer := 0;
  v_updated_count integer := 0;
  v_skipped_count integer := 0;
  v_rec record;
  v_existing public.products%ROWTYPE;
  v_new_product_id uuid;
  v_delta numeric(12,3);
  v_new_baseline timestamptz;
  v_new_imported_days integer;
  v_new_imported_at timestamptz;
  v_has_unsold_days boolean;
  v_sku text;
  v_product_name text;
  v_category text;
  v_unit_label text;
  v_unit_cost numeric(12,2);
  v_selling_price numeric(12,2);
  v_current_stock numeric(12,3);
  v_reorder_threshold integer;
  v_unsold_days integer;
  v_recovery_tip text;
  v_raw_reorder text;
  v_raw_unsold text;
  v_raw_cost text;
  v_raw_price text;
  v_raw_stock text;
  v_parsed_cost numeric;
  v_parsed_price numeric;
  v_parsed_stock numeric;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_existing_policy IS NULL OR p_existing_policy NOT IN ('skip', 'overwrite') THEN
    RAISE EXCEPTION 'existing_policy must be either skip or overwrite.'
      USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'p_items must be a JSON array.'
      USING ERRCODE = '22023';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 1000 THEN
    RAISE EXCEPTION 'Import batch must contain between 1 and 1000 items.'
      USING ERRCODE = '22023';
  END IF;

  -- [013] Lock the caller's profile first, as account deletion does (issue L1).
  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  -- Lock target business first (strict hierarchy: businesses -> products by UUID)
  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Reject non-object elements or duplicate SKUs inside the payload before mutating
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_items) AS t(elem)
    WHERE pg_catalog.jsonb_typeof(t.elem) <> 'object'
  ) THEN
    RAISE EXCEPTION 'Every item in p_items must be a JSON object.'
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*) - COUNT(DISTINCT pg_catalog.lower(pg_catalog.btrim(COALESCE(t.elem->>'sku', ''))))
  INTO v_dup_count
  FROM pg_catalog.jsonb_array_elements(p_items) AS t(elem);

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Import batch contains duplicate SKUs.'
      USING ERRCODE = '23505';
  END IF;

  -- Pre-lock matching existing products in deterministic UUID order
  PERFORM 1
  FROM public.products AS p
  WHERE p.business_id = p_business_id
    AND pg_catalog.lower(p.sku) IN (
      SELECT pg_catalog.lower(pg_catalog.btrim(COALESCE(t.elem->>'sku', '')))
      FROM pg_catalog.jsonb_array_elements(p_items) AS t(elem)
    )
  ORDER BY p.id ASC
  FOR UPDATE;

  -- Process payload in deterministic uppercase SKU order
  FOR v_rec IN
    SELECT
      t.ord::integer AS row_number,
      t.elem,
      pg_catalog.upper(pg_catalog.btrim(COALESCE(t.elem->>'sku', ''))) AS norm_sku
    FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
    ORDER BY pg_catalog.upper(pg_catalog.btrim(COALESCE(t.elem->>'sku', ''))) ASC
  LOOP
    v_sku := v_rec.norm_sku;
    v_product_name := pg_catalog.btrim(COALESCE(v_rec.elem->>'productName', v_rec.elem->>'product_name', ''));
    v_category := pg_catalog.btrim(COALESCE(v_rec.elem->>'category', ''));
    v_unit_label := pg_catalog.btrim(
      COALESCE(
        NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unitLabel', '')), ''),
        NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unit_label', '')), ''),
        'units'
      )
    );
    v_recovery_tip := NULLIF(
      pg_catalog.btrim(COALESCE(v_rec.elem->>'recoveryTip', v_rec.elem->>'recovery_tip', '')),
      ''
    );

    IF pg_catalog.char_length(v_sku) < 1 OR pg_catalog.char_length(v_sku) > 64 THEN
      RAISE EXCEPTION 'Row %: SKU must be 1 to 64 characters.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.char_length(v_product_name) < 1 OR pg_catalog.char_length(v_product_name) > 200 THEN
      RAISE EXCEPTION 'Row %: Product name must be 1 to 200 characters.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.char_length(v_category) < 1 OR pg_catalog.char_length(v_category) > 80 THEN
      RAISE EXCEPTION 'Row %: Category must be 1 to 80 characters.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.char_length(v_unit_label) < 1 OR pg_catalog.char_length(v_unit_label) > 32 THEN
      RAISE EXCEPTION 'Row %: Unit label must be 1 to 32 characters.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF v_recovery_tip IS NOT NULL AND pg_catalog.char_length(v_recovery_tip) > 500 THEN
      RAISE EXCEPTION 'Row %: Recovery tip must be 500 characters or fewer.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    v_raw_cost := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unitCost', v_rec.elem->>'unit_cost', '')), '');
    v_raw_price := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'sellingPrice', v_rec.elem->>'selling_price', '')), '');
    v_raw_stock := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'currentStock', v_rec.elem->>'current_stock', '')), '');

    IF v_raw_cost IS NULL OR v_raw_price IS NULL OR v_raw_stock IS NULL THEN
      RAISE EXCEPTION 'Row %: unitCost, sellingPrice, and currentStock are required.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    BEGIN
      v_parsed_cost := v_raw_cost::numeric;
      v_parsed_price := v_raw_price::numeric;
      v_parsed_stock := v_raw_stock::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Row %: Invalid numeric value for cost, price, or stock.', v_rec.row_number
        USING ERRCODE = '22023';
    END;

    IF v_parsed_cost IS NULL
      OR v_parsed_price IS NULL
      OR v_parsed_stock IS NULL
      OR NOT (v_parsed_cost >= 0 AND v_parsed_cost <= 999999999.99)
      OR NOT (v_parsed_price >= 0 AND v_parsed_price <= 999999999.99)
      OR NOT (v_parsed_stock >= 0 AND v_parsed_stock <= 999999999.999) THEN
      RAISE EXCEPTION 'Row %: Cost, price, and stock must be finite values within allowed bounds.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF v_parsed_cost <> pg_catalog.round(v_parsed_cost, 2)
      OR v_parsed_price <> pg_catalog.round(v_parsed_price, 2) THEN
      RAISE EXCEPTION 'Row %: unitCost and sellingPrice support at most 2 decimal places.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    IF v_parsed_stock <> pg_catalog.round(v_parsed_stock, 3) THEN
      RAISE EXCEPTION 'Row %: currentStock supports at most 3 decimal places.', v_rec.row_number
        USING ERRCODE = '22023';
    END IF;

    v_unit_cost := v_parsed_cost::numeric(12,2);
    v_selling_price := v_parsed_price::numeric(12,2);
    v_current_stock := v_parsed_stock::numeric(12,3);

    v_raw_reorder := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'reorderThreshold', v_rec.elem->>'reorder_threshold', '')), '');
    IF v_raw_reorder IS NULL THEN
      v_reorder_threshold := NULL;
    ELSE
      BEGIN
        v_reorder_threshold := v_raw_reorder::integer;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'Row %: Invalid integer reorderThreshold.', v_rec.row_number
          USING ERRCODE = '22023';
      END;
      IF v_reorder_threshold < 0 OR v_reorder_threshold > 100000 THEN
        RAISE EXCEPTION 'Row %: reorderThreshold must be between 0 and 100000.', v_rec.row_number
          USING ERRCODE = '22023';
      END IF;
    END IF;

    v_raw_unsold := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unsoldDays', v_rec.elem->>'unsold_days', '')), '');
    IF v_raw_unsold IS NULL THEN
      v_has_unsold_days := false;
      v_unsold_days := NULL;
    ELSE
      v_has_unsold_days := true;
      BEGIN
        v_unsold_days := v_raw_unsold::integer;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'Row %: Invalid integer unsoldDays.', v_rec.row_number
          USING ERRCODE = '22023';
      END;
      IF v_unsold_days < 0 OR v_unsold_days > 36500 THEN
        RAISE EXCEPTION 'Row %: unsoldDays must be between 0 and 36500.', v_rec.row_number
          USING ERRCODE = '22023';
      END IF;
    END IF;

    SELECT p.*
    INTO v_existing
    FROM public.products AS p
    WHERE p.business_id = p_business_id
      AND pg_catalog.lower(p.sku) = pg_catalog.lower(v_sku);

    IF NOT FOUND THEN
      INSERT INTO public.products (
        business_id,
        sku,
        product_name,
        category,
        unit_label,
        unit_cost,
        selling_price,
        current_stock,
        reorder_threshold,
        last_sold_at,
        imported_unsold_days,
        imported_aging_recorded_at,
        baseline_stock_at,
        recovery_tip,
        is_sample_data,
        is_active
      )
      VALUES (
        p_business_id,
        v_sku,
        v_product_name,
        v_category,
        v_unit_label,
        v_unit_cost,
        v_selling_price,
        v_current_stock,
        v_reorder_threshold,
        NULL,
        CASE WHEN v_has_unsold_days THEN v_unsold_days ELSE NULL END,
        CASE WHEN v_has_unsold_days THEN v_now ELSE NULL END,
        v_now,
        v_recovery_tip,
        COALESCE(p_is_sample_data, false),
        true
      )
      RETURNING id INTO v_new_product_id;

      IF v_current_stock > 0 THEN
        INSERT INTO public.inventory_movements (
          business_id,
          product_id,
          movement_type,
          quantity_delta,
          stock_before,
          stock_after,
          unit_cost_snapshot,
          reference_id,
          note,
          created_by
        )
        VALUES (
          p_business_id,
          v_new_product_id,
          'initial_import',
          v_current_stock,
          0,
          v_current_stock,
          v_unit_cost,
          v_batch_id,
          CASE
            WHEN COALESCE(p_is_sample_data, false) THEN 'Optional sample store data load'
            ELSE 'Spreadsheet initial import'
          END,
          v_uid
        );
      END IF;

      v_added_count := v_added_count + 1;
    ELSIF p_existing_policy = 'skip' THEN
      v_skipped_count := v_skipped_count + 1;
    ELSE
      -- Overwrite policy: preserve verified last_sold_at; record exact stock delta.
      v_delta := v_current_stock - v_existing.current_stock;

      IF v_existing.current_stock = 0 AND v_current_stock > 0 AND NOT v_has_unsold_days THEN
        v_new_baseline := v_now;
      ELSE
        v_new_baseline := v_existing.baseline_stock_at;
      END IF;

      IF v_existing.last_sold_at IS NULL AND v_has_unsold_days THEN
        v_new_imported_days := v_unsold_days;
        v_new_imported_at := v_now;
      ELSIF v_existing.current_stock = 0 AND v_current_stock > 0 AND NOT v_has_unsold_days THEN
        v_new_imported_days := NULL;
        v_new_imported_at := NULL;
      ELSE
        v_new_imported_days := v_existing.imported_unsold_days;
        v_new_imported_at := v_existing.imported_aging_recorded_at;
      END IF;

      UPDATE public.products
      SET
        product_name = v_product_name,
        category = v_category,
        unit_label = v_unit_label,
        unit_cost = v_unit_cost,
        selling_price = v_selling_price,
        current_stock = v_current_stock,
        reorder_threshold = COALESCE(v_reorder_threshold, v_existing.reorder_threshold),
        imported_unsold_days = v_new_imported_days,
        imported_aging_recorded_at = v_new_imported_at,
        baseline_stock_at = v_new_baseline,
        recovery_tip = COALESCE(v_recovery_tip, v_existing.recovery_tip),
        is_sample_data = CASE
          WHEN COALESCE(p_is_sample_data, false) = false THEN false
          ELSE v_existing.is_sample_data
        END,
        is_active = true
      WHERE id = v_existing.id
      RETURNING unit_cost, cost_revision INTO v_saved_cost, v_saved_revision;

      IF v_saved_cost IS DISTINCT FROM v_existing.unit_cost THEN
        v_cost_changes := v_cost_changes || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'product_id', v_existing.id,
            'unit_cost_before', v_existing.unit_cost, 'unit_cost_after', v_saved_cost,
            'cost_revision_before', v_existing.cost_revision, 'cost_revision_after', v_saved_revision
          )
        );
      END IF;

      IF v_delta <> 0 THEN
        INSERT INTO public.inventory_movements (
          business_id,
          product_id,
          movement_type,
          quantity_delta,
          stock_before,
          stock_after,
          unit_cost_snapshot,
          reference_id,
          note,
          created_by
        )
        VALUES (
          p_business_id,
          v_existing.id,
          'import_overwrite',
          v_delta,
          v_existing.current_stock,
          v_current_stock,
          v_unit_cost,
          v_batch_id,
          'Spreadsheet import overwrite',
          v_uid
        );
      END IF;

      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'batch_id', v_batch_id,
    'added_count', v_added_count,
    'updated_count', v_updated_count,
    'skipped_count', v_skipped_count,
    'cost_changes', v_cost_changes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.receive_reorder_item(
  p_reorder_id uuid,
  p_received_quantity numeric,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_reorder public.reorder_queue_items%ROWTYPE;
  v_product_active boolean;
  v_clean_note text;
  v_effective_queue_note text;
  v_movement_note text;
  v_adjust_result jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_reorder_id IS NULL THEN
    RAISE EXCEPTION 'p_reorder_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_received_quantity IS NULL
    OR NOT (p_received_quantity > 0 AND p_received_quantity <= 999999999.999) THEN
    RAISE EXCEPTION 'p_received_quantity must be a finite positive number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_received_quantity <> pg_catalog.round(p_received_quantity, 3) THEN
    RAISE EXCEPTION 'p_received_quantity supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  -- Enforce 300-character limit so the note satisfies both reorder_queue_items (<= 300)
  -- and inventory_movements (<= 500, even with movement context prefix).
  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Receiving note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  -- [013] Lock the caller's profile first, as account deletion does (issue L1).
  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  -- Profile -> business -> reorder -> product. Lock and re-read the reorder
  -- before the product so cancellation or changes cannot race the receipt.
  SELECT r.* INTO v_reorder
  FROM public.reorder_queue_items AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_reorder_id AND b.owner_user_id = v_uid AND b.is_active
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.' USING ERRCODE = '42501';
  END IF;

  SELECT r.* INTO v_reorder
  FROM public.reorder_queue_items AS r
  WHERE r.id = p_reorder_id AND r.product_id = v_reorder.product_id
    AND r.business_id = v_reorder.business_id
  FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.' USING ERRCODE = '42501';
  END IF;
  IF v_reorder.status <> 'ordered' THEN
    RAISE EXCEPTION 'Only ordered reorder items can be received (current status: %).', v_reorder.status
      USING ERRCODE = '22023';
  END IF;

  SELECT p.is_active INTO v_product_active
  FROM public.products AS p
  WHERE p.id = v_reorder.product_id AND p.business_id = v_reorder.business_id
  FOR UPDATE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.' USING ERRCODE = '42501';
  END IF;

  IF v_product_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cannot receive reorder for an archived or missing product. Reactivate the product or cancel this reorder.'
      USING ERRCODE = '22023';
  END IF;

  v_effective_queue_note := COALESCE(v_clean_note, v_reorder.note);
  v_movement_note := CASE
    WHEN v_effective_queue_note IS NOT NULL THEN 'Reorder receipt: ' || v_effective_queue_note
    ELSE 'Reorder receipt'
  END;

  -- Profile, business and product locks are already held. The delegate reuses
  -- those locks and writes the immutable stock movement before the reorder update.
  v_adjust_result := public.adjust_inventory_stock(
    v_reorder.product_id,
    p_received_quantity,
    'restock',
    v_movement_note
  );

  -- Transition ordered -> received in the same transaction; protect_reorder_queue_columns()
  -- permits ordered -> received and freezes all future updates to this row.
  UPDATE public.reorder_queue_items
  SET
    status = 'received',
    note = v_effective_queue_note
  WHERE id = v_reorder.id;

  RETURN pg_catalog.jsonb_build_object(
    'reorder_id', v_reorder.id,
    'product_id', v_reorder.product_id,
    'movement_id', v_adjust_result->'movement_id',
    'stock_before', v_adjust_result->'stock_before',
    'stock_after', v_adjust_result->'stock_after',
    'status', 'received'
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Harden legacy execution. V2 will be the only public import path.
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.import_inventory_batch(uuid,jsonb,text,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.import_inventory_batch(uuid,jsonb,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION public.adjust_inventory_stock(uuid,numeric,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.adjust_inventory_stock(uuid,numeric,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock(uuid,numeric,text,text) TO authenticated;
ALTER FUNCTION public.receive_reorder_item(uuid,numeric,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receive_reorder_item(uuid,numeric,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.receive_reorder_item(uuid,numeric,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM public.inventory_movements WHERE movement_seq IS NULL) THEN
    RAISE EXCEPTION '013: movement_seq backfill incomplete.' USING ERRCODE = 'P0001';
  END IF;

  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
      WHERE t.tgrelid = 'public.inventory_movements'::regclass
        AND t.tgname = 'trg_prevent_movement_mutation'
        AND t.tgenabled = 'O') <> 1 THEN
    RAISE EXCEPTION '013: append-only trigger is not enabled.' USING ERRCODE = 'P0001';
  END IF;

  IF (SELECT a.attidentity FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = 'public.inventory_movements'::regclass
        AND a.attname = 'movement_seq') IS DISTINCT FROM 'a' THEN
    RAISE EXCEPTION '013: movement_seq is not an identity column.' USING ERRCODE = 'P0001';
  END IF;
END
$post$;

COMMIT;
