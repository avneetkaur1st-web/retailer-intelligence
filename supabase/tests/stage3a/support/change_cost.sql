-- support/change_cost.sql | changes one cost, to test how 014 refuses (R06 and R07).
-- With only 013 installed there is no cost function yet, so the cost changes without
-- history: 014 must refuse that. With 014 it uses the normal function.
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
DO $t$
BEGIN
  IF to_regprocedure('public.update_product_unit_cost(uuid,uuid,numeric,text)') IS NULL THEN
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
  ELSE
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 41, 'Refusal test');
  END IF;
  IF (SELECT p.unit_cost = 41 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS NOT TRUE THEN
    RAISE EXCEPTION 'the cost was not changed' USING ERRCODE = 'P0004';
  END IF;
END
$t$;
SET LOCAL request.jwt.claims = '';
