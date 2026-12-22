-- support/install_finish_3c.sql - PINNED. Follows T03 in the transaction of install-3c.
-- T03 must have completed in this same transaction; its reference schema must not be
-- kept. install_check_3c.sql must follow as the last step before COMMIT.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install3c_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested3c_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install-3c: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T03, never an existing schema (install_check_3c).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  PERFORM pg_catalog.set_config('rtguard.install3c_expects', 'installed3c', true);
  RAISE NOTICE 'RT_INSTALL3C_FINISH_OK';
END
$done$;
