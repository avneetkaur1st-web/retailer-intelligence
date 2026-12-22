-- support/attestation_tamper.sql - PINNED. Makes four wrong changes to the installed
-- schema, so that R08 can prove that T01 finds exactly these. Runs only in a test
-- transaction that is rolled back; the first statement stops it anywhere else.
DO $gate$
BEGIN
  IF current_setting('rtest.harness_txid', true) IS DISTINCT FROM txid_current()::text
     OR current_setting('default_transaction_read_only') <> 'on'
     OR current_setting('transaction_read_only') <> 'off'
     OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD tamper: run this file through run_tests.sh' USING ERRCODE = 'RTGRD';
  END IF;
END
$gate$;

-- 1. An installed function has another body: it no longer checks anything.
CREATE OR REPLACE FUNCTION public.check_import_movement_batch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN NULL;
END;
$$;
-- 2. A trigger exists but is switched off.
ALTER TABLE public.products DISABLE TRIGGER trg_track_product_cost_revision;
-- 3. An application role can write a reorder column directly.
GRANT UPDATE (note) ON public.reorder_queue_items TO authenticated;
-- 4. An index is missing.
DROP INDEX public.idx_product_cost_changes_source;

DO $done$
BEGIN
  RAISE NOTICE 'RT_TAMPER_OK';
END
$done$;
