-- =============================================================================
-- Demo data for the public read-only demo. FICTIONAL DATA ONLY.
--
-- Run once in the SQL Editor (role postgres), AFTER migration 027.
-- Before running:
--   1. Sign up a NEW retailer on the website for the demo owner, at most 24
--      hours before. Do not create a shop for it. Keep its password private;
--      the public demo never uses it.
--   2. Optionally sign up a second NEW account with the investor role, for the
--      sample investor request. Its name and firm are visible in the demo.
--   3. Put the two email addresses below.
--
-- No trigger, policy or constraint is disabled or altered. The script writes as
-- the database owner or through the app's own functions. The last statement
-- registers the business as the demo, so a failed run exposes nothing.
-- It refuses an account that already owns a business, even an empty or archived
-- one, so existing names and addresses are never overwritten.
-- =============================================================================
BEGIN;

SELECT pg_catalog.set_config('ri_demo.owner_email', 'REPLACE_WITH_DEMO_OWNER_EMAIL', true);
SELECT pg_catalog.set_config('ri_demo.investor_email', '', true);

-- Sales generator, also used by topup_demo.sql. Lives in the unexposed schema.
CREATE OR REPLACE FUNCTION demo_private.add_sales(
  p_business uuid, p_owner uuid, p_from date, p_to date
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_day date;
  v_at timestamptz;
  v_times timestamptz[];
  v_sale uuid;
  v_seq bigint;
  v_lines integer;
  v_line integer;
  v_qty numeric;
  v_total numeric;
  v_cost numeric;
  v_method text;
  v_customer text;
  v_count integer := 0;
  p record;
  v_items jsonb;
  item jsonb;
  c_customers constant text[] := ARRAY[
    'Asha Demo', 'Vikram Sample', 'Meena Example', 'Farhan Demo',
    'Lakshmi Sample', 'Harpreet Example', 'Neha Demo', 'Joseph Sample'];
BEGIN
  INSERT INTO public.business_invoice_counters (business_id) VALUES (p_business)
  ON CONFLICT (business_id) DO NOTHING;
  SELECT c.last_invoice_seq INTO v_seq
  FROM public.business_invoice_counters AS c WHERE c.business_id = p_business FOR UPDATE;

  FOR v_day IN SELECT d::date FROM pg_catalog.generate_series(p_from, p_to, interval '1 day') AS d LOOP
    -- 4 to 9 bills between 09:00 and 21:00 India time, oldest first, never in the future.
    SELECT pg_catalog.array_agg(x.at ORDER BY x.at) INTO v_times
    FROM (
      SELECT ((v_day + time '09:00') AT TIME ZONE 'Asia/Kolkata')
             + pg_catalog.random() * interval '12 hours' AS at
      FROM pg_catalog.generate_series(1, 4 + pg_catalog.floor(pg_catalog.random() * 6)::integer)
    ) AS x
    WHERE x.at <= pg_catalog.now();

    CONTINUE WHEN v_times IS NULL;

    FOREACH v_at IN ARRAY v_times LOOP
      v_lines := 1 + pg_catalog.floor(pg_catalog.random() * 4)::integer;
      v_items := '[]'::jsonb;
      v_total := 0;
      v_cost := 0;

      -- Products without imported_unsold_days sell; the others are dead stock.
      FOR p IN
        SELECT pr.* FROM public.products AS pr
        WHERE pr.business_id = p_business AND pr.is_active AND pr.imported_unsold_days IS NULL
        ORDER BY pg_catalog.random() LIMIT v_lines
      LOOP
        v_qty := 1 + pg_catalog.floor(pg_catalog.random() * 3)::integer;

        IF p.current_stock < v_qty + 4 THEN
          INSERT INTO public.inventory_movements (business_id, product_id, movement_type,
            quantity_delta, stock_before, stock_after, unit_cost_snapshot, note, created_by, created_at)
          VALUES (p_business, p.id, 'restock', 60, p.current_stock, p.current_stock + 60,
            p.unit_cost, 'Supplier delivery (demo)', p_owner, v_at - interval '1 minute');
          p.current_stock := p.current_stock + 60;
          UPDATE public.products SET current_stock = p.current_stock WHERE id = p.id;
        END IF;

        v_items := v_items || pg_catalog.jsonb_build_object(
          'id', p.id, 'sku', p.sku, 'name', p.product_name, 'unit', p.unit_label,
          'qty', v_qty, 'price', p.selling_price, 'cost', p.unit_cost, 'stock', p.current_stock);
        v_total := v_total + pg_catalog.round(v_qty * p.selling_price, 2);
        v_cost := v_cost + pg_catalog.round(v_qty * p.unit_cost, 2);
      END LOOP;

      CONTINUE WHEN pg_catalog.jsonb_array_length(v_items) = 0;

      v_sale := pg_catalog.gen_random_uuid();
      v_seq := v_seq + 1;
      v_method := (ARRAY['cash','cash','cash','upi','upi','upi','upi','card','card','credit'])
                  [1 + pg_catalog.floor(pg_catalog.random() * 10)::integer];
      v_customer := CASE WHEN v_method = 'credit' OR pg_catalog.random() < 0.35
        THEN c_customers[1 + pg_catalog.floor(pg_catalog.random() * 8)::integer] END;

      INSERT INTO public.sales (id, business_id, invoice_seq, invoice_number, idempotency_key,
        request_fingerprint, status, payment_method, payment_status, total_amount, amount_paid,
        total_cost, line_count, customer_name, created_by, created_at)
      VALUES (v_sale, p_business, v_seq, 'INV-' || pg_catalog.lpad(v_seq::text, 6, '0'),
        pg_catalog.gen_random_uuid(),
        pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_sale::text, 'UTF8')), 'hex'),
        'completed', v_method, CASE WHEN v_method = 'credit' THEN 'unpaid' ELSE 'paid' END,
        v_total, CASE WHEN v_method = 'credit' THEN 0 ELSE v_total END,
        v_cost, pg_catalog.jsonb_array_length(v_items), v_customer, p_owner, v_at);

      v_line := 0;
      FOR item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
        v_line := v_line + 1;
        v_qty := (item ->> 'qty')::numeric;

        INSERT INTO public.sale_items (sale_id, business_id, line_number, product_id,
          sku_snapshot, product_name_snapshot, unit_label_snapshot, quantity, unit_price,
          unit_cost, line_total, line_cost, created_at)
        VALUES (v_sale, p_business, v_line, (item ->> 'id')::uuid, item ->> 'sku', item ->> 'name',
          item ->> 'unit', v_qty, (item ->> 'price')::numeric, (item ->> 'cost')::numeric,
          pg_catalog.round(v_qty * (item ->> 'price')::numeric, 2),
          pg_catalog.round(v_qty * (item ->> 'cost')::numeric, 2), v_at);

        UPDATE public.products
        SET current_stock = (item ->> 'stock')::numeric - v_qty, last_sold_at = v_at
        WHERE id = (item ->> 'id')::uuid;

        INSERT INTO public.inventory_movements (business_id, product_id, movement_type,
          quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id,
          reference_type, note, created_by, created_at)
        VALUES (p_business, (item ->> 'id')::uuid, 'sale', -v_qty, (item ->> 'stock')::numeric,
          (item ->> 'stock')::numeric - v_qty, (item ->> 'cost')::numeric, v_sale, 'sale',
          'Sale INV-' || pg_catalog.lpad(v_seq::text, 6, '0'), p_owner, v_at);
      END LOOP;
      v_count := v_count + 1;
    END LOOP;
  END LOOP;

  UPDATE public.business_invoice_counters
  SET last_invoice_seq = v_seq, updated_at = pg_catalog.now()
  WHERE business_id = p_business;
  RETURN v_count;
