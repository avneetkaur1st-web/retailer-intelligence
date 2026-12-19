-- =============================================================================
-- Migration: 012_stage10_report_watermark.sql
-- Stage 10, P3-10: the committed cutoff that makes a report repeatable
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 004 (sales) and 005 (business_staff_counters). Nothing in 002
-- to 011 is changed. Report figures are calculated in the app from the owner's
-- own rows (existing SELECT grants and row-level security). The indexes the
-- cutoff filters need exist already: sales (business_id, invoice_seq) in 004
-- and (business_id, ledger_seq) or finalized_seq in 005.
--
-- Adds:
--   get_report_watermark(business)   EXECUTE for authenticated only
--
-- How it works (approved 1F and 1G):
--   * Sales and Stage 10 changes are numbered under a per-business lock that is
--     held until commit, so a change that commits later always gets a number
--     above the one returned here. A report that counts only numbers up to
--     (sales_seq, staff_seq) therefore never changes again.
--   * The owner check and both reads are one statement in a STABLE function,
--     so they see one snapshot. It takes no lock and never waits for a writer.
--   * captured_at is information only. The two numbers are the cutoff.
--   * rules_version names the accounting rules of migrations 005 to 011.
--     Rules that change the meaning of committed rows need a new name.
-- =============================================================================
BEGIN;

CREATE FUNCTION public.get_report_watermark(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_watermark jsonb;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'business_id', b.id,
    'sales_seq', COALESCE((SELECT pg_catalog.max(s.invoice_seq)
                           FROM public.sales AS s
                           WHERE s.business_id = b.id), 0),
    'staff_seq', COALESCE((SELECT c.last_ledger_seq
                           FROM public.business_staff_counters AS c
                           WHERE c.business_id = b.id), 0),
    'rules_version', 'stage10-rules-1',
    'timezone', 'Asia/Kolkata',
    'captured_at', pg_catalog.statement_timestamp())
  INTO v_watermark
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = auth.uid()
    AND b.is_active AND b.archived_at IS NULL
    AND public.is_retailer();

  IF v_watermark IS NULL THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;
  RETURN v_watermark;
END;
$fn$;

ALTER FUNCTION public.get_report_watermark(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_report_watermark(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_report_watermark(uuid) TO authenticated;

COMMIT;
