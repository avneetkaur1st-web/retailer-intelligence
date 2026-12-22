-- M01_movement_backfill | 013 numbers existing movements by (created_at, id) and changes nothing else
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

DO $t$
BEGIN
  ASSERT current_setting('rtest.movements_before') = (
    SELECT md5(string_agg((to_jsonb(m) - ARRAY['movement_seq', 'idempotency_key', 'reference_type', 'reverses_movement_id', 'stock_receipt_id'])::text,
                          '|' ORDER BY m.id))
    FROM public.inventory_movements AS m
  ), 'an original movement value changed';
  ASSERT NOT EXISTS (
    SELECT 1
    FROM (SELECT m.movement_seq, row_number() OVER (ORDER BY m.created_at, m.id) AS expected
          FROM public.inventory_movements AS m) AS o
    WHERE o.movement_seq IS DISTINCT FROM o.expected
  ), 'movements are not numbered 1, 2, 3 ... by (created_at, id)';
  ASSERT (SELECT m.movement_seq FROM public.inventory_movements AS m WHERE m.id = '9a1e5000-0000-4000-8000-0000000005ff')
       < (SELECT m.movement_seq FROM public.inventory_movements AS m WHERE m.id = '9a1e5000-0000-4000-8000-0000000005f0'),
    'time must decide before id';
  ASSERT (SELECT m.reference_type IS NULL FROM public.inventory_movements AS m WHERE m.id = '9a1e5000-0000-4000-8000-0000000005ff'),
    'an unknown reference must stay unlabelled';
  ASSERT (SELECT m.reference_type = 'sale' FROM public.inventory_movements AS m WHERE m.id = '9a1e5000-0000-4000-8000-0000000005f0'),
    'a sale reference must be labelled';
  ASSERT (SELECT bool_and(m.reference_type = 'inventory_import_batch') FROM public.inventory_movements AS m
          WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201' AND m.movement_type = 'initial_import'), 'import references must be labelled';
  ASSERT (SELECT bool_and(m.idempotency_key IS NULL AND m.reverses_movement_id IS NULL) FROM public.inventory_movements AS m),
    'old movements must have no key and no reversal';
  ASSERT (SELECT bool_and(p.cost_revision = 1 AND p.cost_updated_at IS NULL) FROM public.products AS p),
    'existing products must start at cost revision 1';
  PERFORM set_config('rtest.last_seq', (SELECT max(m.movement_seq)::text FROM public.inventory_movements AS m), true);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  r := public.adjust_inventory_stock('9a1e5000-0000-4000-8000-000000000301', 1, 'restock', NULL);
  ASSERT (SELECT m.movement_seq = current_setting('rtest.last_seq')::bigint + 1
          FROM public.inventory_movements AS m WHERE m.id = (r->>'movement_id')::uuid),
    'the first new movement must follow the last old one';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE M01_movement_backfill';
END
$t$;