END;
$fn$;
REVOKE ALL ON FUNCTION demo_private.add_sales(uuid, uuid, date, date)
  FROM PUBLIC, anon, authenticated, service_role;

-- Keeps a few items low, so reorder suggestions have something to show.
CREATE OR REPLACE FUNCTION demo_private.set_low_stock(p_business uuid, p_owner uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_product record;
BEGIN
  FOR v_product IN
    SELECT p.*, x.level FROM public.products AS p
    JOIN (VALUES ('DAL-TOOR-1', 6), ('OIL-GNUT-1', 4), ('TEA-500', 5)) AS x(sku, level) USING (sku)
    WHERE p.business_id = p_business AND p.current_stock <> x.level
  LOOP
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta,
      stock_before, stock_after, unit_cost_snapshot, note, created_by, created_at)
    VALUES (p_business, v_product.id, 'manual_adjustment', v_product.level - v_product.current_stock,
      v_product.current_stock, v_product.level, v_product.unit_cost, 'Stock count (demo)',
      p_owner, pg_catalog.now());
    UPDATE public.products SET current_stock = v_product.level WHERE id = v_product.id;
  END LOOP;
END;
$fn$;
REVOKE ALL ON FUNCTION demo_private.set_low_stock(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

DO $seed$
DECLARE
  v_owner uuid;
  v_investor uuid;
  v_investor_email text := pg_catalog.current_setting('ri_demo.investor_email');
  v_business uuid;
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_month date := pg_catalog.date_trunc('month', (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_product record;
  v_emp record;
  v_employee uuid;
  v_run jsonb;
  v_expense record;
  v_i integer := 0;
  d integer;
BEGIN
  PERFORM pg_catalog.setseed(0.42);

  SELECT u.id INTO v_owner FROM auth.users AS u
  JOIN public.profiles AS pr ON pr.id = u.id AND pr.role = 'retailer'
  WHERE pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.current_setting('ri_demo.owner_email'))
    AND NOT u.is_anonymous;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Demo owner retailer account not found. Set ri_demo.owner_email.';
  END IF;

  IF EXISTS (SELECT 1 FROM demo_private.demo_business) THEN
    RAISE EXCEPTION 'A demo business is already registered.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.businesses WHERE owner_user_id = v_owner) THEN
    RAISE EXCEPTION 'That account already owns a business. Use a new demo owner account.';
  END IF;
  IF (SELECT created_at FROM auth.users WHERE id = v_owner)
     < pg_catalog.now() - interval '24 hours' THEN
    RAISE EXCEPTION 'The demo owner account is older than 24 hours. Sign up a new one.';
  END IF;

  -- A real investor's name must never reach the public demo.
  IF v_investor_email <> '' THEN
    SELECT u.id INTO v_investor FROM auth.users AS u
    JOIN public.profiles AS pr ON pr.id = u.id AND pr.role = 'investor'
    WHERE pg_catalog.lower(u.email) = pg_catalog.lower(v_investor_email)
      AND NOT u.is_anonymous
      AND u.created_at >= pg_catalog.now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM public.investor_interest_requests AS r
                      WHERE r.investor_user_id = u.id);
    IF v_investor IS NULL THEN
      RAISE EXCEPTION 'The demo investor must be a new investor account, or leave the address empty.';
    END IF;
  END IF;

  INSERT INTO public.businesses (owner_user_id, store_name, legal_name, owner_name,
    business_category, enterprise_stage, city, state, annual_turnover_band,
    udyam_registered, fssai_applicable)
  VALUES (v_owner, 'Gulmohar Kirana (Demo)', 'Gulmohar Kirana Demo Store', 'Demo Owner',
    'fmcg_kirana', 'existing_unit', 'Jaipur', 'Rajasthan', '40l_to_1cr', true, true)
  RETURNING id INTO v_business;

  -- Columns from migrations 022 and 023, when installed. A public market area.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'businesses' AND column_name = 'address') THEN
    EXECUTE 'UPDATE public.businesses SET address = $1 WHERE id = $2'
    USING 'Demo address, Johari Bazar, Jaipur', v_business;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'businesses' AND column_name = 'latitude') THEN
    EXECUTE 'UPDATE public.businesses SET latitude = 26.9196, longitude = 75.8267 WHERE id = $1'
    USING v_business;
  END IF;

  -- Products. opening > 0; "dead" marks stock that never sells.
  FOR v_product IN
    SELECT * FROM (VALUES
      ('RICE-BAS-5',  'Basmati Rice 5kg',        'Grains',    'bag',   410, 495, 80, 10, false),
      ('ATTA-10',     'Chakki Atta 10kg',        'Grains',    'bag',   360, 420, 80, 12, false),
      ('DAL-TOOR-1',  'Toor Dal 1kg',            'Pulses',    'pack',  132, 158, 90, 15, false),
      ('DAL-MOONG-1', 'Moong Dal 1kg',           'Pulses',    'pack',  108, 132, 90, 12, false),
      ('OIL-GNUT-1',  'Groundnut Oil 1L',        'Oils',      'bottle',168, 192, 90, 15, false),
      ('OIL-MUST-1',  'Mustard Oil 1L',          'Oils',      'bottle',142, 165, 80, 10, false),
      ('GHEE-500',    'Cow Ghee 500ml',          'Dairy',     'jar',   290, 345, 60,  8, false),
      ('SUGAR-1',     'Sugar 1kg',               'Staples',   'pack',   40,  47, 120, 20, false),
      ('SALT-1',      'Iodised Salt 1kg',        'Staples',   'pack',   19,  25, 100, 15, false),
      ('TEA-500',     'Assam CTC Tea 500g',      'Beverages', 'pack',  140, 195, 70, 10, false),
      ('COFFEE-100',  'Instant Coffee 100g',     'Beverages', 'jar',   150, 185, 60,  8, false),
      ('BISC-MARIE',  'Marie Biscuits 250g',     'Snacks',    'pack',   28,  35, 150, 25, false),
      ('NAMKEEN-400', 'Bikaneri Namkeen 400g',   'Snacks',    'pack',   82, 105, 90, 12, false),
      ('NOODLE-4',    'Instant Noodles 4-pack',  'Snacks',    'pack',   46,  56, 120, 20, false),
      ('SOAP-4',      'Bath Soap 4-pack',        'Personal',  'pack',  112, 138, 80, 10, false),
      ('PASTE-150',   'Toothpaste 150g',         'Personal',  'tube',   78,  98, 80, 10, false),
      ('DETER-1',     'Detergent Powder 1kg',    'Household', 'pack',   96, 120, 80, 12, false),
      ('DISH-500',    'Dishwash Gel 500ml',      'Household', 'bottle', 82, 105, 70, 10, false),
      ('MASALA-GAR',  'Garam Masala 100g',       'Spices',    'pack',   58,  78, 80, 10, false),
      ('MIRCH-200',   'Red Chilli Powder 200g',  'Spices',    'pack',   62,  84, 80, 10, false),
      ('HALDI-500',   'Turmeric Powder 500g',    'Spices',    'pack',   55,  72, 30,  8, true),
      ('SQUASH-700',  'Rose Sharbat 700ml',      'Beverages', 'bottle',118, 150, 24,  6, true)
    ) AS s(sku, name, category, unit, cost, price, opening, reorder, dead)
  LOOP
    INSERT INTO public.products (business_id, sku, product_name, category, unit_label, unit_cost,
      selling_price, current_stock, reorder_threshold, imported_unsold_days,
      imported_aging_recorded_at, is_sample_data)
    VALUES (v_business, v_product.sku, v_product.name, v_product.category, v_product.unit,
      v_product.cost, v_product.price, v_product.opening, v_product.reorder,
      CASE WHEN v_product.dead THEN 95 END,
      CASE WHEN v_product.dead THEN pg_catalog.now() END, true);
  END LOOP;

  INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_snapshot, note, created_by, created_at)
  SELECT business_id, id, 'manual_adjustment', current_stock, 0, current_stock, unit_cost,
    'Opening stock (demo)', v_owner, pg_catalog.now() - interval '181 days'
  FROM public.products WHERE business_id = v_business;

  -- About six months of sales, so the forecast has weekly history.
  PERFORM demo_private.add_sales(v_business, v_owner, v_today - 180, v_today);

  PERFORM demo_private.set_low_stock(v_business, v_owner);

  -- Everything below goes through the app's own functions, as the demo owner.
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  PERFORM public.queue_reorder_item(v_business, p.id, 40, 'Weekly supplier order (demo)')
  FROM public.products AS p WHERE p.business_id = v_business AND p.sku = 'OIL-GNUT-1';

  FOR d IN 0..5 LOOP
    FOR v_expense IN
      SELECT * FROM (VALUES
        ('rent_internet', 14000::numeric, 'Shop rent', 2),
        ('electricity_utilities', 3200::numeric, 'Electricity bill', 6),
        ('water_maintenance', 650::numeric, 'Water and cleaning', 9)
      ) AS e(category, amount, description, day)
    LOOP
      CONTINUE WHEN (v_month - (d || ' months')::interval)::date + v_expense.day - 1 > v_today;
      PERFORM public.record_operating_expense(
        p_business_id => v_business,
        p_idempotency_key => pg_catalog.gen_random_uuid(),
        p_expense_date => (v_month - (d || ' months')::interval)::date + v_expense.day - 1,
        p_category => v_expense.category,
        p_amount => v_expense.amount + d * 37,
        p_description => v_expense.description,
        p_vendor_name => 'Demo Vendor',
        p_initial_payment_amount => v_expense.amount + d * 37,
        p_paid_at => (((v_month - (d || ' months')::interval)::date + v_expense.day - 1)
                      + time '11:00') AT TIME ZONE 'Asia/Kolkata',
        p_payment_method => 'upi');
    END LOOP;
  END LOOP;

  FOR v_emp IN
    SELECT * FROM (VALUES
      ('Sunil Demo', 'Counter sales', 14000::numeric),
      ('Kavita Sample', 'Cashier', 15500::numeric),
      ('Imran Example', 'Delivery helper', 11000::numeric)
    ) AS e(name, role, salary)
  LOOP
    v_i := v_i + 1;
    v_employee := (public.create_employee(v_business, pg_catalog.gen_random_uuid(), v_emp.name,
      '000000000' || v_i, v_emp.role, (v_month - interval '4 months')::date, v_emp.salary, false)
      ->> 'employee_id')::uuid;

    FOR d IN 1..12 LOOP
      PERFORM public.record_attendance_interval(v_employee, pg_catalog.gen_random_uuid(),
        ((v_today - d) + time '09:30') AT TIME ZONE 'Asia/Kolkata',
        ((v_today - d) + time '18:30') AT TIME ZONE 'Asia/Kolkata');
    END LOOP;
  END LOOP;

  -- Last month's payroll: finalized, two paid, one still due.
  v_run := public.compute_payroll_draft(v_business, (v_month - interval '1 month')::date);
  v_run := public.finalize_payroll_run((v_run ->> 'run_id')::uuid, v_run ->> 'fingerprint');
  PERFORM public.record_salary_payment((v_run ->> 'run_id')::uuid, e.id,
    pg_catalog.gen_random_uuid(), e.salary, pg_catalog.now() - interval '1 hour', 'upi')
  FROM (
    SELECT em.id, c.monthly_salary AS salary
    FROM public.employees AS em
    JOIN public.v_employee_compensation_effective AS c ON c.employee_id = em.id
    WHERE em.business_id = v_business AND em.full_name <> 'Imran Example'
  ) AS e;

  -- Investor marketplace: one pending request, then unpublish so that real
  -- investors never see the demo pitch.
  IF pg_catalog.to_regprocedure('public.set_blind_pitch_published(uuid,boolean)') IS NOT NULL THEN
    PERFORM public.upsert_blind_pitch(v_business, 'Neighbourhood grocery retail (demo)',
      'North-west India', '40 lakh to 1 crore', '8-12%',
      'Demo pitch: add home delivery and a second billing counter.',
      500000, 'Revenue share', 100000, v_investor IS NOT NULL);
    IF v_investor IS NOT NULL THEN
      PERFORM pg_catalog.set_config('request.jwt.claims',
        pg_catalog.json_build_object('sub', v_investor, 'role', 'authenticated')::text, true);
      PERFORM public.express_pitch_interest(pg_catalog.gen_random_uuid(), bp.id, 100000,
        'Demo request: interested in the delivery expansion plan.')
      FROM public.blind_pitches AS bp WHERE bp.business_id = v_business;
      PERFORM pg_catalog.set_config('request.jwt.claims',
        pg_catalog.json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
      PERFORM public.set_blind_pitch_published(v_business, false);
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('request.jwt.claims', '', true);

  -- Last step: make this business the public demo.
  INSERT INTO demo_private.demo_business (business_id) VALUES (v_business);
END
$seed$;

COMMIT;
