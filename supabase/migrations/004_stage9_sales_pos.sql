-- =============================================================================
-- Migration: 004_stage9_sales_pos.sql
-- Stage 9: Sales & POS (MVP) - invoices, invoice lines, atomic checkout RPC
--
-- Prerequisites:
--   - 002_stage7b_business_inventory.sql and 003_stage8b_receive_reorder_rpc.sql applied.
--   - Execute in Supabase PostgreSQL (PG 15+) as role postgres.
--
-- Scope:
--   - public.business_invoice_counters (internal, gapless per-business counter)
--   - public.sales       (immutable invoice header)
--   - public.sale_items  (immutable invoice lines with price/cost snapshots)
--   - public.record_sale (the ONLY write path)
--
-- MVP exclusions (designed for later extension): returns, refunds, voids,
-- discounts, manual price overrides, tax, khata settlement.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Invoice counter (one row per business; never exposed to clients)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_invoice_counters (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE RESTRICT,
  last_invoice_seq bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT business_invoice_counters_seq_check CHECK (last_invoice_seq >= 0)
);

-- -----------------------------------------------------------------------------
-- 2. Sales (invoice header)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sales (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  invoice_seq bigint NOT NULL,
  invoice_number text NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  payment_method text NOT NULL,
  payment_status text NOT NULL,
  total_amount numeric(14,2) NOT NULL,
  amount_paid numeric(14,2) NOT NULL,
  total_cost numeric(14,2) NOT NULL,
  line_count integer NOT NULL,
  customer_name text,
  customer_phone text,
  note text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT sales_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT sales_business_invoice_seq_unique UNIQUE (business_id, invoice_seq),
  CONSTRAINT sales_business_invoice_number_unique UNIQUE (business_id, invoice_number),
  CONSTRAINT sales_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT sales_invoice_seq_check CHECK (invoice_seq > 0),
  CONSTRAINT sales_invoice_number_format_check
    CHECK (invoice_number ~ '^INV-[0-9]{6,19}$'),
  CONSTRAINT sales_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  -- Future: add 'voided' when voids are introduced.
  CONSTRAINT sales_status_check CHECK (status IN ('completed')),
  CONSTRAINT sales_payment_method_check
    CHECK (payment_method IN ('cash', 'upi', 'card', 'credit')),
  -- Future: add 'partially_paid' when khata settlement is introduced.
  CONSTRAINT sales_payment_status_check
    CHECK (payment_status IN ('paid', 'unpaid')),
  CONSTRAINT sales_total_amount_check
    CHECK (total_amount >= 0 AND total_amount <= 999999999999.99),
  CONSTRAINT sales_total_cost_check
    CHECK (total_cost >= 0 AND total_cost <= 999999999999.99),
  CONSTRAINT sales_amount_paid_check
    CHECK (amount_paid >= 0 AND amount_paid <= total_amount),
  CONSTRAINT sales_payment_invariant_check
    CHECK (
      (payment_method IN ('cash', 'upi', 'card')
        AND payment_status = 'paid'
        AND amount_paid = total_amount)
      OR
      (payment_method = 'credit'
        AND payment_status = 'unpaid'
        AND amount_paid = 0)
    ),
  CONSTRAINT sales_line_count_check CHECK (line_count BETWEEN 1 AND 200),
  CONSTRAINT sales_customer_name_len_check
    CHECK (customer_name IS NULL
      OR pg_catalog.char_length(customer_name) BETWEEN 1 AND 120),
  CONSTRAINT sales_customer_phone_check
    CHECK (customer_phone IS NULL OR customer_phone ~ '^[+]?[0-9]{6,15}$'),
  CONSTRAINT sales_credit_requires_customer_check
    CHECK (payment_method <> 'credit' OR customer_name IS NOT NULL),
  CONSTRAINT sales_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300)
);

