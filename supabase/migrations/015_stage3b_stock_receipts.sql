-- =============================================================================
-- Migration: 015_stage3b_stock_receipts.sql
-- Stage 3B: stock receipts and partial reorder receiving.
--
-- STATUS: LOCAL DRAFT. No installation or PostgreSQL run is recorded in this
-- project. Needs its own database tests and an explicit approval first.
--
-- Prerequisites:
--   - Migrations 002-004, 013 and 014 are installed. Stage 10 migrations 005-012
--     are not needed.
--   - Intended to run in Supabase PostgreSQL 17 as role `postgres`.
--
-- Scope:
--   1. inventory_movements.stock_receipt_id (which receipt a movement belongs to)
--   2. reorder_queue_items.received_quantity (how much has arrived so far)
--   3. public.stock_receipts (append-only), linked both ways to its movement
--   4. Reorder guard: only receipts change received_quantity; the ordered
--      quantity is fixed once something has arrived
--   5. public.record_stock_receipt(...)      stock that was not on the reorder list
--   6. public.receive_reorder_item_v2(...)   full or partial receipt of a reorder
--   7. Legacy receive_reorder_item(...) now records its receipt through v2, so no
--      caller can receive a reorder without a receipt or beyond its quantity
--
-- The ordered quantity of a reorder is its existing suggested_quantity. The
-- remaining quantity is suggested_quantity - received_quantity; it is not stored.
--
-- Includes business/product classification, stock units, purchase conversions and
-- receipt-driven cost history. Manufacturing execution and BOM are out of scope.
-- Migrations 002-014 remain unchanged.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.product_cost_changes') IS NULL
     OR pg_catalog.to_regprocedure('public.update_product_unit_cost(uuid,uuid,numeric,text)') IS NULL
     OR pg_catalog.to_regprocedure('public.guard_inventory_movement_insert()') IS NULL
     OR pg_catalog.to_regprocedure('public.receive_reorder_item(uuid,numeric,text)') IS NULL THEN
    RAISE EXCEPTION '015: migrations 013 and 014 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.stock_receipts') IS NOT NULL
     OR pg_catalog.to_regclass('public.inventory_units') IS NOT NULL
     OR pg_catalog.to_regclass('public.product_purchase_units') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a WHERE NOT a.attisdropped AND
       ((a.attrelid = 'public.businesses'::regclass AND a.attname = 'business_model')
       OR (a.attrelid = 'public.products'::regclass AND a.attname IN ('product_classification', 'stock_unit_code', 'pos_eligible'))
       OR (a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname = 'received_quantity_known')))
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute AS a
       WHERE NOT a.attisdropped
         AND ((a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'stock_receipt_id')
           OR (a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname = 'received_quantity'))
     )
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('stock_receipt_result', 'save_stock_receipt',
                           'record_stock_receipt', 'receive_reorder_item_v2', 'receipt_stock_quantity',
                           'record_stock_receipt_internal', 'receive_reorder_item_v2_internal',
                           'guard_product_classification_unit', 'set_business_model', 'configure_inventory_product',
                           'define_product_purchase_unit', 'guard_sale_product_classification', 'check_receipt_cost_history')
     ) THEN
    RAISE EXCEPTION '015: one or more Stage 3B objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;


-- D01-D05. Existing labels remain the authoritative stock unit; exact catalogue
-- matches are metadata only. NULL code means legacy-unconfirmed, never a conversion.
CREATE TABLE public.inventory_units (
  code text PRIMARY KEY,
  dimension text NOT NULL CHECK (dimension IN ('count','mass','volume','length')),
  base_factor numeric(12,6) NOT NULL CHECK (base_factor > 0)
);
INSERT INTO public.inventory_units(code, dimension, base_factor) VALUES
 ('units','count',1), ('kg','mass',1000), ('g','mass',1),
 ('L','volume',1000), ('mL','volume',1),
 ('m','length',1000), ('cm','length',10), ('mm','length',1);
ALTER TABLE public.inventory_units OWNER TO postgres;
ALTER TABLE public.inventory_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_units_read ON public.inventory_units FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.inventory_units FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.inventory_units TO authenticated, service_role;

ALTER TABLE public.businesses ADD COLUMN business_model text NOT NULL DEFAULT 'trading'
  CHECK (business_model IN ('trading','manufacturing'));
-- New businesses may select their model at creation; subsequent changes use RPC.
GRANT INSERT (business_model) ON public.businesses TO authenticated;
ALTER TABLE public.products
  ADD COLUMN product_classification text NOT NULL DEFAULT 'trading_product'
    CHECK (product_classification IN ('raw_material','finished_good','trading_product')),
  ADD COLUMN stock_unit_code text GENERATED ALWAYS AS
    (CASE WHEN unit_label IN ('units','kg','g','L','mL','m','cm','mm') THEN unit_label ELSE NULL END) STORED
    REFERENCES public.inventory_units(code),
  ADD COLUMN pos_eligible boolean GENERATED ALWAYS AS
    (product_classification IN ('finished_good','trading_product')) STORED;

CREATE TABLE public.product_purchase_units (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  purchase_label text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(purchase_label)) BETWEEN 1 AND 32),
  standard_unit_code text REFERENCES public.inventory_units(code),
  stock_unit_label text NOT NULL,
  conversion_factor numeric(18,6) NOT NULL CHECK (conversion_factor > 0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  FOREIGN KEY (product_id,business_id) REFERENCES public.products(id,business_id) ON DELETE RESTRICT,
  UNIQUE (id,business_id,product_id,purchase_label,stock_unit_label,conversion_factor),
  UNIQUE (product_id,purchase_label,conversion_factor)
);
ALTER TABLE public.product_purchase_units OWNER TO postgres;
ALTER TABLE public.product_purchase_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY product_purchase_units_own ON public.product_purchase_units FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));
REVOKE ALL ON public.product_purchase_units FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.product_purchase_units TO authenticated, service_role;
CREATE TRIGGER trg_prevent_purchase_unit_mutation BEFORE UPDATE OR DELETE ON public.product_purchase_units
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_purchase_unit_truncate BEFORE TRUNCATE ON public.product_purchase_units
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();

