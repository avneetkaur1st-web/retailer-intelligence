-- =============================================================================
-- Migration: 014_stage3a_import_batches_cost_rpcs.sql
-- Stage 3A (part 2 of 2): import-batch idempotency, product cost history and
-- the approved stock, import, cost and reorder RPCs.
--
-- STATUS: LOCAL DRAFT. No installation or PostgreSQL run is recorded in this
-- project. Needs its own database tests and an explicit approval first.
--
-- Prerequisites:
--   - The application must already call the three reorder functions of scope 7:
--     its older direct INSERT/UPDATE calls are refused after this migration.
--   - 013_stage3a_inventory_hardening.sql has been applied (columns
--     products.cost_revision / cost_updated_at, inventory_movements.
--     idempotency_key / movement_seq / reference_type, shared append-only
--     guard public.prevent_movement_mutation()).
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Scope (Phase 3A only):
--   1. public.inventory_import_batches  (one row per idempotent import)
--   2. public.product_cost_changes      (append-only unit_cost history)
--   3. Audit triggers: every products.unit_cost change has one history row, and
--      no session setting can suppress it. A history row cannot be committed for
--      a cost revision that its product has not reached
--   4. public.adjust_inventory_stock_v2(...)   idempotent stock adjustment
--   5. public.import_inventory_batch_v2(...)   idempotent wrapper around the
--      legacy import_inventory_batch(...) as hardened by 013
--   6. public.update_product_unit_cost(...)    idempotent cost change with a
--      required reason (5 to 300 characters)
--   7. public.queue_reorder_item(...), public.amend_reorder_item(...) and
--      public.transition_reorder_item(...): the only way for the application to
--      create, edit, order or cancel a reorder. Direct INSERT and UPDATE on
--      reorder_queue_items are revoked. Receiving stays receive_reorder_item()
--
-- Legacy RPC signatures are unchanged. New objects get explicit, minimal
-- grants (Supabase default privileges for `postgres`-created objects are
-- revoked object by object).
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION '014: postgres ownership is required.' USING ERRCODE = '42501';
  END IF;
  IF (SELECT pg_catalog.count(*)
      FROM pg_catalog.pg_attribute AS a
      WHERE NOT a.attisdropped
        AND ((a.attrelid = 'public.products'::regclass
              AND a.attname IN ('cost_revision', 'cost_updated_at'))
          OR (a.attrelid = 'public.inventory_movements'::regclass
              AND a.attname IN ('movement_seq', 'idempotency_key', 'reference_type', 'reverses_movement_id')))) <> 6
     OR pg_catalog.to_regprocedure('public.track_product_cost_revision()') IS NULL
     OR pg_catalog.to_regprocedure('public.guard_inventory_movement_insert()') IS NULL THEN
    RAISE EXCEPTION '014: migration 013 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  -- Checked before the costs: once 014 is installed, changed costs are normal and
  -- a second run must still be reported as a second run.
  IF pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL
     OR pg_catalog.to_regclass('public.product_cost_changes') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('adjust_inventory_stock_v2', 'import_inventory_batch_v2',
                           'update_product_unit_cost', 'write_product_cost_change',
                           'check_cost_change_revision_reached', 'check_product_cost_transition',
                           'check_import_movement_batch', 'queue_reorder_item',
                           'amend_reorder_item', 'transition_reorder_item')
     ) THEN
    RAISE EXCEPTION '014: one or more Phase 3A objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;

  -- 013 must come directly before 014; never fabricate missing audit rows.
  IF EXISTS (SELECT 1 FROM public.products WHERE cost_revision <> 1) THEN
    RAISE EXCEPTION '014: costs changed since 013 without the audit schema; reconcile before proceeding.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. inventory_import_batches
-- -----------------------------------------------------------------------------
CREATE TABLE public.inventory_import_batches (
  -- Equals the batch_id returned by import_inventory_batch() and stored in
  -- inventory_movements.reference_id for that import's movements.
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  existing_policy text NOT NULL,
  is_sample_data boolean NOT NULL DEFAULT false,
  item_count integer NOT NULL,
  added_count integer NOT NULL,
  updated_count integer NOT NULL,
  skipped_count integer NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT inventory_import_batches_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT inventory_import_batches_fingerprint_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT inventory_import_batches_policy_check
    CHECK (existing_policy IN ('skip', 'overwrite')),
  CONSTRAINT inventory_import_batches_item_count_check
    CHECK (item_count BETWEEN 1 AND 1000),
  CONSTRAINT inventory_import_batches_counts_check
    CHECK (
      added_count >= 0 AND updated_count >= 0 AND skipped_count >= 0
      AND added_count + updated_count + skipped_count = item_count
    )
);

