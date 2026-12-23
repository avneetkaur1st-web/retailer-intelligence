-- support/install_finish_019.sql - PINNED. Follows T06 in the transaction of install-019.
-- T06 must have completed in this same transaction; its reference schema must not be
-- kept. install_check_019.sql and kept_019.sql must follow as the last steps before COMMIT.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install019_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested019_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install-019: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T06, never an existing schema (install_check_019).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  PERFORM pg_catalog.set_config('rtguard.install019_expects', 'installed019', true);
  RAISE NOTICE 'RT_INSTALL019_FINISH_OK';
END
$done$;
