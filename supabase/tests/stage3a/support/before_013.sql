-- Loaded after the Stage 9 fixtures and BEFORE migration 013, for M* tests only.
-- Adds older movements whose id order is the opposite of their time order, and
-- remembers every movement so that M01 can prove that 013 changed none of them.
DO $t$
BEGIN
  INSERT INTO public.inventory_movements (
    id, business_id, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_snapshot, reference_id, created_by, created_at
  )
  VALUES
    ('9a1e5000-0000-4000-8000-0000000005ff', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000305', 'manual_adjustment', 2, 0, 2, 5,
     '9a1e5000-0000-4000-8000-0000000005e1', '9a1e5000-0000-4000-8000-000000000101', now() - interval '3 days'),
    ('9a1e5000-0000-4000-8000-0000000005f0', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000305', 'sale', -2, 2, 0, 5,
     '9a1e5000-0000-4000-8000-0000000005e2', '9a1e5000-0000-4000-8000-000000000101', now() - interval '2 days');

  PERFORM set_config('rtest.movements_before', (
    SELECT md5(string_agg(to_jsonb(m)::text, '|' ORDER BY m.id)) FROM public.inventory_movements AS m
  ), true);
END
$t$;
