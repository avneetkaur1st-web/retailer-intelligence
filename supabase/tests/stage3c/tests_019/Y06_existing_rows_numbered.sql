-- Y06_existing_rows_numbered | everything saved before 019 is numbered once, in the order of the stock movements, and is not changed
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through the test runner';
END
$t$;

-- This looks at the archived shops of the earlier two-session tests, which stay in the test project.
DO $t$
DECLARE
  v_now constant text := (txid_current() % 4294967296)::text;
BEGIN
  ASSERT (SELECT count(*) > 0 FROM public.production_runs) AND (SELECT count(*) > 0 FROM public.production_corrections)
    AND (SELECT count(*) > 0 FROM public.production_reversals), 'there must be saved rows from before 019';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE 1 <>
    (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_run_id = r.id AND n.business_id = r.business_id AND n.sequence_name = 'production')), 'each run once';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE 1 <>
    (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_correction_id = c.id AND n.business_id = c.business_id)), 'each correction once';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE 1 <>
    (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_reversal_id = v.id AND n.production_run_id = v.production_run_id AND n.business_id = v.business_id)), 'each reversal once';
  ASSERT (SELECT count(*) FROM public.production_report_numbers) = (SELECT count(*) FROM public.production_runs)
    + (SELECT count(*) FROM public.production_corrections) + (SELECT count(*) FROM public.production_reversals), 'and nothing else';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.production_report_numbers AS n GROUP BY n.business_id, n.sequence_name
    HAVING min(n.seq) <> 1 OR max(n.seq) <> count(*)), 'no gap';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.production_report_counters AS c
    WHERE c.last_production_seq <> (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.business_id = c.business_id AND n.sequence_name = 'production')
       OR c.last_correction_seq <> (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.business_id = c.business_id AND n.sequence_name = 'correction')), 'the counters agree';
  ASSERT NOT EXISTS (
    SELECT 1 FROM (
      SELECT m.first_seq, lag(m.first_seq) OVER (PARTITION BY n.business_id, n.sequence_name ORDER BY n.seq) AS previous
      FROM public.production_report_numbers AS n
      CROSS JOIN LATERAL (SELECT min(i.movement_seq) AS first_seq FROM public.inventory_movements AS i
        WHERE i.reference_type LIKE 'production_%' AND i.reference_id = COALESCE(n.production_correction_id, n.production_reversal_id, n.production_run_id)) AS m) AS o
    WHERE o.first_seq IS NULL OR o.first_seq <= o.previous), 'the order of the stock movements';
  -- A row written by this transaction would carry its number. Nothing older was rewritten.
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.xmin::text = v_now)
    AND NOT EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE c.xmin::text = v_now)
    AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.xmin::text = v_now), 'a saved row was changed';
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y06_existing_rows_numbered';
END
$t$;
