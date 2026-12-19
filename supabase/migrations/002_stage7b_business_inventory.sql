-- =============================================================================
-- Migration: 002_stage7b_business_inventory.sql
-- Stage 7B: Core Business Profile, Inventory Ledger, Audit Movements & Reorder Queue
--
-- Prerequisites:
--   - Stage 0 auth migration (public.profiles table with immutable role) exists.
--   - Intended to be executed in Supabase PostgreSQL (PG 15+) as role `postgres`.
--
-- Scope:
--   - public.businesses (MVP 1:1 active business per retailer)
--   - public.products (SKU catalog with stock/aging column protection)
--   - public.inventory_movements (immutable append-only stock audit ledger)
--   - public.reorder_queue_items (low-stock reorder queue)
--   - public.v_products_with_aging (security_invoker = true view)
--   - Ownership helpers, RLS policies, column-level GRANTs, and atomic stock RPCs
-- =============================================================================
BEGIN;

REVOKE CREATE ON SCHEMA public
FROM PUBLIC, anon, authenticated;

-- Existing migration code continues below...
-- -----------------------------------------------------------------------------
-- 1. Ownership & Role Helper Functions (SECURITY DEFINER, fixed search_path)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM public.profiles AS p
  WHERE p.id = auth.uid();
$$;

ALTER FUNCTION public.current_user_role() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_retailer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(public.current_user_role() = 'retailer', false);
$$;

ALTER FUNCTION public.is_retailer() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_retailer() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_retailer() TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Businesses Table (One active business per retailer in MVP)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.businesses (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_user_id uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  store_name text NOT NULL,
  legal_name text NOT NULL,
  owner_name text NOT NULL,
  business_category text NOT NULL,
  enterprise_stage text NOT NULL DEFAULT 'existing_unit',
  city text NOT NULL,
  state text NOT NULL,
  annual_turnover_band text NOT NULL DEFAULT 'under_40l',
  nic_code text,
  udyam_registered boolean NOT NULL DEFAULT false,
  fssai_applicable boolean NOT NULL DEFAULT false,
  contact_email text,
  contact_phone text,
  default_reorder_threshold integer NOT NULL DEFAULT 15,
  dead_stock_min_days integer NOT NULL DEFAULT 60,
  healthy_bar_multiplier integer NOT NULL DEFAULT 4,
  is_active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT businesses_store_name_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(store_name)) BETWEEN 2 AND 160),
  CONSTRAINT businesses_legal_name_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(legal_name)) BETWEEN 2 AND 200),
  CONSTRAINT businesses_owner_name_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(owner_name)) BETWEEN 2 AND 160),
  CONSTRAINT businesses_category_check
    CHECK (business_category IN ('fmcg_kirana', 'pharmacy_wellness', 'electronics', 'apparel', 'food_cold_chain', 'other')),
  CONSTRAINT businesses_stage_check
    CHECK (enterprise_stage IN ('new_venture', 'existing_unit')),
  CONSTRAINT businesses_city_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(city)) BETWEEN 2 AND 100),
  CONSTRAINT businesses_state_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(state)) BETWEEN 2 AND 100),
  CONSTRAINT businesses_turnover_band_check
    CHECK (annual_turnover_band IN ('under_40l', '40l_to_1cr', '1cr_to_5cr', 'above_5cr')),
  CONSTRAINT businesses_nic_code_check
    CHECK (nic_code IS NULL OR nic_code ~ '^[0-9]{2,5}$'),
  CONSTRAINT businesses_contact_email_len_check
    CHECK (contact_email IS NULL OR pg_catalog.char_length(pg_catalog.btrim(contact_email)) <= 254),
  CONSTRAINT businesses_contact_phone_len_check
    CHECK (contact_phone IS NULL OR pg_catalog.char_length(pg_catalog.btrim(contact_phone)) <= 24),
  CONSTRAINT businesses_reorder_threshold_check
    CHECK (default_reorder_threshold BETWEEN 0 AND 100000),
  CONSTRAINT businesses_dead_stock_days_check
    CHECK (dead_stock_min_days BETWEEN 1 AND 3650),
  CONSTRAINT businesses_healthy_multiplier_check
    CHECK (healthy_bar_multiplier BETWEEN 1 AND 20),
  CONSTRAINT businesses_archive_state_check
    CHECK ((is_active = true AND archived_at IS NULL) OR (is_active = false))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_businesses_active_owner_unique
  ON public.businesses (owner_user_id)
  WHERE owner_user_id IS NOT NULL
    AND is_active = true;
    
