-- =============================================================================
-- E05  Inventory history stays intact and reconciles after sales
-- Operation: U1 two sales in BA: [P1 x "3"] (key ...04e6), [P1 x "2", P2 x "1"] (key ...04e7)
-- Expected:
--   - the fixture initial_import movements are unchanged
--   - P1 movements chain: 0 -> 10.000 (import), 10.000 -> 7.000, 7.000 -> 5.000
--   - every sale movement: created_by U1, note 'Sale <invoice>', reference_id = sale id
--   - for every BA fixture product: sum(quantity_delta) = current_stock
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004e6', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"3"}]'::jsonb);
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004e7', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"},{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"1"}]'::jsonb);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_u1 constant uuid := '9a1e5000-0000-4000-8000-000000000101';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('E05 fixture import rows unchanged', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.business_id = c_ba AND m.movement_type = 'initial_import'
         AND m.reference_id = '9a1e5000-0000-4000-8000-000000000500') = 6, NULL::text),
    ('E05 P1 import 0 -> 10.000 still present', EXISTS (SELECT 1 FROM public.inventory_movements AS m
       WHERE m.id = '9a1e5000-0000-4000-8000-000000000501' AND m.stock_before = 0
         AND m.stock_after = 10.000 AND m.quantity_delta = 10.000), NULL::text),
    ('E05 P1 sale 10.000 -> 7.000 on INV-000001', EXISTS (SELECT 1 FROM public.inventory_movements AS m
       WHERE m.product_id = c_p1 AND m.movement_type = 'sale' AND m.note = 'Sale INV-000001'
         AND m.stock_before = 10.000 AND m.stock_after = 7.000), NULL::text),
    ('E05 P1 sale 7.000 -> 5.000 on INV-000002', EXISTS (SELECT 1 FROM public.inventory_movements AS m
       WHERE m.product_id = c_p1 AND m.movement_type = 'sale' AND m.note = 'Sale INV-000002'
         AND m.stock_before = 7.000 AND m.stock_after = 5.000), NULL::text),
    ('E05 sale movements: created_by U1 and reference = sale', NOT EXISTS (
       SELECT 1 FROM public.inventory_movements AS m
       LEFT JOIN public.sales AS s ON s.id = m.reference_id
       WHERE m.business_id = c_ba AND m.movement_type = 'sale'
         AND (m.created_by IS DISTINCT FROM c_u1 OR s.id IS NULL
              OR m.note IS DISTINCT FROM 'Sale ' || s.invoice_number)), NULL::text),
    ('E05 3 sale movements in total', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.business_id = c_ba AND m.movement_type = 'sale') = 3, NULL::text),
    ('E05 ledger reconciles for every BA product', NOT EXISTS (
       SELECT 1 FROM public.products AS p
       WHERE p.business_id = c_ba
         AND p.current_stock <> (SELECT COALESCE(sum(m.quantity_delta), 0)
                                 FROM public.inventory_movements AS m WHERE m.product_id = p.id)), NULL::text),
    ('E05 sales created_by U1', NOT EXISTS (SELECT 1 FROM public.sales AS s
       WHERE s.business_id = c_ba AND s.created_by IS DISTINCT FROM c_u1), NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE E05_history_intact';
END
$t$;
