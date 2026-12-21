-- =============================================================================
-- Migration: 014_stage3a_import_batches_cost_rpcs.sql
-- Stage 3A (part 2 of 2): import-batch idempotency, product cost history and
-- the three approved RPCs.
--
-- Prerequisites:
--   - 013_stage3a_inventory_hardening.sql has been applied (columns
--     products.cost_revision / cost_updated_at, inventory_movements.
--     idempotency_key / movement_seq / reference_type, shared append-only
--     guard public.prevent_movement_mutation()).
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Scope (Phase 3A only):
--   1. public.inventory_import_batches  (one row per idempotent import)
--   2. public.product_cost_changes      (append-only unit_cost history)
--   3. Audit trigger: every products.unit_cost change writes one history row
--   4. public.adjust_inventory_stock_v2(...)   idempotent stock adjustment
--   5. public.import_inventory_batch_v2(...)   idempotent wrapper around the
--      unchanged legacy import_inventory_batch(...)
--   6. public.update_product_unit_cost(...)    idempotent cost change w/ reason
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

  IF pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL
     OR pg_catalog.to_regclass('public.product_cost_changes') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('adjust_inventory_stock_v2', 'import_inventory_batch_v2',
                           'update_product_unit_cost', 'log_product_cost_change')
     ) THEN
    RAISE EXCEPTION '014: one or more Phase 3A objects already exist; refusing to re-apply.'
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
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL,
  cost_revision bigint NOT NULL,
  old_unit_cost numeric(12,2) NOT NULL,
  new_unit_cost numeric(12,2) NOT NULL,
  change_source text NOT NULL,
  reason text,
  idempotency_key uuid,
  request_fingerprint text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT product_cost_changes_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT product_cost_changes_revision_unique UNIQUE (product_id, cost_revision),
  CONSTRAINT product_cost_changes_revision_check CHECK (cost_revision >= 1),
  CONSTRAINT product_cost_changes_cost_range_check
    CHECK (
      old_unit_cost >= 0 AND old_unit_cost <= 999999999.99
      AND new_unit_cost >= 0 AND new_unit_cost <= 999999999.99
      AND old_unit_cost <> new_unit_cost
    ),
  CONSTRAINT product_cost_changes_source_check
    CHECK (change_source IN ('update_product_unit_cost', 'inventory_import', 'direct_update', 'trusted_function')),
  CONSTRAINT product_cost_changes_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT product_cost_changes_idempotency_pair_check
    CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL)),
  CONSTRAINT product_cost_changes_fingerprint_check
    CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT product_cost_changes_rpc_key_check
    CHECK (change_source <> 'update_product_unit_cost' OR idempotency_key IS NOT NULL)
);

ALTER TABLE public.product_cost_changes OWNER TO postgres;

