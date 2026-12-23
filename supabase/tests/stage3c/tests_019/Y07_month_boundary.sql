-- Y07_month_boundary | a run belongs to the month of its date in India
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through the test runner';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
-- Bakery: 10 kg flour at 40, 5 kg sugar at 50, 1 kg salt at 10, 10 loaves at 10.
DO $t$
BEGIN
  PERFORM public.set_business_model('9a1e5000-0000-4000-8000-000000000201', 'manufacturing');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000901', '[
    {"sku":"FLOUR-3C","productName":"Flour","category":"Test","unitLabel":"kg","unitCost":40,"sellingPrice":0,"currentStock":10,"productClassification":"raw_material"},
    {"sku":"SUGAR-3C","productName":"Sugar","category":"Test","unitLabel":"kg","unitCost":50,"sellingPrice":0,"currentStock":5,"productClassification":"raw_material"},
    {"sku":"SALT-3C","productName":"Salt","category":"Test","unitLabel":"kg","unitCost":10,"sellingPrice":0,"currentStock":1,"productClassification":"raw_material"},
    {"sku":"BREAD-3C","productName":"Bread","category":"Test","unitLabel":"units","unitCost":10,"sellingPrice":25,"currentStock":10,"productClassification":"finished_good"}]'::jsonb);
  PERFORM set_config('rtest.flour', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'FLOUR-3C'), true);
  PERFORM set_config('rtest.sugar', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'SUGAR-3C'), true);
  PERFORM set_config('rtest.salt', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'SALT-3C'), true);
  PERFORM set_config('rtest.bread', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'BREAD-3C'), true);
END
$t$;

-- 10 loaves need 2.5 kg flour and 500 g sugar.
DO $t$
BEGIN
  PERFORM set_config('rtest.recipe', public.save_product_recipe(current_setting('rtest.bread')::uuid, 10, jsonb_build_array(
    jsonb_build_object('product_id', current_setting('rtest.flour'), 'quantity', 2.5),
    jsonb_build_object('product_id', current_setting('rtest.sugar'), 'quantity', 500, 'unit', 'g')))->>'recipe_id', true);
END
$t$;

-- The owner's claims without the role: only postgres can write a run directly.
RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
DO $t$
DECLARE
  c_shop constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  w jsonb;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- Written directly, because a run that is recorded always gets the time of now. These runs moved no
  -- stock, so their check at the end of the transaction would fail. The error below undoes them first.
  BEGIN
    INSERT INTO public.production_runs (
      id, business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label,
      materials_cost, wastage_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after,
      cost_revision_before, cost_revision_after, idempotency_key, request_fingerprint, created_at)
    SELECT v.id, x.business_id, x.product_id, x.id, x.version, x.output_quantity, 10, x.stock_unit_label,
      v.materials, 40, 5, v.materials + 45, round((v.materials + 45) / 10.0, 2), 10, 13.5, 1, 2, v.id, repeat('a', 64), v.made_at
    FROM public.product_recipes AS x
    CROSS JOIN (VALUES ('9a1e5000-0000-4000-8000-000000000a91'::uuid, 125, '2020-01-31 18:29:59+00'::timestamptz), ('9a1e5000-0000-4000-8000-000000000a92'::uuid, 225, '2020-01-31 18:30:00+00'::timestamptz)) AS v(id, materials, made_at)
    WHERE x.id = c_recipe;
    w := public.get_report_watermark_v2(c_shop);
    ASSERT w->>'production_seq' = '2', 'both runs are numbered: ' || w::text;
    r := public.get_production_cost_breakdown(c_shop, '2020-01-01', '2020-02-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
    ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40
      AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 170, '31 January, 23:59:59 in India: ' || r::text;
    r := public.get_production_cost_breakdown(c_shop, '2020-02-01', '2020-03-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
    ASSERT (r->>'materials_cost')::numeric = 225 AND (r->>'wastage_cost')::numeric = 40
      AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 270, '1 February, 00:00:00 in India: ' || r::text;
    r := public.get_production_cost_breakdown(c_shop, '2020-01-01', '2020-03-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
    ASSERT (r->>'materials_cost')::numeric = 350 AND (r->>'wastage_cost')::numeric = 80
      AND (r->>'extra_cost')::numeric = 10 AND (r->>'total_cost')::numeric = 440, 'both months: ' || r::text;
    r := public.get_production_cost_breakdown(c_shop, '2020-01-31', '2020-02-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
    ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40
      AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 170, 'one day: ' || r::text;
    r := public.get_production_cost_breakdown(c_shop, '2020-03-01', '2020-04-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
    ASSERT (r->>'materials_cost')::numeric = 0 AND (r->>'wastage_cost')::numeric = 0
      AND (r->>'extra_cost')::numeric = 0 AND (r->>'total_cost')::numeric = 0, 'the month after: ' || r::text;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    NULL;
  END;
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '0' AND w->>'correction_seq' = '0', 'undone: ' || w::text;
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y07_month_boundary';
END
$t$;
