-- =============================================================================
-- Migration: 013_stage3a_inventory_hardening.sql
-- Stage 3A (part 1 of 2): existing-inventory hardening + approved new columns.
--
-- Prerequisites (verified read-only on the test project, Stage 3A v4 report):
--   - Stage 0 (public.profiles) and migrations 002, 003, 004 are installed.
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
--   5. Stage 9 lock_timeout convention on the three legacy stock RPCs
--      (configuration only; bodies and signatures unchanged).
--
-- Out of scope: receipt columns on reorder_queue_items (migration 015),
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
-- Constant default => no table rewrite and no row triggers fire.
ALTER TABLE public.products
  ADD COLUMN cost_revision bigint NOT NULL DEFAULT 0,
  ADD COLUMN cost_updated_at timestamptz;

ALTER TABLE public.products
  ADD CONSTRAINT products_cost_revision_check CHECK (cost_revision >= 0);

-- SECURITY INVOKER: CURRENT_USER is the real caller ('authenticated',
-- 'service_role') on direct writes and 'postgres' inside trusted RPCs.
-- Nobody can set cost_revision / cost_updated_at directly: they are always
-- recomputed here. A cost changed and later restored still bumps the revision.
CREATE FUNCTION public.track_product_cost_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.cost_revision := 0;
    NEW.cost_updated_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.unit_cost IS DISTINCT FROM OLD.unit_cost THEN
    NEW.cost_revision := OLD.cost_revision + 1;
    NEW.cost_updated_at := pg_catalog.now();
    -- Records who changed the cost for the 014 audit trigger (transaction-local).
    PERFORM pg_catalog.set_config('ri.cost_change_actor', CURRENT_USER::text, true);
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

CREATE SEQUENCE public.inventory_movements_movement_seq_seq
  AS bigint
  OWNED BY public.inventory_movements.movement_seq;

ALTER SEQUENCE public.inventory_movements_movement_seq_seq OWNER TO postgres;

SELECT pg_catalog.setval(
  'public.inventory_movements_movement_seq_seq',
  COALESCE((SELECT pg_catalog.max(m.movement_seq) FROM public.inventory_movements AS m), 0) + 1,
  false
);

REVOKE ALL ON SEQUENCE public.inventory_movements_movement_seq_seq
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.inventory_movements
  ALTER COLUMN movement_seq SET NOT NULL;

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
-- (CURRENT_USER = 'postgres') may append. This blocks the retained
-- service_role INSERT grant from bypassing the stock RPCs.
-- Every trusted function locks the product row (FOR UPDATE, or inserts it in
-- the same transaction) BEFORE inserting the movement, so movement_seq for a
-- given product is allocated in lock order. Callers cannot supply movement_seq.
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

  NEW.movement_seq := pg_catalog.nextval('public.inventory_movements_movement_seq_seq'::regclass);

  IF NEW.reference_type IS NULL AND NEW.reference_id IS NOT NULL THEN
    NEW.reference_type := CASE
      WHEN NEW.movement_type = 'sale' THEN 'sale'
      WHEN NEW.movement_type IN ('initial_import', 'import_overwrite') THEN 'inventory_import_batch'
      ELSE NULL
    END;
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
-- 5. Stage 9 lock_timeout convention for legacy stock RPCs (config only)
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.adjust_inventory_stock(uuid, numeric, text, text) SET lock_timeout = '5s';
ALTER FUNCTION public.import_inventory_batch(uuid, jsonb, text, boolean) SET lock_timeout = '5s';
ALTER FUNCTION public.receive_reorder_item(uuid, numeric, text) SET lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 6. Postconditions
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
END
$post$;

COMMIT;
