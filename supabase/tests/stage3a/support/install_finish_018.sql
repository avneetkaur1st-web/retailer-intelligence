-- support/install_finish_018.sql - PINNED. Follows T05 in the transaction of install-018.
-- T05 must have completed in this same transaction; its reference schema must not be
-- kept. install_check_018.sql must follow as the last step before COMMIT.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install018_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested018_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install-018: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T05, never an existing schema (install_check_018).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  PERFORM pg_catalog.set_config('rtguard.install018_expects', 'installed018', true);
  RAISE NOTICE 'RT_INSTALL018_FINISH_OK';
END
$done$;
