-- =============================================================================
-- C02  Sequential invoice numbers within one business
-- Operation: U1 makes 3 sales in BA (keys ...0431-0433), each [P1 x "1"]
-- Expected:  INV-000001, INV-000002, INV-000003 (seq 1, 2, 3)
-- DB:        counter = 3; P1 10.000 -> 7.000
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]';
  v_r jsonb;
  i int;
BEGIN
  FOR i IN 1..3 LOOP
    v_r := public.record_sale(
      '9a1e5000-0000-4000-8000-000000000201',
      ('9a1e5000-0000-4000-8000-00000000043' || i::text)::uuid,
      'cash', c_items);
    IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-' || lpad(i::text, 6, '0')
       OR (v_r->>'invoice_seq')::bigint IS DISTINCT FROM i::bigint THEN
      RAISE EXCEPTION 'FAIL C02: sale % returned % / seq %', i, v_r->>'invoice_number', v_r->>'invoice_seq'
        USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS C02.%: %', i, v_r->>'invoice_number';
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'FAIL C02: counter expected 3' USING ERRCODE = 'P0004';
  END IF;
  IF (SELECT string_agg(s.invoice_number, ',' ORDER BY s.invoice_seq) FROM public.sales AS s WHERE s.business_id = c_ba)
       IS DISTINCT FROM 'INV-000001,INV-000002,INV-000003' THEN
    RAISE EXCEPTION 'FAIL C02: stored invoice numbers wrong' USING ERRCODE = 'P0004';
  END IF;
  IF (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS DISTINCT FROM 7.000 THEN
    RAISE EXCEPTION 'FAIL C02: P1 stock expected 7.000' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE C02_sequential_invoices';
END
$t$;