CREATE INDEX IF NOT EXISTS idx_sales_business_created
  ON public.sales (business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_business_unpaid
  ON public.sales (business_id, created_at DESC)
  WHERE payment_status = 'unpaid';

-- -----------------------------------------------------------------------------
-- 3. Sale items (invoice lines with immutable snapshots)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sale_items (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  sale_id uuid NOT NULL,
  business_id uuid NOT NULL,
  line_number smallint NOT NULL,
  product_id uuid NOT NULL,
  sku_snapshot text NOT NULL,
  product_name_snapshot text NOT NULL,
  unit_label_snapshot text NOT NULL,
  quantity numeric(12,3) NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  unit_cost numeric(12,2) NOT NULL,
  line_total numeric(14,2) NOT NULL,
  line_cost numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT sale_items_sale_business_fk
    FOREIGN KEY (sale_id, business_id)
    REFERENCES public.sales(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT sale_items_product_business_fk
    FOREIGN KEY (product_id, business_id)
    REFERENCES public.products(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT sale_items_sale_line_unique UNIQUE (sale_id, line_number),
  CONSTRAINT sale_items_sale_product_unique UNIQUE (sale_id, product_id),
  CONSTRAINT sale_items_line_number_check CHECK (line_number BETWEEN 1 AND 200),
  CONSTRAINT sale_items_quantity_check
    CHECK (quantity > 0 AND quantity <= 999999999.999),
  CONSTRAINT sale_items_unit_price_check
    CHECK (unit_price >= 0 AND unit_price <= 999999999.99),
  CONSTRAINT sale_items_unit_cost_check
    CHECK (unit_cost >= 0 AND unit_cost <= 999999999.99),
  CONSTRAINT sale_items_line_total_math_check
    CHECK (line_total = pg_catalog.round(quantity * unit_price, 2)),
  CONSTRAINT sale_items_line_cost_math_check
    CHECK (line_cost = pg_catalog.round(quantity * unit_cost, 2)),
  CONSTRAINT sale_items_line_total_bounds_check
    CHECK (line_total >= 0 AND line_total <= 999999999999.99),
  CONSTRAINT sale_items_line_cost_bounds_check
    CHECK (line_cost >= 0 AND line_cost <= 999999999999.99),
  CONSTRAINT sale_items_sku_len_check
    CHECK (pg_catalog.char_length(sku_snapshot) BETWEEN 1 AND 64),
  CONSTRAINT sale_items_name_len_check
    CHECK (pg_catalog.char_length(product_name_snapshot) BETWEEN 1 AND 200),
  CONSTRAINT sale_items_unit_label_len_check
    CHECK (pg_catalog.char_length(unit_label_snapshot) BETWEEN 1 AND 32)
);

CREATE INDEX IF NOT EXISTS idx_sale_items_business_product_created
  ON public.sale_items (business_id, product_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Immutability triggers
-- -----------------------------------------------------------------------------
-- sales: append-only, EXCEPT the single change made by the profiles FK action
-- (created_by -> NULL on account deletion).
CREATE OR REPLACE FUNCTION public.prevent_sales_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.created_by IS NOT NULL
    AND NEW.created_by IS NULL
    AND (pg_catalog.to_jsonb(NEW) - 'created_by') = (pg_catalog.to_jsonb(OLD) - 'created_by') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'sales is append-only; updates and deletes are forbidden.'
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.prevent_sales_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_sales_mutation() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_sales_mutation ON public.sales;
CREATE TRIGGER trg_prevent_sales_mutation
  BEFORE UPDATE OR DELETE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_sales_mutation();

CREATE OR REPLACE FUNCTION public.prevent_sale_items_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'sale_items is append-only; updates and deletes are forbidden.'
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.prevent_sale_items_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_sale_items_mutation() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_sale_items_mutation ON public.sale_items;
CREATE TRIGGER trg_prevent_sale_items_mutation
  BEFORE UPDATE OR DELETE ON public.sale_items
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_sale_items_mutation();

-- -----------------------------------------------------------------------------
-- 5. Privileges (Supabase default privileges grant ALL on new tables, so
--    REVOKE explicitly, then grant the minimum).
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.business_invoice_counters FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.business_invoice_counters TO service_role;

REVOKE ALL ON TABLE public.sales FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.sales TO authenticated, service_role;

REVOKE ALL ON TABLE public.sale_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.sale_items TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (read-only for the owning, active, non-archived retailer)
--    is_business_owner() requires is_active = true; businesses_archive_state_check
--    guarantees is_active = true implies archived_at IS NULL.
-- -----------------------------------------------------------------------------
ALTER TABLE public.business_invoice_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
-- business_invoice_counters: intentionally NO policies (deny all to clients).

DROP POLICY IF EXISTS sales_select_own ON public.sales;
CREATE POLICY sales_select_own
  ON public.sales
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

DROP POLICY IF EXISTS sale_items_select_own ON public.sale_items;
CREATE POLICY sale_items_select_own
  ON public.sale_items
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

-- -----------------------------------------------------------------------------
-- 7. Atomic checkout RPC (SECURITY DEFINER, postgres-owned, VOLATILE)
--
-- Lock order:
--   profiles (FOR KEY SHARE) -> businesses (FOR SHARE)
--   -> business_invoice_counters (FOR UPDATE) -> products (FOR UPDATE, by id)
-- Compatible with adjust_inventory_stock, receive_reorder_item and
-- import_inventory_batch (see review notes).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_sale(
  p_business_id uuid,
  p_idempotency_key uuid,
  p_payment_method text,
  p_items jsonb,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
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
  c_money_cap constant numeric := 999999999999.99;
  c_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_uid uuid;
  v_now timestamptz := pg_catalog.now();
  v_sale_id uuid := pg_catalog.gen_random_uuid();
  v_method text;
  v_customer_name text;
  v_customer_phone text;
  v_note text;
  v_item_count integer;
  v_rec record;
  v_raw_pid text;
  v_raw_qty text;
  v_product_id uuid;
  v_qty numeric;
  v_product_ids uuid[] := '{}';
  v_quantities numeric[] := '{}';
  v_line_totals numeric[] := '{}';
  v_line_costs numeric[] := '{}';
  v_fingerprint text;
  v_existing public.sales%ROWTYPE;
  v_seq bigint;
  v_invoice_number text;
  v_locked_count integer;
  v_product public.products%ROWTYPE;
  v_line_total numeric;
  v_line_cost numeric;
  v_total numeric := 0;
  v_total_cost numeric := 0;
  v_new_stock numeric;
  v_check_total numeric;
  v_check_cost numeric;
BEGIN
  -- ---- A. Caller and scalar input validation (no locks yet) ----------------
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_business_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_business_id and p_idempotency_key are required.'
      USING ERRCODE = '22023';
  END IF;

  v_method := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payment_method, '')));
  IF v_method NOT IN ('cash', 'upi', 'card', 'credit') THEN
    RAISE EXCEPTION 'payment_method must be one of cash, upi, card, credit.'
      USING ERRCODE = '22023';
  END IF;

  v_customer_name := NULLIF(pg_catalog.btrim(COALESCE(p_customer_name, '')), '');
  IF v_customer_name IS NOT NULL AND pg_catalog.char_length(v_customer_name) > 120 THEN
    RAISE EXCEPTION 'Customer name must be 120 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  v_customer_phone := NULLIF(
    pg_catalog.regexp_replace(COALESCE(p_customer_phone, ''), '[[:space:]()-]', '', 'g'),
    ''
  );
  IF v_customer_phone IS NOT NULL AND v_customer_phone !~ '^[+]?[0-9]{6,15}$' THEN
    RAISE EXCEPTION 'Customer phone must contain 6 to 15 digits.'
      USING ERRCODE = '22023';
  END IF;

  IF v_method = 'credit' AND v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Credit (khata) sales require a customer name.'
      USING ERRCODE = '22023';
  END IF;

  v_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL AND pg_catalog.char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Sale note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  -- ---- B. Parse and validate line items ------------------------------------
  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'p_items must be a JSON array.'
      USING ERRCODE = '22023';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 200 THEN
    RAISE EXCEPTION 'A sale must contain between 1 and 200 lines.'
      USING ERRCODE = '22023';
  END IF;

  FOR v_rec IN
    SELECT t.elem, t.ord::integer AS line_no
    FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
    ORDER BY t.ord
  LOOP
    IF pg_catalog.jsonb_typeof(v_rec.elem) <> 'object' THEN
      RAISE EXCEPTION 'Line %: each item must be a JSON object.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;

    v_raw_pid := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'product_id', '')), '');
    v_raw_qty := NULLIF(pg_catalog.btrim(COALESCE(v_rec.elem->>'quantity', '')), '');

    IF v_raw_pid IS NULL OR v_raw_qty IS NULL THEN
      RAISE EXCEPTION 'Line %: product_id and quantity are required.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;

    IF v_raw_pid !~ c_uuid_re THEN
      RAISE EXCEPTION 'Line %: product_id is not a valid UUID.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;
    v_product_id := v_raw_pid::uuid;

    BEGIN
      v_qty := v_raw_qty::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Line %: quantity is not a valid number.', v_rec.line_no
        USING ERRCODE = '22023';
    END;

    -- NOT (...) also rejects NaN and Infinity.
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 999999999.999) THEN
      RAISE EXCEPTION 'Line %: quantity must be greater than 0 and within bounds.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;

    IF v_qty <> pg_catalog.round(v_qty, 3) THEN
      RAISE EXCEPTION 'Line %: quantity supports at most 3 decimal places.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;

    IF v_product_id = ANY (v_product_ids) THEN
      RAISE EXCEPTION 'Line %: the same product appears more than once; combine the quantities.', v_rec.line_no
        USING ERRCODE = '22023';
    END IF;

    v_product_ids := pg_catalog.array_append(v_product_ids, v_product_id);
    -- Lossless: scale already verified to be <= 3.
    v_quantities := pg_catalog.array_append(v_quantities, v_qty::numeric(12,3)::numeric);
  END LOOP;

  -- Canonical request fingerprint (detects idempotency-key reuse with a different cart).
  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'business_id', p_business_id,
          'payment_method', v_method,
          'customer_name', v_customer_name,
          'customer_phone', v_customer_phone,
          'note', v_note,
          'items', (
            SELECT pg_catalog.jsonb_agg(
                     pg_catalog.jsonb_build_array(u.pid, u.qty::numeric(12,3))
                     ORDER BY u.ord
                   )
            FROM ROWS FROM (
              pg_catalog.unnest(v_product_ids),
              pg_catalog.unnest(v_quantities)
            ) WITH ORDINALITY AS u(pid, qty, ord)
          )
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  -- ---- C. Lock caller profile first (prevents deadlock with account deletion)
  PERFORM 1
  FROM public.profiles AS pr
  WHERE pr.id = v_uid
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  -- ---- D. Ownership + active + non-archived business (FOR SHARE) ----------
  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
    AND b.archived_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- ---- E. Lock the invoice counter (serialises checkouts per business) -----
  INSERT INTO public.business_invoice_counters (business_id)
  VALUES (p_business_id)
  ON CONFLICT (business_id) DO NOTHING;

  SELECT c.last_invoice_seq
  INTO v_seq
  FROM public.business_invoice_counters AS c
  WHERE c.business_id = p_business_id
  FOR UPDATE;

  -- ---- F. Idempotency (safe: we hold the per-business counter lock) --------
  SELECT s.*
  INTO v_existing
  FROM public.sales AS s
  WHERE s.business_id = p_business_id
    AND s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different sale.'
        USING ERRCODE = '22023', HINT = 'idempotency_key_conflict';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'sale_id', v_existing.id,
      'invoice_number', v_existing.invoice_number,
      'invoice_seq', v_existing.invoice_seq,
      'total_amount', v_existing.total_amount,
      'amount_paid', v_existing.amount_paid,
      'payment_method', v_existing.payment_method,
      'payment_status', v_existing.payment_status,
      'line_count', v_existing.line_count,
      'created_at', v_existing.created_at,
      'replayed', true
    );
  END IF;

  -- ---- G. Lock all products in deterministic id order ----------------------
  SELECT pg_catalog.count(*)
  INTO v_locked_count
  FROM (
    SELECT p.id
    FROM public.products AS p
    WHERE p.business_id = p_business_id
      AND p.id = ANY (v_product_ids)
    ORDER BY p.id
    FOR UPDATE
  ) AS locked;

  IF v_locked_count <> v_item_count THEN
    RAISE EXCEPTION 'One or more products were not found in this business.'
      USING ERRCODE = '23503';
  END IF;

  -- ---- H. Pass 1: validate stock/activity and compute totals (no writes) ---
  FOR i IN 1..v_item_count LOOP
    SELECT p.*
    INTO v_product
    FROM public.products AS p
    WHERE p.id = v_product_ids[i]
      AND p.business_id = p_business_id;

    IF v_product.is_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Line % (%): product is archived and cannot be sold.', i, v_product.sku
        USING ERRCODE = '22023', HINT = 'product_inactive';
    END IF;

    IF v_product.current_stock < v_quantities[i] THEN
      RAISE EXCEPTION 'Line % (%): insufficient stock (available %, requested %).',
        i, v_product.sku, v_product.current_stock, v_quantities[i]
        USING ERRCODE = '22023', HINT = 'insufficient_stock';
    END IF;

    v_line_total := pg_catalog.round(v_quantities[i] * v_product.selling_price, 2);
    v_line_cost := pg_catalog.round(v_quantities[i] * v_product.unit_cost, 2);

    IF v_line_total > c_money_cap OR v_line_cost > c_money_cap THEN
      RAISE EXCEPTION 'Line % (%): line amount exceeds the supported maximum.', i, v_product.sku
        USING ERRCODE = '22003';
    END IF;

    v_line_totals := pg_catalog.array_append(v_line_totals, v_line_total);
    v_line_costs := pg_catalog.array_append(v_line_costs, v_line_cost);
    v_total := v_total + v_line_total;
    v_total_cost := v_total_cost + v_line_cost;
  END LOOP;

  IF v_total > c_money_cap OR v_total_cost > c_money_cap THEN
    RAISE EXCEPTION 'Sale total exceeds the supported maximum.'
      USING ERRCODE = '22003';
  END IF;

  -- ---- I. Allocate gapless invoice number ----------------------------------
  v_seq := v_seq + 1;

  UPDATE public.business_invoice_counters
  SET last_invoice_seq = v_seq,
      updated_at = v_now
  WHERE business_id = p_business_id;

  -- lpad alone would TRUNCATE numbers above 999999, so only pad below that.
  v_invoice_number := 'INV-' || CASE
    WHEN v_seq < 1000000 THEN pg_catalog.lpad(v_seq::text, 6, '0')
    ELSE v_seq::text
  END;

  -- ---- J. Insert header ----------------------------------------------------
  INSERT INTO public.sales (
    id, business_id, invoice_seq, invoice_number, idempotency_key,
    request_fingerprint, status, payment_method, payment_status,
    total_amount, amount_paid, total_cost, line_count,
    customer_name, customer_phone, note, created_by, created_at
  )
  VALUES (
    v_sale_id, p_business_id, v_seq, v_invoice_number, p_idempotency_key,
    v_fingerprint, 'completed', v_method,
    CASE WHEN v_method = 'credit' THEN 'unpaid' ELSE 'paid' END,
    v_total,
    CASE WHEN v_method = 'credit' THEN 0 ELSE v_total END,
    v_total_cost, v_item_count,
    v_customer_name, v_customer_phone, v_note, v_uid, v_now
  );

  -- ---- K. Pass 2: lines, stock decrement, audit movements ------------------
  FOR i IN 1..v_item_count LOOP
    SELECT p.*
    INTO v_product
    FROM public.products AS p
    WHERE p.id = v_product_ids[i]
      AND p.business_id = p_business_id;

    v_new_stock := v_product.current_stock - v_quantities[i];

    -- Stores the exact pass-1 amounts; the line math CHECKs re-verify them
    -- against the snapshot price/cost written in the same row.
    INSERT INTO public.sale_items (
      sale_id, business_id, line_number, product_id,
      sku_snapshot, product_name_snapshot, unit_label_snapshot,
      quantity, unit_price, unit_cost, line_total, line_cost, created_at
    )
    VALUES (
      v_sale_id, p_business_id, i, v_product.id,
      v_product.sku, v_product.product_name, v_product.unit_label,
      v_quantities[i], v_product.selling_price, v_product.unit_cost,
      v_line_totals[i], v_line_costs[i], v_now
    );

    -- Allowed by protect_product_stock_columns() because CURRENT_USER = postgres here.
    UPDATE public.products
    SET current_stock = v_new_stock,
        last_sold_at = v_now
    WHERE id = v_product.id;

    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_snapshot,
      reference_id, note, created_by
    )
    VALUES (
      p_business_id, v_product.id, 'sale', -v_quantities[i],
      v_product.current_stock, v_new_stock, v_product.unit_cost,
      v_sale_id, 'Sale ' || v_invoice_number, v_uid
    );
  END LOOP;

  -- ---- L. Final invariant: header totals equal the sum of stored lines -----
  SELECT pg_catalog.sum(si.line_total), pg_catalog.sum(si.line_cost)
  INTO v_check_total, v_check_cost
  FROM public.sale_items AS si
  WHERE si.sale_id = v_sale_id;

  IF v_check_total IS DISTINCT FROM v_total OR v_check_cost IS DISTINCT FROM v_total_cost THEN
    RAISE EXCEPTION 'Internal error: sale totals do not match line items.'
      USING ERRCODE = 'XX000';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'sale_id', v_sale_id,
    'invoice_number', v_invoice_number,
    'invoice_seq', v_seq,
    'total_amount', v_total::numeric(14,2),
    'amount_paid', (CASE WHEN v_method = 'credit' THEN 0 ELSE v_total END)::numeric(14,2),
    'payment_method', v_method,
    'payment_status', CASE WHEN v_method = 'credit' THEN 'unpaid' ELSE 'paid' END,
    'line_count', v_item_count,
    'created_at', v_now,
    'replayed', false
  );
END;
$$;

ALTER FUNCTION public.record_sale(uuid, uuid, text, jsonb, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_sale(uuid, uuid, text, jsonb, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_sale(uuid, uuid, text, jsonb, text, text, text) TO authenticated;

COMMIT;