-- Locking an existing product serializes with every stock-affecting operation.
-- Direct legacy label changes are refused after usage, including an opening balance.
CREATE FUNCTION public.guard_product_classification_unit()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.product_classification IS DISTINCT FROM OLD.product_classification
       OR NEW.unit_label IS DISTINCT FROM OLD.unit_label THEN
      IF CURRENT_USER <> 'postgres' THEN
        RAISE EXCEPTION 'Use configure_inventory_product to change classification or stock unit.' USING ERRCODE = '42501';
      END IF;
      IF OLD.current_stock <> 0 OR OLD.cost_revision <> 1
         OR EXISTS (SELECT 1 FROM public.inventory_movements m WHERE m.product_id = OLD.id)
         OR EXISTS (SELECT 1 FROM public.sale_items i WHERE i.product_id = OLD.id)
         OR EXISTS (SELECT 1 FROM public.reorder_queue_items r WHERE r.product_id = OLD.id)
         OR EXISTS (SELECT 1 FROM public.product_purchase_units u WHERE u.product_id = OLD.id) THEN
        RAISE EXCEPTION 'Stock unit and classification are fixed after product usage.' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;
  IF NEW.product_classification <> 'trading_product' AND NOT EXISTS (
      SELECT 1 FROM public.businesses b WHERE b.id = NEW.business_id AND b.business_model = 'manufacturing'
  ) THEN
    RAISE EXCEPTION 'Manufacturing product classifications require a manufacturing business.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.guard_product_classification_unit() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_product_classification_unit() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_stage3b_product_classification BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_product_classification_unit();

