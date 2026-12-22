-- support/install_finish_3b.sql - PINNED. Follows T02 in the transaction of install-3b.
-- T02 must have completed in this same transaction; its reference schema must not be
-- kept. install_check_3b.sql must follow as the last step before COMMIT.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install3b_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested3b_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install-3b: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T02, never an existing schema (install_check_3b).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  PERFORM pg_catalog.set_config('rtguard.install3b_expects', 'installed', true);
  RAISE NOTICE 'RT_INSTALL3B_FINISH_OK';
END
$done$;