ALTER TABLE public.inventory_import_batches OWNER TO postgres;

CREATE INDEX idx_inventory_import_batches_business_created
  ON public.inventory_import_batches (business_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 2. product_cost_changes
-- -----------------------------------------------------------------------------
CREATE TABLE public.product_cost_changes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  -- No direct FK to businesses: product_cost_changes_product_business_fk below
  -- already guarantees the business. A direct FK would lock the business row
  -- after the product row, which can deadlock with an import.
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  cost_revision_before bigint NOT NULL,
  cost_revision_after bigint NOT NULL,
  unit_cost_before numeric(12,2) NOT NULL,
  unit_cost_after numeric(12,2) NOT NULL,
  change_source text NOT NULL,
  source_reference_id uuid,
  reason text,
  idempotency_key uuid,
  request_fingerprint text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT product_cost_changes_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT product_cost_changes_revision_unique UNIQUE (product_id, cost_revision_after),
  -- Revision 1 is the starting cost (013), so the first change is revision 2.
  CONSTRAINT product_cost_changes_revision_check CHECK (cost_revision_before >= 1 AND cost_revision_after = cost_revision_before + 1),
  CONSTRAINT product_cost_changes_cost_range_check
    CHECK (
      unit_cost_before >= 0 AND unit_cost_before <= 999999999.99
      AND unit_cost_after >= 0 AND unit_cost_after <= 999999999.99
      AND unit_cost_before <> unit_cost_after
    ),
  CONSTRAINT product_cost_changes_source_check
    CHECK (change_source IN ('update_product_unit_cost', 'inventory_import')),
  CONSTRAINT product_cost_changes_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT product_cost_changes_idempotency_pair_check
    CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL)),
  CONSTRAINT product_cost_changes_fingerprint_check
    CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT product_cost_changes_rpc_key_check
    CHECK (
      (change_source = 'update_product_unit_cost' AND idempotency_key IS NOT NULL AND source_reference_id IS NULL)
      OR (change_source = 'inventory_import' AND idempotency_key IS NULL AND source_reference_id IS NOT NULL)
    ),
  -- Surrounding whitespace and invisible characters do not count towards the
  -- length. Same patterns as update_product_unit_cost(); keep them identical.
  CONSTRAINT product_cost_changes_rpc_reason_check
    CHECK (
      change_source <> 'update_product_unit_cost'
      OR (
        reason IS NOT NULL
        AND pg_catalog.char_length(
          pg_catalog.regexp_replace(
            pg_catalog.regexp_replace(
              reason,
              '[\u0001-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0]',
              '', 'g'
            ),
            '^[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+|[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$',
            '', 'g'
          )
        ) BETWEEN 5 AND 300
      )
    )
);

ALTER TABLE public.product_cost_changes OWNER TO postgres;

