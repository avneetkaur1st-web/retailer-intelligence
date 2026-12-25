-- =============================================================================
-- Migration: 021_operating_expense_report_watermark.sql
-- Stage 2.1: Report Watermark V3 for Business Operating Expenses (Migration 020)
--
-- Prerequisites:
--   - Migration 019 (get_report_watermark_v2, production_report_counters)
--   - Migration 020 (business_operating_counters, business_operating_expenses)
--
-- Adds:
--   get_report_watermark_v3(p_business_id uuid)   EXECUTE for authenticated only
--
-- Consistency guarantee:
--   * All operating-expense writes (expense creation, payment, payment reversal,
--     and void) acquire a per-business FOR UPDATE lock on
--     public.business_operating_counters via _opx_begin() and assign a strictly
--     increasing ledger_seq inside the committing transaction.
--   * get_report_watermark_v3 is STABLE and reads sales_seq, staff_seq,
--     production_seq, correction_seq, and operating_seq in one statement,
--     so all five cutoffs reflect a single MVCC snapshot with no locks held.
--   * Preserves get_report_watermark (012) and get_report_watermark_v2 (019)
--     unchanged for V1 and V2 report reproducibility.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF pg_catalog.to_regprocedure('public.get_report_watermark_v2(uuid)') IS NULL
     OR pg_catalog.to_regclass('public.production_report_counters') IS NULL THEN
    RAISE EXCEPTION '021: migration 019 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.business_operating_counters') IS NULL
     OR pg_catalog.to_regprocedure('public.record_operating_expense(uuid,uuid,date,text,numeric,text,text,text,text,text,boolean,text,date,uuid,numeric,timestamptz,text,text)') IS NULL THEN
    RAISE EXCEPTION '021: migration 020 must be applied first.' USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regprocedure('public.get_report_watermark_v3(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '021: get_report_watermark_v3 already exists; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

CREATE FUNCTION public.get_report_watermark_v3(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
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
    'production_seq', COALESCE((SELECT p.last_production_seq
                                FROM public.production_report_counters AS p
                                WHERE p.business_id = b.id), 0),
    'correction_seq', COALESCE((SELECT p.last_correction_seq
                                FROM public.production_report_counters AS p
                                WHERE p.business_id = b.id), 0),
    'operating_seq', COALESCE((SELECT o.last_ledger_seq
                               FROM public.business_operating_counters AS o
                               WHERE o.business_id = b.id), 0),
    'rules_version', 'profit-report-3-rules-1',
    'timezone', 'Asia/Kolkata',
    'captured_at', pg_catalog.statement_timestamp())
  INTO v_watermark
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = auth.uid()
    AND b.is_active
    AND b.archived_at IS NULL
    AND public.is_retailer();

  IF v_watermark IS NULL THEN
    RAISE EXCEPTION 'Business not found or access denied.'
      USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;

  RETURN v_watermark;
END;
$fn$;

ALTER FUNCTION public.get_report_watermark_v3(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_report_watermark_v3(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_report_watermark_v3(uuid) TO authenticated;

COMMIT;