CREATE OR REPLACE FUNCTION public.is_business_owner(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    auth.uid() IS NOT NULL
    AND public.is_retailer()
    AND EXISTS (
      SELECT 1
      FROM public.businesses AS b
      WHERE b.id = p_business_id
        AND b.owner_user_id = auth.uid()
        AND b.is_active = true
    ),
    false
  );
$$;

ALTER FUNCTION public.is_business_owner(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_business_owner(uuid) TO authenticated;

-- SECURITY INVOKER so CURRENT_USER reflects the calling role vs postgres RPC/trigger.
CREATE OR REPLACE FUNCTION public.protect_business_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.store_name := pg_catalog.btrim(NEW.store_name);
  NEW.legal_name := pg_catalog.btrim(NEW.legal_name);
  NEW.owner_name := pg_catalog.btrim(NEW.owner_name);
  NEW.city := pg_catalog.btrim(NEW.city);
  NEW.state := pg_catalog.btrim(NEW.state);
  NEW.nic_code := NULLIF(pg_catalog.btrim(COALESCE(NEW.nic_code, '')), '');
  NEW.contact_email := NULLIF(pg_catalog.btrim(COALESCE(NEW.contact_email, '')), '');
  NEW.contact_phone := NULLIF(pg_catalog.btrim(COALESCE(NEW.contact_phone, '')), '');

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();

    IF CURRENT_USER <> 'postgres' THEN
      IF NEW.owner_user_id IS NULL OR NEW.owner_user_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'owner_user_id must match authenticated user.'
          USING ERRCODE = '42501';
      END IF;
      NEW.is_active := true;
      NEW.archived_at := NULL;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Immutable business identifiers cannot be modified.'
        USING ERRCODE = '42501';
    END IF;

    IF CURRENT_USER <> 'postgres' THEN
      IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
        OR NEW.is_active IS DISTINCT FROM OLD.is_active
        OR NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
        RAISE EXCEPTION 'System-managed business ownership and archival fields cannot be modified.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_business_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_business_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_business_columns ON public.businesses;
CREATE TRIGGER trg_protect_business_columns
  BEFORE INSERT OR UPDATE ON public.businesses
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_business_columns();

-- Runs as postgres BEFORE DELETE on public.profiles to archive & scrub PII
-- without requiring client archival privileges or deleting movement history.
CREATE OR REPLACE FUNCTION public.archive_business_on_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.businesses
  SET
    owner_user_id = NULL,
    is_active = false,
    archived_at = COALESCE(archived_at, pg_catalog.now()),
    store_name = 'Archived Store',
    legal_name = 'Archived Business',
    owner_name = 'Archived Owner',
    contact_email = NULL,
    contact_phone = NULL,
    updated_at = pg_catalog.now()
  WHERE owner_user_id = OLD.id;

  RETURN OLD;
END;
$$;

ALTER FUNCTION public.archive_business_on_profile_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.archive_business_on_profile_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_archive_business_on_profile_delete ON public.profiles;
CREATE TRIGGER trg_archive_business_on_profile_delete
  BEFORE DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.archive_business_on_profile_delete();

-- -----------------------------------------------------------------------------
-- 3. Products Table (Strict Stock & Aging Column Protection)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  sku text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  unit_label text NOT NULL DEFAULT 'units',
  unit_cost numeric(12,2) NOT NULL,
  selling_price numeric(12,2) NOT NULL,
  current_stock numeric(12,3) NOT NULL DEFAULT 0,
  reorder_threshold integer,
  last_sold_at timestamptz,
  imported_unsold_days integer,
  imported_aging_recorded_at timestamptz,
  baseline_stock_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  recovery_tip text,
  is_sample_data boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT products_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT products_sku_normalized_check
    CHECK (
      pg_catalog.char_length(pg_catalog.btrim(sku)) BETWEEN 1 AND 64
      AND sku = pg_catalog.upper(pg_catalog.btrim(sku))
    ),
  CONSTRAINT products_name_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(product_name)) BETWEEN 1 AND 200),
  CONSTRAINT products_category_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(category)) BETWEEN 1 AND 80),
  CONSTRAINT products_unit_label_len_check
    CHECK (pg_catalog.char_length(pg_catalog.btrim(unit_label)) BETWEEN 1 AND 32),
  CONSTRAINT products_unit_cost_non_negative_check
    CHECK (unit_cost >= 0 AND unit_cost <= 999999999.99),
  CONSTRAINT products_selling_price_non_negative_check
    CHECK (selling_price >= 0 AND selling_price <= 999999999.99),
  CONSTRAINT products_current_stock_non_negative_check
    CHECK (current_stock >= 0 AND current_stock <= 999999999.999),
  CONSTRAINT products_reorder_threshold_check
    CHECK (reorder_threshold IS NULL OR (reorder_threshold BETWEEN 0 AND 100000)),
  CONSTRAINT products_imported_unsold_days_check
    CHECK (imported_unsold_days IS NULL OR (imported_unsold_days BETWEEN 0 AND 36500)),
  CONSTRAINT products_imported_aging_pair_check
    CHECK ((imported_unsold_days IS NULL) = (imported_aging_recorded_at IS NULL)),
  CONSTRAINT products_recovery_tip_len_check
    CHECK (recovery_tip IS NULL OR pg_catalog.char_length(recovery_tip) <= 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_business_sku_ci
  ON public.products (business_id, pg_catalog.lower(sku));

CREATE INDEX IF NOT EXISTS idx_products_business_active_category
  ON public.products (business_id, is_active, category);

CREATE INDEX IF NOT EXISTS idx_products_business_last_sold
  ON public.products (business_id, last_sold_at);

CREATE INDEX IF NOT EXISTS idx_products_business_name
  ON public.products (business_id, product_name);

-- SECURITY INVOKER so CURRENT_USER is 'authenticated' on direct PostgREST calls
-- and 'postgres' only inside postgres-owned SECURITY DEFINER RPCs.
CREATE OR REPLACE FUNCTION public.protect_product_stock_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.sku := pg_catalog.upper(pg_catalog.btrim(COALESCE(NEW.sku, '')));
  NEW.product_name := pg_catalog.btrim(COALESCE(NEW.product_name, ''));
  NEW.category := pg_catalog.btrim(COALESCE(NEW.category, ''));
  NEW.unit_label := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(NEW.unit_label, '')), ''), 'units');
  NEW.recovery_tip := NULLIF(pg_catalog.btrim(COALESCE(NEW.recovery_tip, '')), '');

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := pg_catalog.now();
    NEW.updated_at := pg_catalog.now();

    IF CURRENT_USER <> 'postgres' THEN
      IF NEW.current_stock <> 0 THEN
        RAISE EXCEPTION 'Direct stock initialization is not allowed; use stock RPCs.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.last_sold_at IS NOT NULL
        OR NEW.imported_unsold_days IS NOT NULL
        OR NEW.imported_aging_recorded_at IS NOT NULL THEN
        RAISE EXCEPTION 'Sales history and imported aging fields cannot be set directly.'
          USING ERRCODE = '42501';
      END IF;

      NEW.baseline_stock_at := pg_catalog.now();
      NEW.is_sample_data := false;
    ELSE
      NEW.baseline_stock_at := COALESCE(NEW.baseline_stock_at, pg_catalog.now());
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.business_id IS DISTINCT FROM OLD.business_id
      OR NEW.sku IS DISTINCT FROM OLD.sku
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Immutable product identifiers (id, business_id, sku, created_at) cannot be modified.'
        USING ERRCODE = '42501';
    END IF;

    IF CURRENT_USER <> 'postgres' THEN
      IF NEW.current_stock IS DISTINCT FROM OLD.current_stock
        OR NEW.last_sold_at IS DISTINCT FROM OLD.last_sold_at
        OR NEW.imported_unsold_days IS DISTINCT FROM OLD.imported_unsold_days
        OR NEW.imported_aging_recorded_at IS DISTINCT FROM OLD.imported_aging_recorded_at
        OR NEW.baseline_stock_at IS DISTINCT FROM OLD.baseline_stock_at
        OR NEW.is_sample_data IS DISTINCT FROM OLD.is_sample_data THEN
        RAISE EXCEPTION 'Protected stock and aging fields can only be modified by trusted database functions.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_product_stock_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_product_stock_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_product_stock_columns ON public.products;