CREATE UNIQUE INDEX idx_product_cost_changes_business_idempotency
  ON public.product_cost_changes (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- A batch may change several products, but each SKU appears once per batch.
CREATE UNIQUE INDEX idx_product_cost_changes_import_product
  ON public.product_cost_changes (source_reference_id, product_id)
  WHERE change_source = 'inventory_import';

CREATE INDEX idx_product_cost_changes_source
  ON public.product_cost_changes (change_source, source_reference_id)
  WHERE source_reference_id IS NOT NULL;

CREATE INDEX idx_product_cost_changes_business_created
  ON public.product_cost_changes (business_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Append-only protection, RLS and explicit grants for both tables
-- -----------------------------------------------------------------------------
CREATE TRIGGER trg_prevent_import_batch_mutation
  BEFORE UPDATE OR DELETE ON public.inventory_import_batches
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_import_batch_truncate
  BEFORE TRUNCATE ON public.inventory_import_batches
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();

CREATE TRIGGER trg_prevent_cost_change_mutation
  BEFORE UPDATE OR DELETE ON public.product_cost_changes
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_cost_change_truncate
  BEFORE TRUNCATE ON public.product_cost_changes
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();

ALTER TABLE public.inventory_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_cost_changes ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_import_batches_select_own
  ON public.inventory_import_batches
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY product_cost_changes_select_own
  ON public.product_cost_changes
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

-- Remove default privileges (MAINTAIN/REFERENCES/TRIGGER/TRUNCATE etc.), then
-- grant read-only access. Writes happen only inside postgres-owned functions.
REVOKE ALL ON TABLE public.inventory_import_batches FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.product_cost_changes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.inventory_import_batches TO authenticated, service_role;
GRANT SELECT ON TABLE public.product_cost_changes TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Private writer and two-way deferred cost-history validation
-- -----------------------------------------------------------------------------
-- The trusted administrative boundary includes arbitrary postgres-owned code.
-- No caller-controlled session setting is used to authorise or label a write.
-- Public RPCs validate, lock, update cost, then call this single private writer.
CREATE FUNCTION public.write_product_cost_change(
  p_business_id uuid, p_product_id uuid, p_before numeric, p_after numeric,
  p_revision_before bigint, p_revision_after bigint, p_source text,
  p_source_reference_id uuid, p_reason text, p_idempotency_key uuid,
  p_request_fingerprint text, p_created_by uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Private cost writer requires the trusted database identity.' USING ERRCODE = '42501';
  END IF;
  IF p_before IS NULL OR p_after IS NULL OR p_before = p_after
     OR NOT (p_before BETWEEN 0 AND 999999999.99 AND p_after BETWEEN 0 AND 999999999.99)
     OR p_before <> pg_catalog.round(p_before, 2) OR p_after <> pg_catalog.round(p_after, 2)
     OR NOT EXISTS (
       SELECT 1 FROM public.products AS p
       WHERE p.id = p_product_id AND p.business_id = p_business_id
         AND p.unit_cost = p_after AND p.cost_revision = p_revision_after
     ) THEN
    RAISE EXCEPTION 'Cost history must match a genuine stored cost transition.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.product_cost_changes (
    business_id, product_id, unit_cost_before, unit_cost_after,
    cost_revision_before, cost_revision_after, change_source, source_reference_id,
    reason, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    p_business_id, p_product_id, p_before, p_after,
    p_revision_before, p_revision_after, p_source, p_source_reference_id,
    p_reason, p_idempotency_key, p_request_fingerprint, p_created_by
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
ALTER FUNCTION public.write_product_cost_change(uuid,uuid,numeric,numeric,bigint,bigint,text,uuid,text,uuid,text,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.write_product_cost_change(uuid,uuid,numeric,numeric,bigint,bigint,text,uuid,text,uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Product -> history: validate the exact OLD/NEW transition, not just the
-- product's latest revision (several changes can occur in one transaction).
CREATE FUNCTION public.check_product_cost_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.product_cost_changes AS c
    WHERE c.product_id = NEW.id AND c.business_id = NEW.business_id
      AND c.cost_revision_before = OLD.cost_revision AND c.cost_revision_after = NEW.cost_revision
      AND c.unit_cost_before = OLD.unit_cost AND c.unit_cost_after = NEW.unit_cost
  ) THEN
    RAISE EXCEPTION 'Product cost transition lacks its exact audit entry.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.check_product_cost_transition() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_product_cost_transition() FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER products_cost_transition_logged
  AFTER UPDATE ON public.products
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.unit_cost IS DISTINCT FROM NEW.unit_cost OR OLD.cost_revision IS DISTINCT FROM NEW.cost_revision)
  EXECUTE FUNCTION public.check_product_cost_transition();

-- History -> product: no future revisions, no gaps, exact chain and current
-- cost agreement. Every cost-changing import is tied to its persisted batch.
CREATE FUNCTION public.check_cost_change_revision_reached()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_revision bigint;
  v_cost numeric;
BEGIN
  SELECT p.cost_revision, p.unit_cost INTO v_revision, v_cost
  FROM public.products AS p WHERE p.id = NEW.product_id AND p.business_id = NEW.business_id;
  IF NOT FOUND OR v_revision < NEW.cost_revision_after
     OR (v_revision = NEW.cost_revision_after AND v_cost IS DISTINCT FROM NEW.unit_cost_after)
     OR (NEW.cost_revision_before > 1 AND NOT EXISTS (
       SELECT 1 FROM public.product_cost_changes AS c
       WHERE c.product_id = NEW.product_id AND c.cost_revision_after = NEW.cost_revision_before
         AND c.unit_cost_after = NEW.unit_cost_before
     ))
     OR (v_revision > NEW.cost_revision_after AND NOT EXISTS (
       SELECT 1 FROM public.product_cost_changes AS c
       WHERE c.product_id = NEW.product_id AND c.cost_revision_before = NEW.cost_revision_after
         AND c.unit_cost_before = NEW.unit_cost_after
     ))
     OR (NEW.change_source = 'inventory_import' AND NOT EXISTS (
       SELECT 1 FROM public.inventory_import_batches AS b
       WHERE b.id = NEW.source_reference_id AND b.business_id = NEW.business_id
     )) THEN
    RAISE EXCEPTION 'Cost history has no matching revision, cost chain or source batch.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.check_cost_change_revision_reached() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_cost_change_revision_reached()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER product_cost_changes_revision_reached
  AFTER INSERT ON public.product_cost_changes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.check_cost_change_revision_reached();

-- Only new import movements are checked. Historical references from before
-- batch auditing are retained as-is; do not invent old batch headers.
CREATE FUNCTION public.check_import_movement_batch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_import_batches AS b
    WHERE b.id = NEW.reference_id AND b.business_id = NEW.business_id
  ) THEN
    RAISE EXCEPTION 'Import movement requires a matching persisted batch.'
      USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.check_import_movement_batch() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_import_movement_batch() FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER inventory_import_movement_batch_exists
  AFTER INSERT ON public.inventory_movements
  DEFERRABLE INITIALLY IMMEDIATE
  FOR EACH ROW WHEN (NEW.reference_type = 'inventory_import_batch')
  EXECUTE FUNCTION public.check_import_movement_batch();

-- -----------------------------------------------------------------------------
-- 5. adjust_inventory_stock_v2 (idempotent; same rules as the legacy RPC)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products (UPDATE)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.adjust_inventory_stock_v2(
  p_idempotency_key uuid,
  p_product_id uuid,
  p_quantity_delta numeric,
  p_movement_type text,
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
  v_now timestamptz := pg_catalog.now();
  v_business_id uuid;
  v_product public.products%ROWTYPE;
  v_existing public.inventory_movements%ROWTYPE;
  v_new_stock numeric;
  v_movement_id uuid;
  v_clean_note text;
  v_constraint text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.'
      USING ERRCODE = '22023';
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

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.business_id
  INTO v_business_id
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
  WHERE p.id = p_product_id
    AND p.business_id = v_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Idempotency: checked while holding the product lock, so a concurrent
  -- retry of the same request waits and then replays. The unique index
  -- idx_inventory_movements_business_idempotency is the final backstop.
  SELECT m.*
  INTO v_existing
  FROM public.inventory_movements AS m
  WHERE m.business_id = v_business_id
    AND m.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.product_id <> p_product_id
       OR v_existing.quantity_delta <> p_quantity_delta
       OR v_existing.movement_type <> p_movement_type
       OR v_existing.note IS DISTINCT FROM v_clean_note THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different stock adjustment.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'product_id', v_existing.product_id,
      'movement_id', v_existing.id,
      'stock_before', v_existing.stock_before,
      'stock_after', v_existing.stock_after,
      'replayed', true
    );
  END IF;

  v_new_stock := v_product.current_stock + p_quantity_delta;
  IF NOT (v_new_stock >= 0 AND v_new_stock <= 999999999.999) THEN
    RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.'
      USING ERRCODE = '22023';
  END IF;

  -- Same product-side effects as the legacy adjust_inventory_stock().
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

  BEGIN
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_snapshot,
      note, created_by, idempotency_key
    )
    VALUES (
      v_product.business_id, v_product.id, p_movement_type, p_quantity_delta,
      v_product.current_stock, v_new_stock, v_product.unit_cost,
      v_clean_note, v_uid, p_idempotency_key
    )
    RETURNING id INTO v_movement_id;
  EXCEPTION WHEN unique_violation THEN
    -- Same key used at the same moment for another product. Raising here undoes
    -- the whole call.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'idx_inventory_movements_business_idempotency' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different stock adjustment.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  RETURN pg_catalog.jsonb_build_object(
    'product_id', v_product.id,
    'movement_id', v_movement_id,
    'stock_before', v_product.current_stock,
    'stock_after', v_new_stock,
    'replayed', false
  );
END;
$$;

ALTER FUNCTION public.adjust_inventory_stock_v2(uuid, uuid, numeric, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.adjust_inventory_stock_v2(uuid, uuid, numeric, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock_v2(uuid, uuid, numeric, text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. import_inventory_batch_v2 (idempotent wrapper; import logic unchanged)
-- Lock order: profiles (SHARE) -> businesses (UPDATE) -> products, as the
-- legacy import. The business lock serialises retries of the same key.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.import_inventory_batch_v2(
  p_business_id uuid,
  p_idempotency_key uuid,
  p_items jsonb,
  p_existing_policy text DEFAULT 'skip',
  p_is_sample_data boolean DEFAULT false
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
  v_sample boolean := COALESCE(p_is_sample_data, false);
  v_fingerprint text;
  v_existing public.inventory_import_batches%ROWTYPE;
  v_result jsonb;
  v_batch_id uuid;
  v_change jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_existing_policy IS NULL OR p_existing_policy NOT IN ('skip', 'overwrite') THEN
    RAISE EXCEPTION 'existing_policy must be either skip or overwrite.'
      USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'p_items must be a JSON array.'
      USING ERRCODE = '22023';
  END IF;

  -- SHA-256 of the canonical jsonb text of the full request.
  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'business_id', p_business_id,
          'existing_policy', p_existing_policy,
          'is_sample_data', v_sample,
          'items', p_items
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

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

  SELECT ib.*
  INTO v_existing
  FROM public.inventory_import_batches AS ib
  WHERE ib.business_id = p_business_id
    AND ib.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different import.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'batch_id', v_existing.id,
      'added_count', v_existing.added_count,
      'updated_count', v_existing.updated_count,
      'skipped_count', v_existing.skipped_count,
      'replayed', true
    );
  END IF;

  -- The private import helper returns exact transitions. Its only public
  -- entry point is V2; persist the batch before writing linked cost history.
  SET CONSTRAINTS public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached,
    public.inventory_import_movement_batch_exists DEFERRED;
  v_result := public.import_inventory_batch(p_business_id, p_items, p_existing_policy, v_sample);

  v_batch_id := (v_result ->> 'batch_id')::uuid;

  INSERT INTO public.inventory_import_batches (
    id, business_id, idempotency_key, request_fingerprint, existing_policy,
    is_sample_data, item_count, added_count, updated_count, skipped_count,
    created_by
  )
  VALUES (
    v_batch_id, p_business_id, p_idempotency_key, v_fingerprint, p_existing_policy,
    v_sample, pg_catalog.jsonb_array_length(p_items),
    (v_result ->> 'added_count')::integer,
    (v_result ->> 'updated_count')::integer,
    (v_result ->> 'skipped_count')::integer,
    v_uid
  );

  FOR v_change IN SELECT value FROM pg_catalog.jsonb_array_elements(v_result->'cost_changes')
  LOOP
    PERFORM public.write_product_cost_change(
      p_business_id, (v_change->>'product_id')::uuid,
      (v_change->>'unit_cost_before')::numeric, (v_change->>'unit_cost_after')::numeric,
      (v_change->>'cost_revision_before')::bigint, (v_change->>'cost_revision_after')::bigint,
      'inventory_import', v_batch_id, NULL, NULL, NULL, v_uid
    );
  END LOOP;

  SET CONSTRAINTS public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached,
    public.inventory_import_movement_batch_exists IMMEDIATE;
  RETURN (v_result - 'cost_changes') || pg_catalog.jsonb_build_object('replayed', false);
END;
$$;

ALTER FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. update_product_unit_cost (idempotent; records reason + history row)
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products (UPDATE)
-- Changes future cost only; sale_items / movement snapshots are never touched.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.update_product_unit_cost(
  p_product_id uuid,
  p_idempotency_key uuid,
  p_new_unit_cost numeric,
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
  v_product public.products%ROWTYPE;
  v_existing public.product_cost_changes%ROWTYPE;
  v_reason text;
  v_visible_reason text;
  v_cost numeric(12,2);
  v_fingerprint text;
  v_revision bigint;
  v_change_id uuid;
  v_constraint text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'p_product_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_new_unit_cost IS NULL
    OR NOT (p_new_unit_cost >= 0 AND p_new_unit_cost <= 999999999.99) THEN
    RAISE EXCEPTION 'p_new_unit_cost must be between 0 and 999999999.99.'
      USING ERRCODE = '22023';
  END IF;

  IF p_new_unit_cost <> pg_catalog.round(p_new_unit_cost, 2) THEN
    RAISE EXCEPTION 'p_new_unit_cost supports at most 2 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  v_cost := p_new_unit_cost::numeric(12,2);

  -- The stored reason is trimmed at both ends only. Invisible characters inside
  -- it are kept (some languages and emoji need them) but do not count towards
  -- the 5-character minimum, so a blank-looking reason is refused.
  v_reason := pg_catalog.regexp_replace(
    COALESCE(p_reason, ''),
    '^[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+|[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$',
    '', 'g'
  );
  v_visible_reason := pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
      v_reason,
      '[\u0001-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0]',
      '', 'g'
    ),
    '^[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+|[[:space:]\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$',
    '', 'g'
  );
  IF pg_catalog.char_length(v_visible_reason) < 5
     OR pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'A cost change reason of 5 to 300 characters is required.'
      USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'product_id', p_product_id,
          'new_unit_cost', v_cost,
          'reason', v_reason
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.business_id
  INTO v_business_id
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
  WHERE p.id = p_product_id
    AND p.business_id = v_business_id
  FOR UPDATE;

  -- Ownership was checked above and the locked business row cannot change; this
  -- covers a product that is no longer there.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT c.*
  INTO v_existing
  FROM public.product_cost_changes AS c
  WHERE c.business_id = v_business_id
    AND c.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different cost change.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'product_id', v_existing.product_id,
      'cost_change_id', v_existing.id,
      'old_unit_cost', v_existing.unit_cost_before,
      'new_unit_cost', v_existing.unit_cost_after,
      'cost_revision', v_existing.cost_revision_after,
      'replayed', true
    );
  END IF;

  IF v_product.unit_cost = v_cost THEN
    RAISE EXCEPTION 'The new unit cost equals the current unit cost.'
      USING ERRCODE = '22023', HINT = 'cost_unchanged';
  END IF;

  -- Write cost first, then its exact audit row under the same product lock.
  -- Restore deferred mode for repeated RPC calls in a single transaction.
  SET CONSTRAINTS public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached DEFERRED;

  BEGIN
    UPDATE public.products SET unit_cost = v_cost
    WHERE id = v_product.id RETURNING cost_revision INTO v_revision;
    IF v_revision IS DISTINCT FROM v_product.cost_revision + 1 THEN
      RAISE EXCEPTION 'The cost change could not be recorded. Nothing was saved.' USING ERRCODE = 'P0001';
    END IF;
    v_change_id := public.write_product_cost_change(
      v_business_id, v_product.id, v_product.unit_cost, v_cost,
      v_product.cost_revision, v_revision, 'update_product_unit_cost', NULL,
      v_reason, p_idempotency_key, v_fingerprint, v_uid
    );
  EXCEPTION WHEN unique_violation THEN
    -- Same key used at the same moment for another product. Raising here undoes
    -- the whole call.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'idx_product_cost_changes_business_idempotency' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different cost change.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  SET CONSTRAINTS public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached IMMEDIATE;

  RETURN pg_catalog.jsonb_build_object(
    'product_id', v_product.id,
    'cost_change_id', v_change_id,
    'old_unit_cost', v_product.unit_cost,
    'new_unit_cost', v_cost,
    'cost_revision', v_revision,
    'replayed', false
  );
END;
$$;

ALTER FUNCTION public.update_product_unit_cost(uuid, uuid, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_product_unit_cost(uuid, uuid, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_product_unit_cost(uuid, uuid, numeric, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. Reorder lifecycle: queue, amend, order or cancel
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> reorder_queue_items
-- (UPDATE) -> products (UPDATE), as in receive_reorder_item().
--   - queue_reorder_item has no reorder row yet, so it locks only the product.
--     It may still wait for the unique index of queued reorders. That cannot
--     deadlock: a transaction that changes a queued reorder never waits for its
--     product, and two queue calls for one product take turns on the product.
--   - amend and transition change nothing about the product and do not lock it;
--     a reorder of an archived product must stay cancellable.
-- Each function returns the saved row. amend and transition return NULL when the
-- reorder no longer has the expected status. The rules in the table's trigger
-- protect_reorder_queue_columns() still apply to every write.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.queue_reorder_item(
  p_business_id uuid,
  p_product_id uuid,
  p_suggested_quantity numeric,
  p_note text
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
  v_product_active boolean;
  v_clean_note text;
  v_reorder public.reorder_queue_items%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'p_business_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'p_product_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_suggested_quantity IS NOT NULL
    AND NOT (p_suggested_quantity > 0 AND p_suggested_quantity <= 999999999.999) THEN
    RAISE EXCEPTION 'p_suggested_quantity must be a finite positive number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_suggested_quantity <> pg_catalog.round(p_suggested_quantity, 3) THEN
    RAISE EXCEPTION 'p_suggested_quantity supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Reorder note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Locked, so that the product cannot be archived before the reorder is saved.
  SELECT p.is_active
  INTO v_product_active
  FROM public.products AS p
  WHERE p.id = p_product_id
    AND p.business_id = p_business_id
  FOR UPDATE OF p;

  IF NOT FOUND OR v_product_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cannot queue reorder for an inactive or missing product.'
      USING ERRCODE = '23503';
  END IF;

  -- A second queued reorder of the same product fails with 23505 from
  -- idx_reorder_active_per_product, exactly as the direct INSERT did.
  INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note)
  VALUES (p_business_id, p_product_id, p_suggested_quantity, v_clean_note)
  RETURNING * INTO v_reorder;

  RETURN pg_catalog.to_jsonb(v_reorder);
END;
$$;

ALTER FUNCTION public.queue_reorder_item(uuid, uuid, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_reorder_item(uuid, uuid, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.queue_reorder_item(uuid, uuid, numeric, text) TO authenticated;

CREATE FUNCTION public.amend_reorder_item(
  p_business_id uuid,
  p_reorder_id uuid,
  p_expected_status text,
  p_suggested_quantity numeric,
  p_note text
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
  v_clean_note text;
  v_reorder public.reorder_queue_items%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'p_business_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_reorder_id IS NULL THEN
    RAISE EXCEPTION 'p_reorder_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_expected_status IS NULL OR p_expected_status NOT IN ('queued', 'ordered') THEN
    RAISE EXCEPTION 'p_expected_status must be queued or ordered.'
      USING ERRCODE = '22023';
  END IF;

  IF p_suggested_quantity IS NOT NULL
    AND NOT (p_suggested_quantity > 0 AND p_suggested_quantity <= 999999999.999) THEN
    RAISE EXCEPTION 'p_suggested_quantity must be a finite positive number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_suggested_quantity <> pg_catalog.round(p_suggested_quantity, 3) THEN
    RAISE EXCEPTION 'p_suggested_quantity supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Reorder note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.*
  INTO v_reorder
  FROM public.reorder_queue_items AS r
  WHERE r.id = p_reorder_id
    AND r.business_id = p_business_id
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Changed by someone else in the meantime: nothing is saved, and NULL tells
  -- the caller to show the current state.
  IF v_reorder.status <> p_expected_status THEN
    RETURN NULL;
  END IF;

  UPDATE public.reorder_queue_items
  SET suggested_quantity = p_suggested_quantity,
      note = v_clean_note
  WHERE id = v_reorder.id
  RETURNING * INTO v_reorder;

  RETURN pg_catalog.to_jsonb(v_reorder);
END;
$$;

ALTER FUNCTION public.amend_reorder_item(uuid, uuid, text, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.amend_reorder_item(uuid, uuid, text, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.amend_reorder_item(uuid, uuid, text, numeric, text) TO authenticated;

CREATE FUNCTION public.transition_reorder_item(
  p_business_id uuid,
  p_reorder_id uuid,
  p_expected_status text,
  p_next_status text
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
  v_reorder public.reorder_queue_items%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'p_business_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_reorder_id IS NULL THEN
    RAISE EXCEPTION 'p_reorder_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_expected_status IS NULL OR p_expected_status NOT IN ('queued', 'ordered') THEN
    RAISE EXCEPTION 'p_expected_status must be queued or ordered.'
      USING ERRCODE = '22023';
  END IF;

  -- This function runs as postgres, so the trigger alone would accept 'received'.
  IF p_next_status = 'received' THEN
    RAISE EXCEPTION 'Reorder items can only be marked received through receive_reorder_item.'
      USING ERRCODE = '42501';
  END IF;

  IF p_next_status IS NULL
    OR NOT ((p_expected_status = 'queued' AND p_next_status IN ('ordered', 'cancelled'))
         OR (p_expected_status = 'ordered' AND p_next_status = 'cancelled')) THEN
    RAISE EXCEPTION 'Invalid reorder status transition from % to %.', p_expected_status, COALESCE(p_next_status, '<NULL>')
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.*
  INTO v_reorder
  FROM public.reorder_queue_items AS r
  WHERE r.id = p_reorder_id
    AND r.business_id = p_business_id
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Changed by someone else in the meantime: nothing is saved, and NULL tells
  -- the caller to show the current state.
  IF v_reorder.status <> p_expected_status THEN
    RETURN NULL;
  END IF;

  UPDATE public.reorder_queue_items
  SET status = p_next_status
  WHERE id = v_reorder.id
  RETURNING * INTO v_reorder;

  RETURN pg_catalog.to_jsonb(v_reorder);
END;
$$;

ALTER FUNCTION public.transition_reorder_item(uuid, uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.transition_reorder_item(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.transition_reorder_item(uuid, uuid, text, text) TO authenticated;

-- Direct writes end here. The application keeps reading its own rows through RLS;
-- the INSERT and UPDATE policies of 002 stay, but no application role can use them.
REVOKE ALL ON TABLE public.reorder_queue_items FROM PUBLIC, anon, authenticated, service_role;
REVOKE INSERT (business_id, product_id, suggested_quantity, note),
  UPDATE (status, suggested_quantity, note)
  ON public.reorder_queue_items FROM authenticated;
GRANT SELECT ON TABLE public.reorder_queue_items TO authenticated, service_role;

-- Fail closed if deployment-specific role inheritance or default privileges
-- defeat the intended application boundary. This is not a defence against
-- arbitrary postgres-owned code.
DO $post$
DECLARE
  v_role text;
  v_table text;
  v_function text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF pg_catalog.has_column_privilege(v_role, 'public.products', 'unit_cost', 'INSERT, UPDATE')
       OR pg_catalog.has_column_privilege(v_role, 'public.products', 'cost_revision', 'INSERT, UPDATE')
       OR pg_catalog.has_column_privilege(v_role, 'public.products', 'cost_updated_at', 'INSERT, UPDATE')
       OR pg_catalog.has_table_privilege(v_role, 'public.products', 'TRIGGER')
       OR pg_catalog.has_table_privilege(v_role, 'public.inventory_movements', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
       OR pg_catalog.has_table_privilege(v_role, 'public.reorder_queue_items', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
       OR pg_catalog.has_any_column_privilege(v_role, 'public.reorder_queue_items', 'INSERT, UPDATE')
       OR pg_catalog.has_table_privilege(v_role, 'public.product_cost_changes', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
       OR pg_catalog.has_table_privilege(v_role, 'public.inventory_import_batches', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
       OR pg_catalog.has_function_privilege(v_role, 'public.import_inventory_batch(uuid,jsonb,text,boolean)', 'EXECUTE')
       OR pg_catalog.has_function_privilege(v_role, 'public.write_product_cost_change(uuid,uuid,numeric,numeric,bigint,bigint,text,uuid,text,uuid,text,uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION '014: unexpected effective mutation privileges for role %.', v_role
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['public.businesses', 'public.products', 'public.reorder_queue_items',
    'public.inventory_movements', 'public.inventory_import_batches', 'public.product_cost_changes'] LOOP
    IF pg_catalog.has_table_privilege('service_role', v_table, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR pg_catalog.has_any_column_privilege('service_role', v_table, 'INSERT, UPDATE, REFERENCES') THEN
      RAISE EXCEPTION '014: unexpected effective service_role write privileges on %.', v_table
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
  FOREACH v_function IN ARRAY ARRAY['public.queue_reorder_item(uuid,uuid,numeric,text)',
    'public.amend_reorder_item(uuid,uuid,text,numeric,text)', 'public.transition_reorder_item(uuid,uuid,text,text)'] LOOP
    IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
       OR pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION '014: unexpected execution privileges on %.', v_function USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF pg_catalog.has_function_privilege('service_role', 'public.update_product_unit_cost(uuid,uuid,numeric,text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.import_inventory_batch_v2(uuid,uuid,jsonb,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION '014: service_role has unexpected public cost RPC execution.' USING ERRCODE = '42501';
  END IF;
END
$post$;

COMMIT;
