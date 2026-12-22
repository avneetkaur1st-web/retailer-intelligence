-- =============================================================================
-- E03  Price, cost and name are snapshotted at checkout
-- Prerequisite: migration 014 (authorised cost-update RPC).
-- Operation:
--   1. U1 sells P2 x "1" (key ...04e3) at price 25.00, cost 18.50, name 'Test Soap'
--   2. U1 edits P2 through metadata grants and authorised Stage 3A cost RPC:
--      selling_price 30.00, unit_cost 20.00, product_name 'Renamed Soap'
--   3. U1 sells P2 x "1" again (key ...04e4)
-- Expected:  INV-000001 line still 25.00 / 18.50 / 'Test Soap' (unchanged);
--            INV-000002 line 30.00 / 20.00 / 'Renamed Soap'
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"1"}]';
  v_r jsonb;
  n integer;
BEGIN
  v_r := public.record_sale(c_ba, '9a1e5000-0000-4000-8000-0000000004e3', 'cash', c_items);
  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 25.00 THEN
    RAISE EXCEPTION 'FAIL E03: first sale total %', v_r->>'total_amount' USING ERRCODE = 'P0004';
  END IF;

  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000302', '9a1e5000-0000-4000-8000-0000000004e5', 20.00, 'Stage 9 snapshot test');

  UPDATE public.products
  SET selling_price = 30.00, product_name = 'Renamed Soap'
  WHERE id = '9a1e5000-0000-4000-8000-000000000302';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION 'FAIL E03: retailer price edit updated % rows (expected 1)', n USING ERRCODE = 'P0004';
  END IF;

  v_r := public.record_sale(c_ba, '9a1e5000-0000-4000-8000-0000000004e4', 'cash', c_items);
  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 30.00 OR v_r->>'invoice_number' IS DISTINCT FROM 'INV-000002' THEN
    RAISE EXCEPTION 'FAIL E03: second sale unexpected %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS E03.1: second sale uses the new price';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('E03 INV-000001 line keeps old snapshot', EXISTS (
       SELECT 1 FROM public.sale_items AS si JOIN public.sales AS s ON s.id = si.sale_id
       WHERE s.business_id = c_ba AND s.invoice_number = 'INV-000001'
         AND si.unit_price = 25.00 AND si.unit_cost = 18.50
         AND si.product_name_snapshot = 'Test Soap' AND si.sku_snapshot = 'TEST-SOAP'
         AND si.unit_label_snapshot = 'units' AND si.line_total = 25.00 AND si.line_cost = 18.50), NULL::text),
    ('E03 INV-000001 header unchanged', EXISTS (
       SELECT 1 FROM public.sales AS s WHERE s.business_id = c_ba AND s.invoice_number = 'INV-000001'
         AND s.total_amount = 25.00 AND s.total_cost = 18.50), NULL::text),
    ('E03 INV-000002 line has new snapshot', EXISTS (
       SELECT 1 FROM public.sale_items AS si JOIN public.sales AS s ON s.id = si.sale_id
       WHERE s.business_id = c_ba AND s.invoice_number = 'INV-000002'
         AND si.unit_price = 30.00 AND si.unit_cost = 20.00
         AND si.product_name_snapshot = 'Renamed Soap'), NULL::text),
    ('E03 second sale movement cost snapshot 20.00', EXISTS (
       SELECT 1 FROM public.inventory_movements AS m
       WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000302' AND m.movement_type = 'sale'
         AND m.note = 'Sale INV-000002' AND m.unit_cost_snapshot = 20.00), NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE E03_price_snapshots';
END
$t$;
