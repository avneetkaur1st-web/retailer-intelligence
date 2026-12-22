-- support/install_finish_017.sql - PINNED. Follows T04 in the transaction of install-017.
-- T04 must have completed in this same transaction; its reference schema must not be
-- kept. install_check_017.sql must follow as the last step before COMMIT.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install017_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested017_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install-017: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T04, never an existing schema (install_check_017).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  PERFORM pg_catalog.set_config('rtguard.install017_expects', 'installed017', true);
  RAISE NOTICE 'RT_INSTALL017_FINISH_OK';
END
$done$;
