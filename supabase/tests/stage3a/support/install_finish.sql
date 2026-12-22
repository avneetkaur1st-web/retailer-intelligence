-- PINNED: the last file in install-3a's single transaction. T01 must have
-- completed in this same transaction; its reference schema must not be kept.
DO $finish$
BEGIN
  IF current_user <> 'postgres'
     OR pg_catalog.current_setting('rtguard.install_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.current_setting('rtguard.attested_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR pg_catalog.to_regnamespace('rt_ref') IS NULL THEN
    RAISE EXCEPTION 'RTGRD install: in-transaction attestation not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
END
$finish$;

-- Created by this transaction's T01, never an existing schema (install_gate).
DROP SCHEMA rt_ref CASCADE;

DO $done$
BEGIN
  RAISE NOTICE 'RT_INSTALL_FINISH_OK';
END
$done$;