CREATE FUNCTION public.set_business_model(p_business_id uuid, p_business_model text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_uid uuid := auth.uid(); v_model text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501'; END IF;
  IF p_business_model IS NULL OR p_business_model NOT IN ('trading','manufacturing') THEN
    RAISE EXCEPTION 'Invalid business model.' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=v_uid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found.' USING ERRCODE='42501'; END IF;
  SELECT business_model INTO v_model FROM public.businesses
    WHERE id=p_business_id AND owner_user_id=v_uid AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE='42501'; END IF;
  -- Used manufacturing SKUs cannot be reclassified or removed, so their
  -- existence prevents a downgrade. Unused manufacturing SKUs must first be
  -- explicitly reclassified; ordinary trading history is preserved.
  IF v_model='manufacturing' AND p_business_model='trading' AND EXISTS (
      SELECT 1 FROM public.products WHERE business_id=p_business_id AND product_classification <> 'trading_product'
  ) THEN
    RAISE EXCEPTION 'Manufacturing classification or history prevents downgrade.' USING ERRCODE='22023'; END IF;
  UPDATE public.businesses SET business_model=p_business_model WHERE id=p_business_id;
  RETURN pg_catalog.jsonb_build_object('business_model',p_business_model);
END;
$$;
ALTER FUNCTION public.set_business_model(uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_business_model(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_business_model(uuid,text) TO authenticated;

CREATE FUNCTION public.configure_inventory_product(p_product_id uuid, p_classification text, p_stock_unit_label text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_uid uuid := auth.uid(); v_business uuid; v_product public.products%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501'; END IF;
  IF p_classification IS NULL OR p_classification NOT IN ('trading_product','raw_material','finished_good')
     OR p_stock_unit_label IS NULL OR pg_catalog.char_length(pg_catalog.btrim(p_stock_unit_label)) NOT BETWEEN 1 AND 32 THEN
    RAISE EXCEPTION 'Invalid classification or stock unit.' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=v_uid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found.' USING ERRCODE='42501'; END IF;
  SELECT b.id INTO v_business FROM public.businesses b JOIN public.products p ON p.business_id=b.id
    WHERE p.id=p_product_id AND b.owner_user_id=v_uid AND b.is_active FOR SHARE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found or access denied.' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_product FROM public.products WHERE id=p_product_id AND business_id=v_business FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found.' USING ERRCODE='42501'; END IF;
  UPDATE public.products SET product_classification=p_classification, unit_label=pg_catalog.btrim(p_stock_unit_label)
    WHERE id=p_product_id RETURNING * INTO v_product;
  RETURN pg_catalog.to_jsonb(v_product);
END;
$$;
ALTER FUNCTION public.configure_inventory_product(uuid,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.configure_inventory_product(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.configure_inventory_product(uuid,text,text) TO authenticated;

CREATE FUNCTION public.define_product_purchase_unit(p_product_id uuid, p_label text, p_standard_code text, p_factor numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_uid uuid := auth.uid(); v_business uuid; v_product public.products%ROWTYPE;
 v_from public.inventory_units%ROWTYPE; v_to public.inventory_units%ROWTYPE; v_id uuid; v_label text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501'; END IF;
  v_label := pg_catalog.btrim(p_label);
  IF v_label IS NULL OR pg_catalog.char_length(v_label) NOT BETWEEN 1 AND 32
     OR p_factor IS NULL OR NOT (p_factor > 0 AND p_factor <= 999999999.999999)
     OR p_factor <> pg_catalog.round(p_factor,6) THEN
    RAISE EXCEPTION 'Invalid purchase unit or conversion factor.' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=v_uid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found.' USING ERRCODE='42501'; END IF;
  SELECT b.id INTO v_business FROM public.businesses b JOIN public.products p ON p.business_id=b.id
    WHERE p.id=p_product_id AND b.owner_user_id=v_uid AND b.is_active FOR SHARE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found or access denied.' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_product FROM public.products WHERE id=p_product_id AND business_id=v_business FOR UPDATE;
  IF NOT FOUND OR NOT v_product.is_active THEN RAISE EXCEPTION 'Active product required.' USING ERRCODE='22023'; END IF;
  IF v_label = v_product.unit_label AND p_factor <> 1 THEN
    RAISE EXCEPTION 'The authoritative stock unit always has identity conversion.' USING ERRCODE='22023';
  END IF;
  IF p_standard_code IS NOT NULL THEN
    IF v_label <> p_standard_code THEN RAISE EXCEPTION 'Use the exact standard unit label.' USING ERRCODE='22023'; END IF;
    SELECT * INTO v_from FROM public.inventory_units WHERE code=p_standard_code;
    SELECT * INTO v_to FROM public.inventory_units WHERE code=v_product.stock_unit_code;
    IF v_from.code IS NULL OR v_to.code IS NULL OR v_from.dimension <> v_to.dimension
       OR p_factor * v_to.base_factor <> v_from.base_factor THEN
      RAISE EXCEPTION 'Standard conversions must be exact and dimensionally compatible.' USING ERRCODE='22023'; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.inventory_units WHERE code=v_label) THEN
    RAISE EXCEPTION 'Standard unit labels require a standard conversion.' USING ERRCODE='22023';
  END IF;
  -- Explicit SKU packaging definition, not a universal equivalence.
  INSERT INTO public.product_purchase_units(business_id,product_id,purchase_label,standard_unit_code,stock_unit_label,conversion_factor,created_by)
    VALUES(v_business,p_product_id,v_label,p_standard_code,v_product.unit_label,p_factor,v_uid)
    ON CONFLICT (product_id,purchase_label,conversion_factor) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.product_purchase_units WHERE product_id=p_product_id AND purchase_label=v_label
      AND conversion_factor=p_factor AND standard_unit_code IS NOT DISTINCT FROM p_standard_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase unit definition conflicts with an existing definition.' USING ERRCODE='22023'; END IF;
  END IF;
  RETURN v_id;
END;
$$;
ALTER FUNCTION public.define_product_purchase_unit(uuid,text,text,numeric) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.define_product_purchase_unit(uuid,text,text,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.define_product_purchase_unit(uuid,text,text,numeric) TO authenticated;

-- Every sale insertion path, including the unchanged Stage 9 checkout, checks
-- eligibility under the same product lock used by reclassification.
CREATE FUNCTION public.guard_sale_product_classification()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_type text;
BEGIN
  SELECT product_classification INTO v_type FROM public.products
    WHERE id=NEW.product_id AND business_id=NEW.business_id FOR UPDATE;
  IF NOT FOUND OR v_type NOT IN ('trading_product','finished_good') THEN
    RAISE EXCEPTION 'Raw materials cannot be sold through POS.' USING ERRCODE='22023', HINT='product_not_sellable';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.guard_sale_product_classification() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_sale_product_classification() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_sale_product_classification BEFORE INSERT ON public.sale_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_sale_product_classification();


-- Preserve audited import behavior; only new SKU classification is added.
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
        product_classification,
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
        COALESCE(v_rec.elem->>'productClassification', 'trading_product'),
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
      IF v_rec.elem ? 'productClassification' AND v_rec.elem->>'productClassification' IS DISTINCT FROM v_existing.product_classification THEN
        RAISE EXCEPTION 'Import cannot reclassify an existing SKU.' USING ERRCODE='22023';
      END IF;
      IF NOT (v_rec.elem ? 'unitLabel' OR v_rec.elem ? 'unit_label')
         OR NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'unitLabel',v_rec.elem->>'unit_label','')),'') IS NULL THEN
        v_unit_label := v_existing.unit_label;
      END IF;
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
  END AS effective_unsold_days,
  p.product_classification, p.stock_unit_code, p.pos_eligible
FROM public.products AS p;

-- -----------------------------------------------------------------------------
-- 1. inventory_movements: link to the receipt
-- -----------------------------------------------------------------------------
-- NULL for every movement that is not a receipt, and for every movement that
-- existed before this migration. No existing row is changed.
ALTER TABLE public.inventory_movements
  ADD COLUMN stock_receipt_id uuid;

ALTER TABLE public.inventory_movements
  -- One movement per receipt.
  ADD CONSTRAINT inventory_movements_stock_receipt_unique UNIQUE (stock_receipt_id),
  -- Target of the foreign key from stock_receipts (section 3).
  ADD CONSTRAINT inventory_movements_receipt_link_unique
    UNIQUE (id, stock_receipt_id, business_id, product_id, quantity_delta),
  ADD CONSTRAINT inventory_movements_stock_receipt_type_check
    CHECK (stock_receipt_id IS NULL OR (movement_type = 'restock' AND reference_type IS NOT DISTINCT FROM 'stock_receipt'
      AND reference_id IS NOT DISTINCT FROM stock_receipt_id)),
  ADD CONSTRAINT inventory_movements_receipt_reference_check CHECK
    (reference_type IS DISTINCT FROM 'stock_receipt' OR (stock_receipt_id IS NOT NULL AND reference_id IS NOT DISTINCT FROM stock_receipt_id));
ALTER TABLE public.inventory_movements DROP CONSTRAINT inventory_movements_reference_type_check,
  ADD CONSTRAINT inventory_movements_reference_type_check CHECK
    (reference_type IS NULL OR reference_type IN ('sale','inventory_import_batch','stock_receipt'));

-- -----------------------------------------------------------------------------
-- 2. reorder_queue_items: how much has arrived
-- -----------------------------------------------------------------------------
-- Counts receipts recorded since this migration. Reorders that were received
-- earlier keep 0, because their quantity was never stored on the reorder.
-- Constant default => no table rewrite and no row triggers fire.
ALTER TABLE public.reorder_queue_items
  ADD COLUMN received_quantity numeric(12,3) NOT NULL DEFAULT 0,
  ADD COLUMN received_quantity_known boolean GENERATED ALWAYS AS
    (status <> 'received' OR received_quantity > 0) STORED;

ALTER TABLE public.reorder_queue_items
  ADD CONSTRAINT reorder_queue_items_received_quantity_check
    CHECK (received_quantity >= 0
           AND (suggested_quantity IS NULL OR received_quantity <= suggested_quantity)),
  ADD CONSTRAINT reorder_queue_items_id_business_product_unique
    UNIQUE (id, business_id, product_id);

-- -----------------------------------------------------------------------------
-- 3. stock_receipts
-- -----------------------------------------------------------------------------
-- Each receipt has exactly one movement and they name each other. Neither row can
-- be updated later (both tables are append-only), so both ids are chosen first.
-- The receipt is written first, and its link to the movement is checked at COMMIT.
-- The movement comes second, so its link back is checked at once; deferring that
-- one too would add a check at COMMIT to every sale and stock change. Together the
-- links guarantee that the two rows name each other and agree on shop, product and
-- quantity. A receipt without its movement, or the reverse, cannot be committed.
CREATE TABLE public.stock_receipts (
  id uuid PRIMARY KEY,
  -- No direct FK to businesses, for the same reason as product_cost_changes (014).
  business_id uuid NOT NULL,
  product_id uuid NOT NULL,
  inventory_movement_id uuid NOT NULL,
  -- NULL for stock that was not on the reorder list.
  reorder_id uuid,
  quantity numeric(12,3) NOT NULL,
  -- received_quantity of the reorder just after this receipt.
  reorder_received_after numeric(12,3),
  -- The product's cost, and the revision of that cost, when the stock arrived.
  unit_cost_snapshot numeric(12,2) NOT NULL,
  cost_revision_snapshot bigint NOT NULL,
  purchase_unit_id uuid,
  purchase_unit_label text NOT NULL,
  stock_unit_label text NOT NULL,
  purchase_quantity numeric(12,3) NOT NULL,
  conversion_factor numeric(18,6) NOT NULL,
  purchase_unit_cost numeric(12,2),
  unit_cost_before numeric(12,2) NOT NULL,
  unit_cost_after numeric(12,2) NOT NULL,
  cost_revision_before bigint NOT NULL,
  cost_input_kind text NOT NULL CHECK (cost_input_kind IN ('purchase_price','legacy_unknown')),
  FOREIGN KEY (purchase_unit_id,business_id,product_id,purchase_unit_label,stock_unit_label,conversion_factor)
    REFERENCES public.product_purchase_units(id,business_id,product_id,purchase_label,stock_unit_label,conversion_factor) ON DELETE RESTRICT,
  CHECK (purchase_unit_id IS NOT NULL OR (conversion_factor=1 AND purchase_unit_label=stock_unit_label)),
  CHECK (purchase_quantity > 0 AND conversion_factor > 0 AND purchase_quantity * conversion_factor = quantity),
  CHECK (unit_cost_before >= 0 AND unit_cost_after >= 0 AND cost_revision_before >= 1
    AND cost_revision_snapshot = cost_revision_before + CASE WHEN unit_cost_before <> unit_cost_after THEN 1 ELSE 0 END),
  CHECK ((cost_input_kind='purchase_price' AND purchase_unit_cost IS NOT NULL AND purchase_unit_cost >= 0
      AND unit_cost_snapshot=pg_catalog.round(purchase_unit_cost / conversion_factor,2))
    OR (cost_input_kind='legacy_unknown' AND purchase_unit_cost IS NULL AND purchase_unit_id IS NULL
       AND conversion_factor=1 AND unit_cost_before=unit_cost_after AND unit_cost_before=unit_cost_snapshot)),
  note text,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT stock_receipts_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products (id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT stock_receipts_reorder_fk
    FOREIGN KEY (reorder_id, business_id, product_id)
    REFERENCES public.reorder_queue_items (id, business_id, product_id)
    ON DELETE RESTRICT,
  CONSTRAINT stock_receipts_movement_fk
    FOREIGN KEY (inventory_movement_id, id, business_id, product_id, quantity)
    REFERENCES public.inventory_movements (id, stock_receipt_id, business_id, product_id, quantity_delta)
    DEFERRABLE INITIALLY DEFERRED,

  -- Target of the foreign key from inventory_movements below.
  CONSTRAINT stock_receipts_movement_link_unique UNIQUE (id, inventory_movement_id),
  CONSTRAINT stock_receipts_idempotency_unique UNIQUE (business_id, idempotency_key),
  -- Two receipts can never bring the same reorder to the same total.
  CONSTRAINT stock_receipts_reorder_progress_unique UNIQUE (reorder_id, reorder_received_after),
  CONSTRAINT stock_receipts_quantity_check CHECK (quantity > 0 AND quantity <= 999999999.999),
  CONSTRAINT stock_receipts_reorder_progress_check
    CHECK ((reorder_id IS NULL) = (reorder_received_after IS NULL)
           AND (reorder_received_after IS NULL OR reorder_received_after >= quantity)),
  CONSTRAINT stock_receipts_cost_snapshot_check
    CHECK (unit_cost_snapshot >= 0 AND cost_revision_snapshot >= 1),
  CONSTRAINT stock_receipts_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  CONSTRAINT stock_receipts_fingerprint_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

ALTER TABLE public.stock_receipts OWNER TO postgres;

ALTER TABLE public.inventory_movements
  ADD CONSTRAINT inventory_movements_stock_receipt_fk
    FOREIGN KEY (stock_receipt_id, id)
    REFERENCES public.stock_receipts (id, inventory_movement_id)
    ON DELETE RESTRICT;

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
  ELSIF NEW.reference_type = 'stock_receipt' OR NEW.stock_receipt_id IS NOT NULL THEN
    IF NEW.movement_type <> 'restock' OR NEW.reference_type IS DISTINCT FROM 'stock_receipt'
       OR NEW.stock_receipt_id IS NULL OR NEW.reference_id IS DISTINCT FROM NEW.stock_receipt_id THEN
      RAISE EXCEPTION 'Receipt movement must use its canonical reference.' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_receipts s WHERE s.id=NEW.stock_receipt_id
        AND s.unit_cost_snapshot IS DISTINCT FROM NEW.unit_cost_snapshot) THEN
      RAISE EXCEPTION 'Receipt movement cost does not match its snapshot.' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.reference_type IN ('sale', 'inventory_import_batch') THEN
    RAISE EXCEPTION 'Movement source does not match the movement type.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE INDEX idx_stock_receipts_business_created
  ON public.stock_receipts (business_id, created_at DESC);
CREATE INDEX idx_stock_receipts_product_created
  ON public.stock_receipts (product_id, created_at DESC);

CREATE TRIGGER trg_prevent_stock_receipt_mutation
  BEFORE UPDATE OR DELETE ON public.stock_receipts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_movement_mutation();
CREATE TRIGGER trg_prevent_stock_receipt_truncate
  BEFORE TRUNCATE ON public.stock_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_movement_mutation();

ALTER TABLE public.stock_receipts ENABLE ROW LEVEL SECURITY;

CREATE POLICY stock_receipts_select_own
  ON public.stock_receipts
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

-- Read-only for everyone. Writes happen only inside postgres-owned functions.
REVOKE ALL ON TABLE public.stock_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.stock_receipts TO authenticated, service_role;


ALTER TABLE public.product_cost_changes
  DROP CONSTRAINT product_cost_changes_source_check,
  ADD CONSTRAINT product_cost_changes_source_check CHECK (change_source IN ('update_product_unit_cost','inventory_import','stock_receipt')),
  DROP CONSTRAINT product_cost_changes_rpc_key_check,
  ADD CONSTRAINT product_cost_changes_rpc_key_check CHECK (
    (change_source='update_product_unit_cost' AND idempotency_key IS NOT NULL AND source_reference_id IS NULL)
    OR (change_source IN ('inventory_import','stock_receipt') AND idempotency_key IS NULL AND source_reference_id IS NOT NULL));
CREATE UNIQUE INDEX idx_cost_change_stock_receipt ON public.product_cost_changes(source_reference_id)
  WHERE change_source='stock_receipt';

CREATE FUNCTION public.check_receipt_cost_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_receipt public.stock_receipts%ROWTYPE; v_id uuid; v_count bigint;
BEGIN
  IF TG_TABLE_NAME='product_cost_changes' THEN
    IF NEW.change_source <> 'stock_receipt' THEN RETURN NULL; END IF;
    v_id := NEW.source_reference_id;
  ELSE
    v_id := NEW.id;
  END IF;
  SELECT * INTO v_receipt FROM public.stock_receipts WHERE id=v_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt cost history has no receipt.' USING ERRCODE='23514'; END IF;
  SELECT pg_catalog.count(*) INTO v_count FROM public.product_cost_changes c
    WHERE c.change_source='stock_receipt' AND c.source_reference_id=v_id
      AND c.business_id=v_receipt.business_id AND c.product_id=v_receipt.product_id
      AND c.unit_cost_before=v_receipt.unit_cost_before AND c.unit_cost_after=v_receipt.unit_cost_after
      AND c.cost_revision_before=v_receipt.cost_revision_before AND c.cost_revision_after=v_receipt.cost_revision_snapshot;
  IF v_receipt.unit_cost_before <> v_receipt.unit_cost_after THEN
    IF v_count <> 1 THEN RAISE EXCEPTION 'Receipt lacks its exact cost transition.' USING ERRCODE='23514'; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.product_cost_changes c WHERE c.change_source='stock_receipt' AND c.source_reference_id=v_id) THEN
    RAISE EXCEPTION 'Unchanged receipt cost cannot have cost history.' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.check_receipt_cost_history() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_receipt_cost_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE CONSTRAINT TRIGGER receipt_cost_history_matches AFTER INSERT ON public.stock_receipts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_receipt_cost_history();
CREATE CONSTRAINT TRIGGER cost_history_receipt_matches AFTER INSERT ON public.product_cost_changes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_receipt_cost_history();

-- -----------------------------------------------------------------------------
-- 4. Reorder queue guard (body identical to 013 except the marked changes)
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
  -- Compare all other stored base columns explicitly: generated values in NEW
  -- are not available until after this BEFORE trigger.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.queued_by IS NOT NULL
       AND NEW.queued_by IS NULL
       AND ROW(
         NEW.id,
         NEW.business_id,
         NEW.product_id,
         NEW.suggested_quantity,
         NEW.status,
         NEW.note,
         NEW.created_at,
         NEW.updated_at,
         NEW.received_quantity
       ) IS NOT DISTINCT FROM ROW(
         OLD.id,
         OLD.business_id,
         OLD.product_id,
         OLD.suggested_quantity,
         OLD.status,
         OLD.note,
         OLD.created_at,
         OLD.updated_at,
         OLD.received_quantity
       ) THEN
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
    NEW.received_quantity := 0; -- [015 change 1]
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

    -- [015 change 2] Only the trusted receipt function (CURRENT_USER = postgres)
    -- may count stock as received, only on an ordered item, and never downwards.
    IF NEW.received_quantity IS DISTINCT FROM OLD.received_quantity
       AND (CURRENT_USER <> 'postgres'
            OR OLD.status <> 'ordered'
            OR NOT COALESCE(NEW.received_quantity > OLD.received_quantity, false)) THEN
      RAISE EXCEPTION 'The received quantity can only be changed by recording a stock receipt.'
        USING ERRCODE = '42501';
    END IF;

    -- [015 change 3] After the first delivery the ordered quantity is fixed.
    IF OLD.received_quantity > 0
       AND NEW.suggested_quantity IS DISTINCT FROM OLD.suggested_quantity THEN
      RAISE EXCEPTION 'The quantity cannot be changed after stock has been received. Cancel the rest of this reorder and queue a new one instead.'
        USING ERRCODE = '22023';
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

      -- [015 change 4] 'received' means that everything has arrived.
      IF NEW.status = 'received'
         AND (NEW.received_quantity <= 0
              OR NEW.received_quantity <> COALESCE(NEW.suggested_quantity, NEW.received_quantity)) THEN
        RAISE EXCEPTION 'A reorder item is received only when its whole quantity has arrived.'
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
REVOKE ALL ON FUNCTION public.protect_reorder_queue_columns()
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Private helpers. Nobody may call them directly; the postgres-owned RPCs
--    below run them as postgres after checking the caller and taking the locks.
-- -----------------------------------------------------------------------------
-- The answer for a receipt. A retry gets the same answer as the first request,
-- even if more stock has arrived since: the quantities are those of the receipt,
-- and a reorder's quantity cannot change after its first receipt.
CREATE FUNCTION public.stock_receipt_result(p_receipt_id uuid, p_replayed boolean)
RETURNS jsonb
LANGUAGE sql
VOLATILE -- a STABLE function might not see the rows that its caller just wrote
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'receipt_id', s.id,
    'movement_id', m.id,
    'product_id', s.product_id,
    'quantity', s.quantity,
    'unit_cost', s.unit_cost_snapshot,
    'cost_revision', s.cost_revision_snapshot,
    'unit_cost_before', s.unit_cost_before,
    'unit_cost_after', s.unit_cost_after,
    'cost_revision_before', s.cost_revision_before,
    'purchase_quantity', s.purchase_quantity,
    'purchase_unit_label', s.purchase_unit_label,
    'conversion_factor', s.conversion_factor,
    'purchase_unit_cost', s.purchase_unit_cost,
    'stock_before', m.stock_before,
    'stock_after', m.stock_after,
    'reorder_id', s.reorder_id,
    'ordered_quantity', q.suggested_quantity,
    'received_quantity', s.reorder_received_after,
    'remaining_quantity', COALESCE(q.suggested_quantity, s.reorder_received_after) - s.reorder_received_after,
    'status', CASE
      WHEN s.reorder_id IS NULL THEN NULL
      WHEN s.reorder_received_after = COALESCE(q.suggested_quantity, s.reorder_received_after) THEN 'received'
      ELSE 'ordered'
    END,
    'replayed', p_replayed
  )
  FROM public.stock_receipts AS s
  JOIN public.inventory_movements AS m ON m.id = s.inventory_movement_id
  LEFT JOIN public.reorder_queue_items AS q ON q.id = s.reorder_id
  WHERE s.id = p_receipt_id;
$$;

ALTER FUNCTION public.stock_receipt_result(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.stock_receipt_result(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;


CREATE FUNCTION public.receipt_stock_quantity(p_product public.products, p_purchase_unit_id uuid, p_purchase_quantity numeric)
RETURNS numeric LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_factor numeric := 1; v_quantity numeric;
BEGIN
  IF p_purchase_quantity IS NULL OR NOT (p_purchase_quantity > 0 AND p_purchase_quantity <= 999999999.999)
     OR p_purchase_quantity <> pg_catalog.round(p_purchase_quantity,3) THEN
    RAISE EXCEPTION 'Receipt quantity must be positive with at most 3 decimal places.' USING ERRCODE='22023';
  END IF;
  IF p_purchase_unit_id IS NOT NULL THEN
    SELECT conversion_factor INTO v_factor FROM public.product_purchase_units
      WHERE id=p_purchase_unit_id AND product_id=p_product.id AND business_id=p_product.business_id
        AND stock_unit_label=p_product.unit_label;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase unit not found for this product.' USING ERRCODE='22023'; END IF;
  END IF;
  v_quantity := p_purchase_quantity * v_factor;
  IF NOT (v_quantity > 0 AND v_quantity <= 999999999.999) OR v_quantity <> pg_catalog.round(v_quantity,3) THEN
    RAISE EXCEPTION 'Converted stock quantity is not exactly representable with 3 decimal places.' USING ERRCODE='22023';
  END IF;
  RETURN v_quantity;
END;
$$;
ALTER FUNCTION public.receipt_stock_quantity(public.products,uuid,numeric) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receipt_stock_quantity(public.products,uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Writes one receipt: the receipt, the new stock and the movement. The caller must
-- hold the product row lock and pass the product as read under that lock.
CREATE FUNCTION public.save_stock_receipt(
  p_product public.products,
  p_reorder_id uuid,
  p_reorder_received_after numeric,
  p_quantity numeric,
  p_note text,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_user_id uuid,
  p_purchase_quantity numeric,
  p_purchase_unit_id uuid,
  p_purchase_unit_cost numeric
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  -- Both ids are chosen first, so that each row can name the other.
  v_receipt_id uuid := pg_catalog.gen_random_uuid();
  v_movement_id uuid := pg_catalog.gen_random_uuid();
  v_new_stock numeric;
  v_label text;
  v_constraint text;
  v_factor numeric := 1;
  v_purchase_label text := p_product.unit_label;
  v_received_cost numeric := p_product.unit_cost;
  v_after_cost numeric := p_product.unit_cost;
  v_after_revision bigint := p_product.cost_revision;
BEGIN
  IF CURRENT_USER <> 'postgres' THEN RAISE EXCEPTION 'Trusted receipt writer required.' USING ERRCODE='42501'; END IF;
  IF p_product.is_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cannot receive stock for an archived product. Reactivate the product first.'
      USING ERRCODE = '22023';
  END IF;

  v_new_stock := p_product.current_stock + p_quantity;
  IF NOT (v_new_stock <= 999999999.999) THEN
    RAISE EXCEPTION 'Resulting stock must be between 0 and 999999999.999.'
      USING ERRCODE = '22023';
  END IF;

  IF p_purchase_unit_id IS NOT NULL THEN
    SELECT conversion_factor,purchase_label INTO STRICT v_factor,v_purchase_label
      FROM public.product_purchase_units WHERE id=p_purchase_unit_id AND product_id=p_product.id AND business_id=p_product.business_id;
  END IF;
  IF p_purchase_unit_cost IS NOT NULL THEN
    IF NOT (p_purchase_unit_cost >= 0 AND p_purchase_unit_cost <= 999999999.99)
       OR p_purchase_unit_cost <> pg_catalog.round(p_purchase_unit_cost,2) THEN
      RAISE EXCEPTION 'Purchase-unit price must be non-negative with at most 2 decimal places.' USING ERRCODE='22023';
    END IF;
    -- Exact numeric arithmetic (no intermediate rounded converted price).
    -- Zero old stock naturally uses only the new delivery's acquisition value.
    v_received_cost := pg_catalog.round(p_purchase_unit_cost / v_factor,2);
    v_after_cost := pg_catalog.round((p_product.current_stock * p_product.unit_cost
                                     + p_purchase_quantity * p_purchase_unit_cost) / v_new_stock,2);
    IF v_received_cost > 999999999.99 OR v_after_cost > 999999999.99 THEN
      RAISE EXCEPTION 'Receipt cost exceeds supported maximum.' USING ERRCODE='22003';
    END IF;
    IF v_after_cost <> p_product.unit_cost THEN v_after_revision := v_after_revision + 1; END IF;
  ELSIF p_purchase_unit_id IS NOT NULL THEN
    RAISE EXCEPTION 'Purchase price is required with a conversion.' USING ERRCODE='22023';
  END IF;
  SET CONSTRAINTS public.stock_receipts_movement_fk, public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached, public.receipt_cost_history_matches, public.cost_history_receipt_matches DEFERRED;

  BEGIN
    INSERT INTO public.stock_receipts (
      id, business_id, product_id, inventory_movement_id, reorder_id, quantity,
      reorder_received_after, unit_cost_snapshot, cost_revision_snapshot, note,
      idempotency_key, request_fingerprint, created_by,
      purchase_unit_id, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor,
      purchase_unit_cost, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind
    )
    VALUES (
      v_receipt_id, p_product.business_id, p_product.id, v_movement_id, p_reorder_id, p_quantity,
      p_reorder_received_after, v_received_cost, v_after_revision, p_note,
      p_idempotency_key, p_request_fingerprint, p_user_id,
      p_purchase_unit_id, v_purchase_label, p_product.unit_label, p_purchase_quantity, v_factor,
      p_purchase_unit_cost, p_product.unit_cost, v_after_cost, p_product.cost_revision,
      CASE WHEN p_purchase_unit_cost IS NULL THEN 'legacy_unknown' ELSE 'purchase_price' END
    );
  EXCEPTION WHEN unique_violation THEN
    -- Same key used at the same moment for another receipt. Raising here undoes
    -- the whole call.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'stock_receipts_idempotency_unique' THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different receipt.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RAISE;
  END;

  -- Same stock and aging rules as a restock in adjust_inventory_stock().
  UPDATE public.products
  SET
    current_stock = v_new_stock,
    unit_cost = v_after_cost,
    baseline_stock_at = CASE
      WHEN p_product.current_stock = 0 THEN pg_catalog.now()
      ELSE baseline_stock_at
    END,
    imported_unsold_days = CASE
      WHEN p_product.current_stock = 0 THEN NULL
      ELSE imported_unsold_days
    END,
    imported_aging_recorded_at = CASE
      WHEN p_product.current_stock = 0 THEN NULL
      ELSE imported_aging_recorded_at
    END
  WHERE id = p_product.id;

  IF v_after_cost <> p_product.unit_cost THEN
    PERFORM public.write_product_cost_change(
      p_product.business_id, p_product.id, p_product.unit_cost, v_after_cost,
      p_product.cost_revision, v_after_revision, 'stock_receipt', v_receipt_id, p_note, NULL, NULL, p_user_id);
  END IF;

  v_label := CASE WHEN p_reorder_id IS NULL THEN 'Stock receipt' ELSE 'Reorder receipt' END;

  INSERT INTO public.inventory_movements (
    id, business_id, product_id, movement_type, quantity_delta, stock_before,
    stock_after, unit_cost_snapshot, note, created_by, stock_receipt_id, reference_type, reference_id
  )
  VALUES (
    v_movement_id, p_product.business_id, p_product.id, 'restock', p_quantity, p_product.current_stock,
    v_new_stock, v_received_cost,
    CASE WHEN p_note IS NULL THEN v_label ELSE v_label || ': ' || p_note END,
    p_user_id, v_receipt_id, 'stock_receipt', v_receipt_id
  );
  SET CONSTRAINTS public.stock_receipts_movement_fk, public.products_cost_transition_logged,
    public.product_cost_changes_revision_reached, public.receipt_cost_history_matches, public.cost_history_receipt_matches IMMEDIATE;

  RETURN v_receipt_id;
END;
$$;

ALTER FUNCTION public.save_stock_receipt(public.products, uuid, numeric, numeric, text, uuid, text, uuid, numeric, uuid, numeric)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.save_stock_receipt(public.products, uuid, numeric, numeric, text, uuid, text, uuid, numeric, uuid, numeric)
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. record_stock_receipt (idempotent): stock that was not on the reorder list
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> products (UPDATE)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_stock_receipt_internal(
  p_idempotency_key uuid,
  p_product_id uuid,
  p_received_quantity numeric,
  p_note text,
  p_purchase_unit_id uuid,
  p_purchase_unit_cost numeric,
  p_legacy boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_product public.products%ROWTYPE;
  v_existing public.stock_receipts%ROWTYPE;
  v_quantity numeric(12,3);
  v_receipt_id uuid;
  v_clean_note text;
  v_fingerprint text;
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

  IF p_received_quantity IS NULL
    OR NOT (p_received_quantity > 0 AND p_received_quantity <= 999999999.999) THEN
    RAISE EXCEPTION 'p_received_quantity must be a finite positive number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_received_quantity <> pg_catalog.round(p_received_quantity, 3) THEN
    RAISE EXCEPTION 'p_received_quantity supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT p_legacy AND (p_purchase_unit_cost IS NULL OR NOT (p_purchase_unit_cost >= 0 AND p_purchase_unit_cost <= 999999999.99)
    OR p_purchase_unit_cost <> pg_catalog.round(p_purchase_unit_cost,2)) THEN
    RAISE EXCEPTION 'A valid purchase-unit price is required (zero is allowed).'
      USING ERRCODE='22023';
  END IF;
  v_quantity := p_received_quantity::numeric(12,3);

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Receiving note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'request', 'record_stock_receipt',
          'product_id', p_product_id,
          'quantity', v_quantity,
          'purchase_unit_id', p_purchase_unit_id,
          'purchase_unit_cost', p_purchase_unit_cost::numeric(12,2),
          'legacy', p_legacy,
          'note', v_clean_note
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.*
  INTO v_existing
  FROM public.stock_receipts AS s
  WHERE s.business_id = v_business_id
    AND s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different receipt.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RETURN public.stock_receipt_result(v_existing.id, true);
  END IF;

  v_quantity := public.receipt_stock_quantity(v_product,p_purchase_unit_id,p_received_quantity);
  v_receipt_id := public.save_stock_receipt(
    v_product, NULL, NULL, v_quantity, v_clean_note, p_idempotency_key, v_fingerprint, v_uid, p_received_quantity, p_purchase_unit_id, p_purchase_unit_cost
  );

  RETURN public.stock_receipt_result(v_receipt_id, false);
END;
$$;

ALTER FUNCTION public.record_stock_receipt_internal(uuid,uuid,numeric,text,uuid,numeric,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_stock_receipt_internal(uuid,uuid,numeric,text,uuid,numeric,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Cost-aware contract: clients supply price per purchase unit, or per stock
-- unit when purchase_unit_id is NULL. Missing price is refused.
CREATE FUNCTION public.record_stock_receipt(p_idempotency_key uuid,p_product_id uuid,p_received_quantity numeric,p_note text,
    p_purchase_unit_id uuid,p_purchase_unit_cost numeric)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.record_stock_receipt_internal(p_idempotency_key,p_product_id,p_received_quantity,p_note,p_purchase_unit_id,p_purchase_unit_cost,false);
$$;
ALTER FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric) TO authenticated;

-- Legacy compatibility: no acquisition price was supplied, so never invent one
-- or mutate cost. Stock-unit-only; mark historical cost input as unknown.
CREATE FUNCTION public.record_stock_receipt(p_idempotency_key uuid,p_product_id uuid,p_received_quantity numeric,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.record_stock_receipt_internal(p_idempotency_key,p_product_id,p_received_quantity,p_note,NULL,NULL,true);
$$;
ALTER FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_stock_receipt(uuid,uuid,numeric,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. receive_reorder_item_v2 (idempotent): full or partial receipt of a reorder
-- Lock order: profiles (SHARE) -> businesses (SHARE) -> reorder_queue_items
--             (UPDATE) -> products (UPDATE), as in 013
-- -----------------------------------------------------------------------------
-- The reorder stays 'ordered' until its whole quantity has arrived. More than the
-- remaining quantity is refused. A reorder without a quantity has nothing to count
-- towards, so its first receipt completes it.
CREATE FUNCTION public.receive_reorder_item_v2_internal(
  p_idempotency_key uuid,
  p_reorder_id uuid,
  p_received_quantity numeric,
  p_note text,
  p_purchase_unit_id uuid,
  p_purchase_unit_cost numeric,
  p_legacy boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_reorder public.reorder_queue_items%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_existing public.stock_receipts%ROWTYPE;
  v_quantity numeric(12,3);
  v_received_after numeric;
  v_receipt_id uuid;
  v_clean_note text;
  v_fingerprint text;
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

  IF NOT p_legacy AND (p_purchase_unit_cost IS NULL OR NOT (p_purchase_unit_cost >= 0 AND p_purchase_unit_cost <= 999999999.99)
    OR p_purchase_unit_cost <> pg_catalog.round(p_purchase_unit_cost,2)) THEN
    RAISE EXCEPTION 'A valid purchase-unit price is required (zero is allowed).'
      USING ERRCODE='22023';
  END IF;
  v_quantity := p_received_quantity::numeric(12,3);

  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Receiving note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'request', 'receive_reorder_item_v2',
          'reorder_id', p_reorder_id,
          'quantity', v_quantity,
          'purchase_unit_id', p_purchase_unit_id,
          'purchase_unit_cost', p_purchase_unit_cost::numeric(12,2),
          'legacy', p_legacy,
          'note', v_clean_note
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

  SELECT r.business_id
  INTO v_business_id
  FROM public.reorder_queue_items AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_reorder_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Two receipts of the same reorder wait for each other here, so the second one
  -- always sees what the first one received.
  SELECT r.*
  INTO v_reorder
  FROM public.reorder_queue_items AS r
  WHERE r.id = p_reorder_id
    AND r.business_id = v_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Before the status check: the request being repeated may have completed the reorder.
  SELECT s.*
  INTO v_existing
  FROM public.stock_receipts AS s
  WHERE s.business_id = v_business_id
    AND s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different receipt.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;
    RETURN public.stock_receipt_result(v_existing.id, true);
  END IF;

  IF v_reorder.status <> 'ordered' THEN
    RAISE EXCEPTION 'Only ordered reorder items can be received (current status: %).', v_reorder.status
      USING ERRCODE = '22023';
  END IF;

  SELECT p.*
  INTO v_product
  FROM public.products AS p
  WHERE p.id = v_reorder.product_id
    AND p.business_id = v_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  v_quantity := public.receipt_stock_quantity(v_product,p_purchase_unit_id,p_received_quantity);
  v_received_after := v_reorder.received_quantity + v_quantity;
  IF v_received_after > v_reorder.suggested_quantity THEN
    RAISE EXCEPTION 'Only % of this reorder is still expected.',
      v_reorder.suggested_quantity - v_reorder.received_quantity
      USING ERRCODE = '22023';
  END IF;

  v_receipt_id := public.save_stock_receipt(
    v_product, v_reorder.id, v_received_after, v_quantity, v_clean_note, p_idempotency_key, v_fingerprint, v_uid, p_received_quantity, p_purchase_unit_id, p_purchase_unit_cost
  );

  UPDATE public.reorder_queue_items
  SET
    received_quantity = v_received_after,
    status = CASE
      WHEN v_received_after = COALESCE(suggested_quantity, v_received_after) THEN 'received'
      ELSE status
    END
  WHERE id = v_reorder.id;

  RETURN public.stock_receipt_result(v_receipt_id, false);
END;
$$;

ALTER FUNCTION public.receive_reorder_item_v2_internal(uuid,uuid,numeric,text,uuid,numeric,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receive_reorder_item_v2_internal(uuid,uuid,numeric,text,uuid,numeric,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Cost-aware contract: clients supply price per purchase unit, or per stock
-- unit when purchase_unit_id is NULL. Missing price is refused.
CREATE FUNCTION public.receive_reorder_item_v2(p_idempotency_key uuid,p_reorder_id uuid,p_received_quantity numeric,p_note text,
    p_purchase_unit_id uuid,p_purchase_unit_cost numeric)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.receive_reorder_item_v2_internal(p_idempotency_key,p_reorder_id,p_received_quantity,p_note,p_purchase_unit_id,p_purchase_unit_cost,false);
$$;
ALTER FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric) TO authenticated;

-- Legacy compatibility: no acquisition price was supplied, so never invent one
-- or mutate cost. Stock-unit-only; mark historical cost input as unknown.
CREATE FUNCTION public.receive_reorder_item_v2(p_idempotency_key uuid,p_reorder_id uuid,p_received_quantity numeric,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.receive_reorder_item_v2_internal(p_idempotency_key,p_reorder_id,p_received_quantity,p_note,NULL,NULL,true);
$$;
ALTER FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.receive_reorder_item_v2(uuid,uuid,numeric,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. Legacy receive_reorder_item: same signature and result keys, v2 rules
-- -----------------------------------------------------------------------------
-- Left as it was, it would accept any quantity and close the reorder without a
-- receipt. What changes for its callers: more than the remaining quantity is
-- refused, a smaller quantity leaves the status 'ordered', and the note goes to the
-- receipt instead of replacing the note of the reorder. It has no request key, so a
-- repeated call is a new receipt. CREATE OR REPLACE keeps its owner and grants.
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
  v_result jsonb;
BEGIN
  v_result := public.receive_reorder_item_v2(
    pg_catalog.gen_random_uuid(), p_reorder_id, p_received_quantity, p_note
  );

  RETURN pg_catalog.jsonb_build_object(
    'reorder_id', v_result->'reorder_id',
    'product_id', v_result->'product_id',
    'movement_id', v_result->'movement_id',
    'stock_before', v_result->'stock_before',
    'stock_after', v_result->'stock_after',
    'status', v_result->'status'
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. Postconditions
-- -----------------------------------------------------------------------------
DO $post$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
    WHERE c.conrelid = 'public.stock_receipts'::regclass AND c.conname = 'stock_receipts_movement_fk'
      AND c.contype = 'f' AND c.condeferrable AND c.condeferred
  ) THEN
    RAISE EXCEPTION '015: the link from a receipt to its movement is not checked at COMMIT.' USING ERRCODE = 'P0001';
  END IF;
  IF pg_catalog.to_regprocedure('public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric)') IS NULL
     OR pg_catalog.to_regprocedure('public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric)') IS NULL
     OR pg_catalog.has_function_privilege('authenticated','public.save_stock_receipt(public.products,uuid,numeric,numeric,text,uuid,text,uuid,numeric,uuid,numeric)','EXECUTE')
     OR pg_catalog.has_function_privilege('service_role','public.define_product_purchase_unit(uuid,text,text,numeric)','EXECUTE')
     OR pg_catalog.has_column_privilege('authenticated','public.products','product_classification','UPDATE')
     OR pg_catalog.has_column_privilege('authenticated','public.businesses','business_model','UPDATE') THEN
    RAISE EXCEPTION '015: receipt mutation boundary or required RPC is incorrect.' USING ERRCODE='P0001';
  END IF;
END
$post$;

COMMIT;
