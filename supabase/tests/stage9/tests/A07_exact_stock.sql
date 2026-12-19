-- =============================================================================
-- A07  Selling the entire remaining stock is allowed (stock may reach 0)
-- Operation: U1 record_sale(BA, key ...0407, 'cash', [P2 x "5"])
-- Expected:  success, total 125.00
-- DB:        P2 5.000 -> 0.000; movement 5.000 -> 0.000
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale(
    '9a1e5000-0000-4000-8000-000000000201',
    '9a1e5000-0000-4000-8000-000000000407',
    'cash',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000302', 'quantity', '5')));
  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 125.00 THEN
    RAISE EXCEPTION 'FAIL A07: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A07: sold all 5 units, total 125.00';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_p2 constant uuid := '9a1e5000-0000-4000-8000-000000000302';
BEGIN
  IF (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p2) IS DISTINCT FROM 0.000 THEN
    RAISE EXCEPTION 'FAIL A07: P2 stock expected 0.000' USING ERRCODE = 'P0004';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m
                 WHERE m.product_id = c_p2 AND m.movement_type = 'sale'
                   AND m.quantity_delta = -5.000 AND m.stock_before = 5.000 AND m.stock_after = 0.000) THEN
    RAISE EXCEPTION 'FAIL A07: sale movement 5.000 -> 0.000 not found' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE A07_exact_stock';
END
$t$;