CREATE TRIGGER trg_protect_product_stock_columns
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_product_stock_columns();

-- -----------------------------------------------------------------------------
-- 4. Inventory Movements Table (Strict Append-Only Audit Ledger)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL,
  movement_type text NOT NULL,
  quantity_delta numeric(12,3) NOT NULL,
  stock_before numeric(12,3) NOT NULL,
  stock_after numeric(12,3) NOT NULL,
  unit_cost_snapshot numeric(12,2) NOT NULL,
  reference_id uuid,
  note text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT inventory_movements_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT inventory_movements_type_check
    CHECK (movement_type IN ('initial_import', 'import_overwrite', 'restock', 'manual_adjustment', 'sale', 'return', 'shrinkage')),
  CONSTRAINT inventory_movements_delta_nonzero_check
    CHECK (quantity_delta <> 0 AND quantity_delta BETWEEN -999999999.999 AND 999999999.999),
  CONSTRAINT inventory_movements_stock_before_non_negative_check
    CHECK (stock_before >= 0 AND stock_before <= 999999999.999),
  CONSTRAINT inventory_movements_stock_after_non_negative_check
    CHECK (stock_after >= 0 AND stock_after <= 999999999.999),
  CONSTRAINT inventory_movements_balance_math_check
    CHECK (stock_after = stock_before + quantity_delta),
  CONSTRAINT inventory_movements_unit_cost_non_negative_check
    CHECK (unit_cost_snapshot >= 0 AND unit_cost_snapshot <= 999999999.99),
  CONSTRAINT inventory_movements_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 500)
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_business_created
  ON public.inventory_movements (business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_created
  ON public.inventory_movements (product_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_movement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'inventory_movements is strictly append-only; updates and deletes are forbidden.'
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.prevent_movement_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_movement_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_movement_mutation ON public.inventory_movements;
CREATE TRIGGER trg_prevent_movement_mutation
  BEFORE UPDATE OR DELETE ON public.inventory_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_movement_mutation();

-- -----------------------------------------------------------------------------
-- 5. Reorder Queue Items Table
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.reorder_queue_items (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL,
  suggested_quantity numeric(12,3),
  status text NOT NULL DEFAULT 'queued',
  note text,
  queued_by uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT reorder_queue_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT reorder_queue_suggested_qty_check
    CHECK (suggested_quantity IS NULL OR (suggested_quantity > 0 AND suggested_quantity <= 999999999.999)),
  CONSTRAINT reorder_queue_status_check
    CHECK (status IN ('queued', 'ordered', 'received', 'cancelled')),
  CONSTRAINT reorder_queue_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reorder_active_per_product
  ON public.reorder_queue_items (business_id, product_id)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_reorder_business_status
  ON public.reorder_queue_items (business_id, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.protect_reorder_queue_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_is_active boolean;
BEGIN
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
END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_reorder_queue_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_reorder_queue_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_reorder_queue_columns ON public.reorder_queue_items;
CREATE TRIGGER trg_protect_reorder_queue_columns
  BEFORE INSERT OR UPDATE ON public.reorder_queue_items
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_reorder_queue_columns();

-- -----------------------------------------------------------------------------
-- 6. Explicit Table Privileges (REVOKE first, minimum column-level GRANTs)
-- -----------------------------------------------------------------------------

REVOKE ALL ON TABLE public.businesses FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.businesses TO service_role;
GRANT SELECT ON TABLE public.businesses TO authenticated;
GRANT INSERT (
  owner_user_id,
  store_name,
  legal_name,
  owner_name,
  business_category,
  enterprise_stage,
  city,
  state,
  annual_turnover_band,
  nic_code,
  udyam_registered,
  fssai_applicable,
  contact_email,
  contact_phone,
  default_reorder_threshold,
  dead_stock_min_days,
  healthy_bar_multiplier
) ON TABLE public.businesses TO authenticated;
GRANT UPDATE (
  store_name,
  legal_name,
  owner_name,
  business_category,
  enterprise_stage,
  city,
  state,
  annual_turnover_band,
  nic_code,
  udyam_registered,
  fssai_applicable,
  contact_email,
  contact_phone,
  default_reorder_threshold,
  dead_stock_min_days,
  healthy_bar_multiplier
) ON TABLE public.businesses TO authenticated;

REVOKE ALL ON TABLE public.products FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.products TO service_role;
GRANT SELECT ON TABLE public.products TO authenticated;
GRANT INSERT (
  business_id,
  sku,
  product_name,
  category,
  unit_label,
  unit_cost,
  selling_price,
  reorder_threshold,
  recovery_tip,
  is_active
) ON TABLE public.products TO authenticated;
GRANT UPDATE (
  product_name,
  category,
  unit_label,
  unit_cost,
  selling_price,
  reorder_threshold,
  recovery_tip,
  is_active
) ON TABLE public.products TO authenticated;

REVOKE ALL ON TABLE public.inventory_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.inventory_movements TO service_role;
GRANT SELECT ON TABLE public.inventory_movements TO authenticated;

REVOKE ALL ON TABLE public.reorder_queue_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.reorder_queue_items TO service_role;
GRANT SELECT ON TABLE public.reorder_queue_items TO authenticated;
GRANT INSERT (
  business_id,
  product_id,
  suggested_quantity,
  note
) ON TABLE public.reorder_queue_items TO authenticated;
GRANT UPDATE (
  status,
  suggested_quantity,
  note
) ON TABLE public.reorder_queue_items TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. Row Level Security Policies (No anon/public access; strict role checks)
-- -----------------------------------------------------------------------------

ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reorder_queue_items ENABLE ROW LEVEL SECURITY;

-- businesses
DROP POLICY IF EXISTS businesses_select_own ON public.businesses;
CREATE POLICY businesses_select_own
  ON public.businesses
  FOR SELECT
  TO authenticated
  USING (
    public.is_retailer()
    AND owner_user_id = auth.uid()
    AND is_active = true
  );

DROP POLICY IF EXISTS businesses_insert_own ON public.businesses;
CREATE POLICY businesses_insert_own
  ON public.businesses
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_retailer()
    AND owner_user_id = auth.uid()
    AND is_active = true
    AND archived_at IS NULL
  );

DROP POLICY IF EXISTS businesses_update_own ON public.businesses;
CREATE POLICY businesses_update_own
  ON public.businesses
  FOR UPDATE
  TO authenticated
  USING (
    public.is_retailer()
    AND owner_user_id = auth.uid()
    AND is_active = true
  )
  WITH CHECK (
    public.is_retailer()
    AND owner_user_id = auth.uid()
    AND is_active = true
  );

-- products
DROP POLICY IF EXISTS products_select_own ON public.products;
CREATE POLICY products_select_own
  ON public.products
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

DROP POLICY IF EXISTS products_insert_own ON public.products;
CREATE POLICY products_insert_own
  ON public.products
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_owner(business_id));

DROP POLICY IF EXISTS products_update_own ON public.products;
CREATE POLICY products_update_own
  ON public.products
  FOR UPDATE
  TO authenticated
  USING (public.is_business_owner(business_id))
  WITH CHECK (public.is_business_owner(business_id));

-- inventory_movements (read-only for owning retailer; writes via RPCs only)
DROP POLICY IF EXISTS inventory_movements_select_own ON public.inventory_movements;
CREATE POLICY inventory_movements_select_own
  ON public.inventory_movements
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

-- reorder_queue_items
DROP POLICY IF EXISTS reorder_queue_select_own ON public.reorder_queue_items;
CREATE POLICY reorder_queue_select_own
  ON public.reorder_queue_items
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

DROP POLICY IF EXISTS reorder_queue_insert_own ON public.reorder_queue_items;
CREATE POLICY reorder_queue_insert_own
  ON public.reorder_queue_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_business_owner(business_id)
    AND queued_by = auth.uid()
    AND status = 'queued'
  );

DROP POLICY IF EXISTS reorder_queue_update_own ON public.reorder_queue_items;
CREATE POLICY reorder_queue_update_own
  ON public.reorder_queue_items
  FOR UPDATE
  TO authenticated
  USING (public.is_business_owner(business_id))
  WITH CHECK (public.is_business_owner(business_id));

-- -----------------------------------------------------------------------------
-- 8. Security-Invoker Inventory Aging View (PG 15+)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_products_with_aging
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.business_id,
  p.sku,
  p.product_name,
  p.category,
  p.unit_label,
  p.unit_cost,
  p.selling_price,
  p.current_stock,
  p.reorder_threshold,
  p.last_sold_at,
  p.imported_unsold_days,
  p.imported_aging_recorded_at,
  p.baseline_stock_at,
  p.recovery_tip,
  p.is_sample_data,
  p.is_active,
  p.created_at,
  p.updated_at,
  CASE
    WHEN p.last_sold_at IS NOT NULL THEN 'verified_sale'
    WHEN p.imported_unsold_days IS NOT NULL AND p.imported_aging_recorded_at IS NOT NULL THEN 'imported_estimate'
    ELSE 'stock_baseline'
  END AS aging_source,
  CASE
    WHEN p.last_sold_at IS NOT NULL THEN
      GREATEST(
        0,
        pg_catalog.floor(EXTRACT(EPOCH FROM (pg_catalog.now() - p.last_sold_at)) / 86400)::integer
      )
    WHEN p.imported_unsold_days IS NOT NULL AND p.imported_aging_recorded_at IS NOT NULL THEN
      p.imported_unsold_days + GREATEST(
        0,
        pg_catalog.floor(EXTRACT(EPOCH FROM (pg_catalog.now() - p.imported_aging_recorded_at)) / 86400)::integer
      )
    ELSE
      GREATEST(
        0,
        pg_catalog.floor(EXTRACT(EPOCH FROM (pg_catalog.now() - p.baseline_stock_at)) / 86400)::integer
      )
  END AS effective_unsold_days
FROM public.products AS p;

REVOKE ALL ON TABLE public.v_products_with_aging FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.v_products_with_aging TO authenticated;
GRANT SELECT ON TABLE public.v_products_with_aging TO service_role;

-- -----------------------------------------------------------------------------
-- 9. Trusted Stock Management RPCs (SECURITY DEFINER, postgres-owned)
-- -----------------------------------------------------------------------------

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
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := pg_catalog.now();
  v_batch_id uuid := pg_catalog.gen_random_uuid();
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

  -- Lock target business first (strict hierarchy: businesses -> products by sku)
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

  -- Pre-lock matching existing products in deterministic SKU order
  PERFORM 1
  FROM public.products AS p
  WHERE p.business_id = p_business_id
    AND pg_catalog.lower(p.sku) IN (
      SELECT pg_catalog.lower(pg_catalog.btrim(COALESCE(t.elem->>'sku', '')))
      FROM pg_catalog.jsonb_array_elements(p_items) AS t(elem)
    )
  ORDER BY p.sku ASC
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
      WHERE id = v_existing.id;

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
    'skipped_count', v_skipped_count
  );
END;
$$;

ALTER FUNCTION public.import_inventory_batch(uuid, jsonb, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.import_inventory_batch(uuid, jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_inventory_batch(uuid, jsonb, text, boolean) TO authenticated;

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
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := pg_catalog.now();
  v_product public.products%ROWTYPE;
  v_new_stock numeric(12,3);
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

ALTER FUNCTION public.adjust_inventory_stock(uuid, numeric, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.adjust_inventory_stock(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock(uuid, numeric, text, text) TO authenticated;

COMMIT;
