-- =============================================================================
-- lib/epilogue.sql  -  RUNNER-OWNED, SHA-256 PINNED in ../run_tests.sh. Not a test file.
--
-- Runs after the test. Verifies that the test left the guards intact and is
-- still inside the ORIGINAL transaction, then ROLLS BACK everything, including
-- any migration 005 draft objects and the DDL rollback probe.
-- Any guard failure raises SQLSTATE RTGRD (psql stops; the server rolls back
-- the open transaction when the connection closes).
-- =============================================================================

DO $rt_epi$
BEGIN
  -- Role first: tests must end with RESET ROLE (temp tables belong to postgres).
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD epilogue: test did not RESET ROLE (current_user=%)', current_user
      USING ERRCODE = 'RTGRD';
  END IF;

  -- Same transaction as the preamble? A stray ROLLBACK/COMMIT would have reset
  -- this transaction-local value (and dropped the temp tables).
  IF COALESCE(pg_catalog.current_setting('rtguard.txid', true), '')
       IS DISTINCT FROM pg_catalog.txid_current()::text THEN
    RAISE EXCEPTION 'RTGRD epilogue: the original test transaction was ended during the test'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF pg_catalog.current_setting('default_transaction_read_only') <> 'on' THEN
    RAISE EXCEPTION 'RTGRD epilogue: session default_transaction_read_only was changed'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF pg_catalog.current_setting('transaction_read_only') <> 'off' THEN
    RAISE EXCEPTION 'RTGRD epilogue: transaction is no longer READ WRITE'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS c
    WHERE c.conname = 'rt_trip_fk'
      AND c.condeferrable
      AND c.condeferred
      AND c.connamespace = pg_catalog.pg_my_temp_schema()
  ) OR (SELECT pg_catalog.count(*) FROM rt_trip_child) <> 1 THEN
    RAISE EXCEPTION 'RTGRD epilogue: commit tripwire was tampered with'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF pg_catalog.to_regclass('public.rt10_ddl_probe') IS NULL THEN
    RAISE EXCEPTION 'RTGRD epilogue: DDL rollback probe is missing from this transaction'
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'RT10_EPILOGUE_OK';
END
$rt_epi$;

ROLLBACK;
