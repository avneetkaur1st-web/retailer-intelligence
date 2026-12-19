-- =============================================================================
-- E04  A sale sets last_sold_at and the aging view switches to 'verified_sale'
-- Before:    P1 aging_source 'stock_baseline' (never sold)
-- Operation: U1 record_sale(BA, key ...04e5, 'cash', [P1 x "1"])
-- Expected (read as U1 through v_products_with_aging, security_invoker):
--   P1 aging_source 'verified_sale', effective_unsold_days 0, last_sold_at = now()
--   P2 still 'stock_baseline' (not sold)
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_src text;
BEGIN
  SELECT v.aging_source INTO v_src FROM public.v_products_with_aging AS v
  WHERE v.id = '9a1e5000-0000-4000-8000-000000000301';
  IF v_src IS DISTINCT FROM 'stock_baseline' THEN
    RAISE EXCEPTION 'FAIL E04: before the sale P1 aging_source = % (expected stock_baseline)', v_src
      USING ERRCODE = 'P0004';
  END IF;

  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004e5', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
END
$t$;

DO $t$
DECLARE
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('E04 P1 aging_source verified_sale', (SELECT v.aging_source FROM public.v_products_with_aging AS v
       WHERE v.id = '9a1e5000-0000-4000-8000-000000000301') = 'verified_sale',
       (SELECT v.aging_source FROM public.v_products_with_aging AS v
       WHERE v.id = '9a1e5000-0000-4000-8000-000000000301')),
    ('E04 P1 effective_unsold_days 0', (SELECT v.effective_unsold_days FROM public.v_products_with_aging AS v
       WHERE v.id = '9a1e5000-0000-4000-8000-000000000301') = 0, NULL::text),
    ('E04 P1 last_sold_at = now()', (SELECT v.last_sold_at FROM public.v_products_with_aging AS v
       WHERE v.id = '9a1e5000-0000-4000-8000-000000000301') = now(), NULL::text),
    ('E04 P2 still stock_baseline', (SELECT v.aging_source FROM public.v_products_with_aging AS v
       WHERE v.id = '9a1e5000-0000-4000-8000-000000000302') = 'stock_baseline', NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE E04_last_sold_and_aging';
END
$t$;