CREATE UNIQUE INDEX idx_product_cost_changes_business_idempotency
  ON public.product_cost_changes (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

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
-- 4. Cost-change audit trigger (every unit_cost change => one history row)
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER so direct product edits by `authenticated` can append the
-- audit row without any INSERT grant. The real actor is captured by the
-- SECURITY INVOKER BEFORE trigger from 013 (ri.cost_change_actor).
-- update_product_unit_cost() writes its own richer row and suppresses this one.
CREATE FUNCTION public.log_product_cost_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source text;
BEGIN
  IF COALESCE(pg_catalog.current_setting('ri.cost_change_logged_by_caller', true), '') = 'on' THEN
    RETURN NULL;
  END IF;

  IF COALESCE(pg_catalog.current_setting('ri.cost_change_actor', true), '') = 'postgres' THEN
    v_source := COALESCE(NULLIF(pg_catalog.current_setting('ri.cost_change_source', true), ''), 'trusted_function');
    IF v_source NOT IN ('inventory_import', 'trusted_function') THEN
      v_source := 'trusted_function';
    END IF;
  ELSE
    v_source := 'direct_update';
  END IF;

  INSERT INTO public.product_cost_changes (
    business_id, product_id, cost_revision, old_unit_cost, new_unit_cost,
    change_source, created_by
  )
  VALUES (
    NEW.business_id, NEW.id, NEW.cost_revision, OLD.unit_cost, NEW.unit_cost,
    v_source, auth.uid()
  );

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.log_product_cost_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.log_product_cost_change()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_log_product_cost_change
  AFTER UPDATE OF unit_cost ON public.products
  FOR EACH ROW
  WHEN (OLD.unit_cost IS DISTINCT FROM NEW.unit_cost)
  EXECUTE FUNCTION public.log_product_cost_change();

-- -----------------------------------------------------------------------------
-- 5. adjust_inventory_stock_v2 (idempotent; same rules as the legacy RPC)
-- Lock order: profiles (KEY SHARE) -> businesses (SHARE) -> products (UPDATE)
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
  v_new_stock numeric(12,3);
  v_movement_id uuid;
  v_clean_note text;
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

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR KEY SHARE;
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
-- Lock order: profiles (KEY SHARE) -> businesses (UPDATE) -> products, as the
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

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR KEY SHARE;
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

  -- Label cost changes made by overwrite rows (consumed by the audit trigger).
  PERFORM pg_catalog.set_config('ri.cost_change_source', 'inventory_import', true);

  -- All validation, locking, product writes and movements stay in the legacy
  -- function (re-locking the same business row in this transaction is a no-op).
  v_result := public.import_inventory_batch(p_business_id, p_items, p_existing_policy, v_sample);

  PERFORM pg_catalog.set_config('ri.cost_change_source', '', true);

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

  RETURN v_result || pg_catalog.jsonb_build_object('replayed', false);
END;
$$;

ALTER FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_inventory_batch_v2(uuid, uuid, jsonb, text, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. update_product_unit_cost (idempotent; records reason + history row)
-- Lock order: profiles (KEY SHARE) -> businesses (SHARE) -> products (UPDATE)
-- Changes future cost only; sale_items / movement snapshots are never touched.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.update_product_unit_cost(
  p_idempotency_key uuid,
  p_product_id uuid,
  p_new_unit_cost numeric,
  p_reason text DEFAULT NULL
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
  v_cost numeric(12,2);
  v_fingerprint text;
  v_revision bigint;
  v_change_id uuid;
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

  v_reason := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  IF v_reason IS NOT NULL AND pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Cost change reason must be 300 characters or fewer.'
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

  PERFORM 1 FROM public.profiles AS pr WHERE pr.id = v_uid FOR KEY SHARE;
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
      'old_unit_cost', v_existing.old_unit_cost,
      'new_unit_cost', v_existing.new_unit_cost,
      'cost_revision', v_existing.cost_revision,
      'replayed', true
    );
  END IF;

  IF v_product.unit_cost = v_cost THEN
    RAISE EXCEPTION 'The new unit cost equals the current unit cost.'
      USING ERRCODE = '22023', HINT = 'cost_unchanged';
  END IF;

  -- Suppress the generic audit row; this function writes the full row below.
  -- AFTER ROW triggers fire at the end of the UPDATE statement, before reset.
  PERFORM pg_catalog.set_config('ri.cost_change_logged_by_caller', 'on', true);

  UPDATE public.products
  SET unit_cost = v_cost
  WHERE id = v_product.id
  RETURNING cost_revision INTO v_revision;

  PERFORM pg_catalog.set_config('ri.cost_change_logged_by_caller', '', true);

  INSERT INTO public.product_cost_changes (
    business_id, product_id, cost_revision, old_unit_cost, new_unit_cost,
    change_source, reason, idempotency_key, request_fingerprint, created_by
  )
  VALUES (
    v_business_id, v_product.id, v_revision, v_product.unit_cost, v_cost,
    'update_product_unit_cost', v_reason, p_idempotency_key, v_fingerprint, v_uid
  )
  RETURNING id INTO v_change_id;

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

COMMIT;
