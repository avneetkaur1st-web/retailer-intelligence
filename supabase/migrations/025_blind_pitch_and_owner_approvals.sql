-- =============================================================================
-- Migration: 025_blind_pitch_and_owner_approvals.sql
-- Phase 2: Persistent Blind Pitch Marketplace & Owner Identity Consent Approvals
--
-- Prerequisites:
--   - Stage 0 auth migration (`public.profiles` with immutable `role`).
--   - Migration 002 (`public.businesses`, `public.current_user_role()`,
--     `public.is_retailer()`, `public.is_business_owner(uuid)`).
--   - Migration 022 (`public.businesses.address`).
--   - Intended to be executed in Supabase PostgreSQL 17 as role `postgres`
--     against the hackathon project (`ssdeoeuwgfvfnytzbbbf`) ONLY.
--   - Does NOT modify migrations 002-024 or weaken existing RLS on `businesses`
--     or `profiles`.
--
-- Tables (RLS enabled, SELECT-only grants; all writes via SECURITY DEFINER RPCs):
--   1. public.blind_pitches                 (strictly anonymized, opt-in publish)
--   2. public.investor_interest_requests    (investor interest + strict state machine)
--   3. public.pitch_disclosure_consents     (append-only immutable consent ledger)
--
-- Helper:
--   - public.is_investor()                  (mirrors public.is_retailer())
--
-- Public RPCs (SECURITY DEFINER, empty search_path, EXECUTE for authenticated only):
--   1. public.upsert_blind_pitch(...)
--   2. public.set_blind_pitch_published(...)
--   3. public.express_pitch_interest(...)
--   4. public.decide_pitch_interest(...)
--   5. public.get_disclosed_pitch_identity(...)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- 0. Preconditions (fail closed)
-- -----------------------------------------------------------------------------
DO $pre$
BEGIN
  IF CURRENT_USER IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION '025: must be executed as role postgres (got %).', CURRENT_USER
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.to_regclass('public.businesses') IS NULL
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regprocedure('public.current_user_role()') IS NULL
     OR pg_catalog.to_regprocedure('public.is_retailer()') IS NULL
     OR pg_catalog.to_regprocedure('public.is_business_owner(uuid)') IS NULL THEN
    RAISE EXCEPTION '025: Stage 0 and migration 002 objects must be applied first.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.businesses'::regclass
      AND a.attname = 'address'
      AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '025: migration 022 (businesses.address) must be applied first.'
      USING ERRCODE = 'P0001';
  END IF;

  IF pg_catalog.to_regclass('public.blind_pitches') IS NOT NULL
     OR pg_catalog.to_regclass('public.investor_interest_requests') IS NOT NULL
     OR pg_catalog.to_regclass('public.pitch_disclosure_consents') IS NOT NULL
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.pg_proc AS p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN (
           'upsert_blind_pitch',
           'set_blind_pitch_published',
           'express_pitch_interest',
           'decide_pitch_interest',
           'get_disclosed_pitch_identity'
         )
     ) THEN
    RAISE EXCEPTION '025: one or more Phase 2 Blind Pitch objects already exist; refusing to re-apply.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. Role & Active-Business Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_investor()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(public.current_user_role() = 'investor', false);
$$;

ALTER FUNCTION public.is_investor() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_investor() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_investor() TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------

-- 2A. Anonymized Blind Pitches (strictly zero PII columns; opt-in publishing)
CREATE TABLE public.blind_pitches (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  pitch_code text NOT NULL,
  sector text NOT NULL,
  sector_title text NOT NULL,
  coarse_location text NOT NULL,
  annual_revenue_range text NOT NULL,
  ebitda_margin_label text NOT NULL,
  growth_opportunity text NOT NULL,
  raise_amount_inr numeric(14,2) NOT NULL,
  raise_structure_label text NOT NULL,
  default_ticket_amount_inr numeric(14,2) NOT NULL,
  is_published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT blind_pitches_business_unique UNIQUE (business_id),
  CONSTRAINT blind_pitches_code_unique UNIQUE (pitch_code),
  CONSTRAINT blind_pitches_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT blind_pitches_code_format_check CHECK (pitch_code ~ '^RI-[0-9A-F]{8}$'),
  CONSTRAINT blind_pitches_sector_check CHECK (
    sector IN ('fmcg_kirana', 'pharmacy_wellness', 'electronics', 'apparel', 'food_cold_chain', 'other')
  ),
  CONSTRAINT blind_pitches_sector_title_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(sector_title)) BETWEEN 2 AND 120
  ),
  CONSTRAINT blind_pitches_coarse_location_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(coarse_location)) BETWEEN 2 AND 100
  ),
  CONSTRAINT blind_pitches_revenue_range_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(annual_revenue_range)) BETWEEN 2 AND 60
  ),
  CONSTRAINT blind_pitches_ebitda_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(ebitda_margin_label)) BETWEEN 2 AND 60
  ),
  CONSTRAINT blind_pitches_growth_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(growth_opportunity)) BETWEEN 10 AND 400
  ),
  CONSTRAINT blind_pitches_raise_amount_check CHECK (
    raise_amount_inr >= 50000 AND raise_amount_inr <= 500000000
  ),
  CONSTRAINT blind_pitches_raise_structure_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(raise_structure_label)) BETWEEN 2 AND 80
  ),
  CONSTRAINT blind_pitches_default_ticket_check CHECK (
    default_ticket_amount_inr >= 50000 AND default_ticket_amount_inr <= raise_amount_inr
  ),
  CONSTRAINT blind_pitches_published_at_check CHECK (
    (is_published = true AND published_at IS NOT NULL) OR is_published = false
  )
);

ALTER TABLE public.blind_pitches OWNER TO postgres;

CREATE INDEX idx_blind_pitches_published
  ON public.blind_pitches (is_published, sector, updated_at DESC)
  WHERE is_published = true;

-- 2B. Persistent Investor Interest Requests (strict state machine)
CREATE TABLE public.investor_interest_requests (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  pitch_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  pitch_code text NOT NULL,
  target_pitch_title text NOT NULL,
  investor_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  investor_name text NOT NULL,
  investor_firm text NOT NULL,
  proposed_amount_inr numeric(14,2) NOT NULL,
  proposed_terms_summary text NOT NULL,
  thesis text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  decision_idempotency_key uuid,
  decision_fingerprint text,
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT iir_pitch_business_fk
    FOREIGN KEY (pitch_id, business_id)
    REFERENCES public.blind_pitches(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT iir_pitch_investor_unique UNIQUE (pitch_id, investor_user_id),
  CONSTRAINT iir_investor_idempotency_unique UNIQUE (investor_user_id, idempotency_key),
  CONSTRAINT iir_code_format_check CHECK (pitch_code ~ '^RI-[0-9A-F]{8}$'),
  CONSTRAINT iir_target_title_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(target_pitch_title)) BETWEEN 2 AND 120
  ),
  CONSTRAINT iir_investor_name_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(investor_name)) BETWEEN 2 AND 200
  ),
  CONSTRAINT iir_investor_firm_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(investor_firm)) BETWEEN 2 AND 200
  ),
  CONSTRAINT iir_proposed_amount_check CHECK (
    proposed_amount_inr >= 50000 AND proposed_amount_inr <= 500000000
  ),
  CONSTRAINT iir_terms_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(proposed_terms_summary)) BETWEEN 2 AND 160
  ),
  CONSTRAINT iir_thesis_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(thesis)) BETWEEN 15 AND 1000
  ),
  CONSTRAINT iir_status_check CHECK (
    status IN ('pending', 'approved_disclosure', 'rejected')
  ),
  CONSTRAINT iir_request_fingerprint_check CHECK (
    request_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT iir_decision_fingerprint_check CHECK (
    decision_fingerprint IS NULL OR decision_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT iir_state_consistency_check CHECK (
    (
      status = 'pending'
      AND decided_at IS NULL
      AND decided_by IS NULL
      AND decision_idempotency_key IS NULL
      AND decision_fingerprint IS NULL
    )
    OR (
      status IN ('approved_disclosure', 'rejected')
      AND decided_at IS NOT NULL
      AND decision_idempotency_key IS NOT NULL
      AND decision_fingerprint IS NOT NULL
    )
  )
);

ALTER TABLE public.investor_interest_requests OWNER TO postgres;

CREATE UNIQUE INDEX idx_iir_business_decision_idempotency
  ON public.investor_interest_requests (business_id, decision_idempotency_key)
  WHERE decision_idempotency_key IS NOT NULL;

CREATE INDEX idx_iir_business_status_created
  ON public.investor_interest_requests (business_id, status, created_at DESC);

CREATE INDEX idx_iir_investor_created
  ON public.investor_interest_requests (investor_user_id, created_at DESC);

-- 2C. Append-Only Immutable Consent Audit Ledger
CREATE TABLE public.pitch_disclosure_consents (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.investor_interest_requests(id) ON DELETE RESTRICT,
  pitch_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  investor_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  consent_version text NOT NULL,
  consent_statement text NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT pdc_request_unique UNIQUE (request_id),
  CONSTRAINT pdc_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT pdc_pitch_business_fk
    FOREIGN KEY (pitch_id, business_id)
    REFERENCES public.blind_pitches(id, business_id)
    ON DELETE RESTRICT,
  CONSTRAINT pdc_version_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(consent_version)) BETWEEN 2 AND 40
  ),
  CONSTRAINT pdc_statement_len_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(consent_statement)) BETWEEN 10 AND 500
  ),
  CONSTRAINT pdc_fingerprint_check CHECK (
    request_fingerprint ~ '^[0-9a-f]{64}$'
  )
);

ALTER TABLE public.pitch_disclosure_consents OWNER TO postgres;

CREATE INDEX idx_pdc_business_granted
  ON public.pitch_disclosure_consents (business_id, granted_at DESC);

CREATE INDEX idx_pdc_investor_granted
  ON public.pitch_disclosure_consents (investor_user_id, granted_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Guard & Append-Only Triggers (no direct writes outside approved RPCs)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._bp_guard_pitches()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'TRUNCATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'blind_pitches rows cannot be deleted or truncated.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE'
     AND (pg_catalog.to_jsonb(NEW) - 'created_by') = (pg_catalog.to_jsonb(OLD) - 'created_by')
     AND NEW.created_by IS NULL THEN
    RETURN NEW;
  END IF;

  IF pg_catalog.current_setting('app.bp_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'blind_pitches must be modified only through approved RPCs.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE FUNCTION public._bp_guard_interest_requests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'TRUNCATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'investor_interest_requests rows cannot be deleted or truncated.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE'
     AND (pg_catalog.to_jsonb(NEW) - 'decided_by') = (pg_catalog.to_jsonb(OLD) - 'decided_by')
     AND NEW.decided_by IS NULL THEN
    RETURN NEW;
  END IF;

  IF pg_catalog.current_setting('app.bp_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'investor_interest_requests must be modified only through approved RPCs.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Interest request decision is final and cannot be changed from %.', OLD.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE FUNCTION public._bp_guard_consents()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'TRUNCATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pitch_disclosure_consents is append-only and cannot be deleted or truncated.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (pg_catalog.to_jsonb(NEW) - 'granted_by') = (pg_catalog.to_jsonb(OLD) - 'granted_by')
       AND NEW.granted_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'pitch_disclosure_consents is append-only and cannot be updated.'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.current_setting('app.bp_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'pitch_disclosure_consents must be written only through decide_pitch_interest.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$fn$;

ALTER FUNCTION public._bp_guard_pitches() OWNER TO postgres;
ALTER FUNCTION public._bp_guard_interest_requests() OWNER TO postgres;
ALTER FUNCTION public._bp_guard_consents() OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public._bp_guard_pitches(),
  public._bp_guard_interest_requests(),
  public._bp_guard_consents()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_bp_guard_pitches
  BEFORE INSERT OR UPDATE OR DELETE ON public.blind_pitches
  FOR EACH ROW EXECUTE FUNCTION public._bp_guard_pitches();

CREATE TRIGGER trg_bp_guard_pitches_truncate
  BEFORE TRUNCATE ON public.blind_pitches
  FOR EACH STATEMENT EXECUTE FUNCTION public._bp_guard_pitches();

CREATE TRIGGER trg_bp_guard_interest_requests
  BEFORE INSERT OR UPDATE OR DELETE ON public.investor_interest_requests
  FOR EACH ROW EXECUTE FUNCTION public._bp_guard_interest_requests();

CREATE TRIGGER trg_bp_guard_interest_requests_truncate
  BEFORE TRUNCATE ON public.investor_interest_requests
  FOR EACH STATEMENT EXECUTE FUNCTION public._bp_guard_interest_requests();

CREATE TRIGGER trg_bp_guard_consents
  BEFORE INSERT OR UPDATE OR DELETE ON public.pitch_disclosure_consents
  FOR EACH ROW EXECUTE FUNCTION public._bp_guard_consents();

CREATE TRIGGER trg_bp_guard_consents_truncate
  BEFORE TRUNCATE ON public.pitch_disclosure_consents
  FOR EACH STATEMENT EXECUTE FUNCTION public._bp_guard_consents();

-- Internal boolean helper so investor RLS on `blind_pitches` can filter out
-- archived/inactive businesses without granting investors any access to `businesses`.
-- Requires a published blind pitch so calling it directly cannot probe unpublished business UUIDs.
CREATE FUNCTION public._bp_business_is_active(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.businesses AS b
    INNER JOIN public.blind_pitches AS bp
      ON bp.business_id = b.id
     AND bp.is_published = true
    WHERE b.id = p_business_id
      AND b.is_active = true
      AND b.archived_at IS NULL
  );
$$;

ALTER FUNCTION public._bp_business_is_active(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._bp_business_is_active(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._bp_business_is_active(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. RLS Policies & Minimum Table Privileges
-- -----------------------------------------------------------------------------
ALTER TABLE public.blind_pitches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investor_interest_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pitch_disclosure_consents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.blind_pitches,
  public.investor_interest_requests,
  public.pitch_disclosure_consents
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.blind_pitches,
  public.investor_interest_requests,
  public.pitch_disclosure_consents
  TO authenticated, service_role;

-- blind_pitches: owner sees own pitch; investors see ONLY genuinely published pitches of active businesses
CREATE POLICY blind_pitches_select_owner
  ON public.blind_pitches
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY blind_pitches_select_investor_published
  ON public.blind_pitches
  FOR SELECT
  TO authenticated
  USING (
    public.is_investor()
    AND is_published = true
    AND public._bp_business_is_active(business_id)
  );

-- investor_interest_requests: investor sees own requests; retailer sees requests for own business
CREATE POLICY iir_select_investor_own
  ON public.investor_interest_requests
  FOR SELECT
  TO authenticated
  USING (public.is_investor() AND investor_user_id = auth.uid());

CREATE POLICY iir_select_retailer_own
  ON public.investor_interest_requests
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

-- pitch_disclosure_consents: owner and consented investor can read their own consent audit record
CREATE POLICY pdc_select_retailer_own
  ON public.pitch_disclosure_consents
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY pdc_select_investor_own
  ON public.pitch_disclosure_consents
  FOR SELECT
  TO authenticated
  USING (public.is_investor() AND investor_user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 5. Hardened Public RPCs (SECURITY DEFINER, empty search_path, lock_timeout 5s)
-- -----------------------------------------------------------------------------

-- 5A. Retailer creates or updates their anonymized pitch (explicit opt-in to publish)
CREATE FUNCTION public.upsert_blind_pitch(
  p_business_id uuid,
  p_sector_title text,
  p_coarse_location text,
  p_annual_revenue_range text,
  p_ebitda_margin_label text,
  p_growth_opportunity text,
  p_raise_amount_inr numeric,
  p_raise_structure_label text,
  p_default_ticket_amount_inr numeric,
  p_is_published boolean DEFAULT false
)
RETURNS public.blind_pitches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_business public.businesses%ROWTYPE;
  v_pitch_code text;
  v_sector_title text := pg_catalog.btrim(COALESCE(p_sector_title, ''));
  v_coarse_location text := pg_catalog.btrim(COALESCE(p_coarse_location, ''));
  v_revenue_range text := pg_catalog.btrim(COALESCE(p_annual_revenue_range, ''));
  v_ebitda_label text := pg_catalog.btrim(COALESCE(p_ebitda_margin_label, ''));
  v_growth text := pg_catalog.btrim(COALESCE(p_growth_opportunity, ''));
  v_structure text := pg_catalog.btrim(COALESCE(p_raise_structure_label, ''));
  v_publish boolean := COALESCE(p_is_published, false);
  v_now timestamptz := pg_catalog.now();
  v_row public.blind_pitches%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Only authenticated retailers may manage blind pitches.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.profiles AS p WHERE p.id = v_uid FOR SHARE;

  SELECT b.* INTO v_business
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
    AND b.archived_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.char_length(v_sector_title) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'sector_title must be between 2 and 120 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_coarse_location) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'coarse_location must be between 2 and 100 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_revenue_range) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'annual_revenue_range must be between 2 and 60 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_ebitda_label) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'ebitda_margin_label must be between 2 and 60 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_growth) NOT BETWEEN 10 AND 400 THEN
    RAISE EXCEPTION 'growth_opportunity must be between 10 and 400 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_structure) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'raise_structure_label must be between 2 and 80 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_raise_amount_inr IS NULL OR p_raise_amount_inr < 50000 OR p_raise_amount_inr > 500000000 THEN
    RAISE EXCEPTION 'raise_amount_inr must be between 50,000 and 500,000,000.' USING ERRCODE = '22023';
  END IF;
  IF p_default_ticket_amount_inr IS NULL
     OR p_default_ticket_amount_inr < 50000
     OR p_default_ticket_amount_inr > p_raise_amount_inr THEN
    RAISE EXCEPTION 'default_ticket_amount_inr must be between 50,000 and raise_amount_inr.' USING ERRCODE = '22023';
  END IF;

  v_pitch_code := 'RI-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(p_business_id::text, '-', ''), 1, 8));

  BEGIN
    PERFORM pg_catalog.set_config('app.bp_write', 'on', true);

    INSERT INTO public.blind_pitches (
      business_id,
      pitch_code,
      sector,
      sector_title,
      coarse_location,
      annual_revenue_range,
      ebitda_margin_label,
      growth_opportunity,
      raise_amount_inr,
      raise_structure_label,
      default_ticket_amount_inr,
      is_published,
      published_at,
      created_by,
      created_at,
      updated_at
    )
    VALUES (
      p_business_id,
      v_pitch_code,
      v_business.business_category,
      v_sector_title,
      v_coarse_location,
      v_revenue_range,
      v_ebitda_label,
      v_growth,
      pg_catalog.round(p_raise_amount_inr, 2),
      v_structure,
      pg_catalog.round(p_default_ticket_amount_inr, 2),
      v_publish,
      CASE WHEN v_publish THEN v_now ELSE NULL END,
      v_uid,
      v_now,
      v_now
    )
    ON CONFLICT (business_id) DO UPDATE SET
      sector = EXCLUDED.sector,
      sector_title = EXCLUDED.sector_title,
      coarse_location = EXCLUDED.coarse_location,
      annual_revenue_range = EXCLUDED.annual_revenue_range,
      ebitda_margin_label = EXCLUDED.ebitda_margin_label,
      growth_opportunity = EXCLUDED.growth_opportunity,
      raise_amount_inr = EXCLUDED.raise_amount_inr,
      raise_structure_label = EXCLUDED.raise_structure_label,
      default_ticket_amount_inr = EXCLUDED.default_ticket_amount_inr,
      is_published = EXCLUDED.is_published,
      published_at = CASE
        WHEN EXCLUDED.is_published THEN COALESCE(public.blind_pitches.published_at, v_now)
        ELSE public.blind_pitches.published_at
      END,
      updated_at = v_now
    RETURNING * INTO v_row;

    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
    RAISE;
  END;

  RETURN v_row;
END;
$fn$;

-- 5B. Retailer toggles publish / unpublish state explicitly
CREATE FUNCTION public.set_blind_pitch_published(
  p_business_id uuid,
  p_is_published boolean
)
RETURNS public.blind_pitches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_row public.blind_pitches%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Only authenticated retailers may publish or unpublish a blind pitch.'
      USING ERRCODE = '42501';
  END IF;
  IF p_is_published IS NULL THEN
    RAISE EXCEPTION 'p_is_published must not be null.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.profiles AS p WHERE p.id = v_uid FOR SHARE;

  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
    AND b.archived_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    PERFORM pg_catalog.set_config('app.bp_write', 'on', true);

    UPDATE public.blind_pitches AS bp
    SET
      is_published = p_is_published,
      published_at = CASE WHEN p_is_published THEN COALESCE(bp.published_at, v_now) ELSE bp.published_at END,
      updated_at = v_now
    WHERE bp.business_id = p_business_id
    RETURNING * INTO v_row;

    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
    RAISE;
  END;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'No blind pitch exists for this business yet.' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_row;
END;
$fn$;

-- 5C. Investor submits persistent, idempotent interest request on a published pitch
CREATE FUNCTION public.express_pitch_interest(
  p_idempotency_key uuid,
  p_pitch_id uuid,
  p_proposed_amount_inr numeric,
  p_thesis text
)
RETURNS public.investor_interest_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_pitch public.blind_pitches%ROWTYPE;
  v_thesis text := pg_catalog.btrim(COALESCE(p_thesis, ''));
  v_amount numeric(14,2);
  v_investor_name text;
  v_investor_firm text;
  v_terms text;
  v_fingerprint text;
  v_existing public.investor_interest_requests%ROWTYPE;
  v_row public.investor_interest_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_investor() THEN
    RAISE EXCEPTION 'Only authenticated investors may express interest in a pitch.'
      USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key is required.' USING ERRCODE = '22023';
  END IF;
  IF p_pitch_id IS NULL THEN
    RAISE EXCEPTION 'p_pitch_id is required.' USING ERRCODE = '22023';
  END IF;
  IF p_proposed_amount_inr IS NULL OR p_proposed_amount_inr < 50000 OR p_proposed_amount_inr > 500000000 THEN
    RAISE EXCEPTION 'proposed_amount_inr must be between 50,000 and 500,000,000.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_thesis) NOT BETWEEN 15 AND 1000 THEN
    RAISE EXCEPTION 'thesis must be between 15 and 1000 characters.' USING ERRCODE = '22023';
  END IF;

  v_amount := pg_catalog.round(p_proposed_amount_inr, 2);

  -- Profile-first lock ordering: FOR UPDATE serializes concurrent retries from the same investor
  SELECT p.* INTO v_profile
  FROM public.profiles AS p
  WHERE p.id = v_uid
  FOR UPDATE;

  IF NOT FOUND OR v_profile.role IS DISTINCT FROM 'investor' THEN
    RAISE EXCEPTION 'Investor profile not found or access denied.' USING ERRCODE = '42501';
  END IF;

  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.concat_ws('|', 'express_pitch_interest', v_uid::text, p_pitch_id::text, v_amount::text, v_thesis),
        'UTF8'
      )
    ),
    'hex'
  );

  -- Idempotency replay check
  SELECT r.* INTO v_existing
  FROM public.investor_interest_requests AS r
  WHERE r.investor_user_id = v_uid
    AND r.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_fingerprint = v_fingerprint THEN
      RETURN v_existing;
    END IF;
    RAISE EXCEPTION 'Idempotency key already used with different request details.'
      USING ERRCODE = '22023';
  END IF;

  -- Verify pitch is genuinely published and belongs to an active business
  SELECT bp.* INTO v_pitch
  FROM public.blind_pitches AS bp
  WHERE bp.id = p_pitch_id
    AND bp.is_published = true
  FOR SHARE;

  IF NOT FOUND OR NOT public._bp_business_is_active(v_pitch.business_id) THEN
    RAISE EXCEPTION 'Published pitch not found or no longer active.'
      USING ERRCODE = '42501';
  END IF;

  -- Prevent duplicate interest from same investor on same pitch
  IF EXISTS (
    SELECT 1
    FROM public.investor_interest_requests AS r
    WHERE r.pitch_id = p_pitch_id
      AND r.investor_user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You have already submitted interest for this pitch.'
      USING ERRCODE = '23505';
  END IF;

  v_investor_name := pg_catalog.btrim(COALESCE(v_profile.full_name, ''));
  IF pg_catalog.char_length(v_investor_name) < 2 THEN
    v_investor_name := 'Verified Investor';
  END IF;

  v_investor_firm := pg_catalog.btrim(COALESCE(v_profile.organization_name, ''));
  IF pg_catalog.char_length(v_investor_firm) < 2 THEN
    v_investor_firm := 'Independent Investor';
  END IF;

  v_terms := pg_catalog.left('₹' || v_amount::text || ', ' || v_pitch.raise_structure_label, 160);

  BEGIN
    PERFORM pg_catalog.set_config('app.bp_write', 'on', true);

    INSERT INTO public.investor_interest_requests (
      pitch_id,
      business_id,
      pitch_code,
      target_pitch_title,
      investor_user_id,
      investor_name,
      investor_firm,
      proposed_amount_inr,
      proposed_terms_summary,
      thesis,
      status,
      idempotency_key,
      request_fingerprint
    )
    VALUES (
      v_pitch.id,
      v_pitch.business_id,
      v_pitch.pitch_code,
      v_pitch.sector_title,
      v_uid,
      v_investor_name,
      v_investor_firm,
      v_amount,
      v_terms,
      v_thesis,
      'pending',
      p_idempotency_key,
      v_fingerprint
    )
    RETURNING * INTO v_row;

    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
    RAISE;
  END;

  RETURN v_row;
END;
$fn$;

-- 5D. Retailer approves (with explicit consent audit) or rejects a pending interest request
CREATE FUNCTION public.decide_pitch_interest(
  p_idempotency_key uuid,
  p_request_id uuid,
  p_decision text,
  p_consent_accepted boolean DEFAULT false,
  p_consent_version text DEFAULT 'v1-2026-12'
)
RETURNS public.investor_interest_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := pg_catalog.btrim(COALESCE(p_decision, ''));
  v_consent_version text := pg_catalog.btrim(COALESCE(p_consent_version, ''));
  v_consent_statement text := 'I explicitly authorize disclosing my verified business identity and contact details to this investor.';
  v_req public.investor_interest_requests%ROWTYPE;
  v_existing public.investor_interest_requests%ROWTYPE;
  v_fingerprint text;
  v_now timestamptz := pg_catalog.now();
  v_row public.investor_interest_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Only authenticated retailers may decide interest requests.'
      USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'p_idempotency_key and p_request_id are required.' USING ERRCODE = '22023';
  END IF;
  IF v_decision NOT IN ('approved_disclosure', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved_disclosure or rejected.' USING ERRCODE = '22023';
  END IF;
  IF v_decision = 'approved_disclosure' AND p_consent_accepted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Explicit owner consent is required before approving identity disclosure.'
      USING ERRCODE = '22023';
  END IF;
  IF v_decision = 'approved_disclosure' AND pg_catalog.char_length(v_consent_version) NOT BETWEEN 2 AND 40 THEN
    RAISE EXCEPTION 'consent_version must be between 2 and 40 characters.' USING ERRCODE = '22023';
  END IF;

  -- Profile-first canonical lock ordering: profiles -> businesses -> investor_interest_requests
  PERFORM 1 FROM public.profiles AS p WHERE p.id = v_uid FOR SHARE;

  SELECT r.business_id INTO v_req.business_id
  FROM public.investor_interest_requests AS r
  WHERE r.id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interest request not found or access denied.' USING ERRCODE = '42501';
  END IF;

  -- Verify active business ownership strictly server-side before locking request row
  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = v_req.business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
    AND b.archived_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interest request not found or access denied.' USING ERRCODE = '42501';
  END IF;

  SELECT r.* INTO v_req
  FROM public.investor_interest_requests AS r
  WHERE r.id = p_request_id
    AND r.business_id = v_req.business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Interest request not found or access denied.' USING ERRCODE = '42501';
  END IF;

  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.concat_ws(
          '|',
          'decide_pitch_interest',
          v_uid::text,
          p_request_id::text,
          v_decision,
          COALESCE(p_consent_accepted, false)::text,
          CASE WHEN v_decision = 'approved_disclosure' THEN v_consent_version ELSE '' END
        ),
        'UTF8'
      )
    ),
    'hex'
  );

  -- Idempotency replay check
  SELECT r.* INTO v_existing
  FROM public.investor_interest_requests AS r
  WHERE r.business_id = v_req.business_id
    AND r.decision_idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.id = p_request_id AND v_existing.decision_fingerprint = v_fingerprint THEN
      RETURN v_existing;
    END IF;
    RAISE EXCEPTION 'Decision idempotency key already used with different parameters.'
      USING ERRCODE = '22023';
  END IF;

  -- Strict state-transition guard: only pending requests can be decided
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Interest request has already been decided (%).', v_req.status
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    PERFORM pg_catalog.set_config('app.bp_write', 'on', true);

    UPDATE public.investor_interest_requests AS r
    SET
      status = v_decision,
      decided_at = v_now,
      decided_by = v_uid,
      decision_idempotency_key = p_idempotency_key,
      decision_fingerprint = v_fingerprint,
      updated_at = v_now
    WHERE r.id = p_request_id
    RETURNING * INTO v_row;

    IF v_decision = 'approved_disclosure' THEN
      INSERT INTO public.pitch_disclosure_consents (
        request_id,
        pitch_id,
        business_id,
        investor_user_id,
        granted_by,
        consent_version,
        consent_statement,
        idempotency_key,
        request_fingerprint,
        granted_at
      )
      VALUES (
        v_row.id,
        v_row.pitch_id,
        v_row.business_id,
        v_row.investor_user_id,
        v_uid,
        v_consent_version,
        v_consent_statement,
        p_idempotency_key,
        v_fingerprint,
        v_now
      );
    END IF;

    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.bp_write', 'off', true);
    RAISE;
  END;

  RETURN v_row;
END;
$fn$;

-- 5E. Consent-gated identity disclosure RPC (never leaks business PII before verified consent)
CREATE FUNCTION public.get_disclosed_pitch_identity(
  p_request_id uuid
)
RETURNS TABLE (
  request_id uuid,
  pitch_code text,
  store_name text,
  legal_name text,
  owner_name text,
  city text,
  state text,
  address text,
  contact_email text,
  contact_phone text,
  consent_version text,
  consent_granted_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'p_request_id is required.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    r.id AS request_id,
    r.pitch_code,
    b.store_name,
    b.legal_name,
    b.owner_name,
    b.city,
    b.state,
    b.address,
    b.contact_email,
    b.contact_phone,
    c.consent_version,
    c.granted_at AS consent_granted_at
  FROM public.investor_interest_requests AS r
  INNER JOIN public.pitch_disclosure_consents AS c
    ON c.request_id = r.id
   AND c.business_id = r.business_id
   AND c.investor_user_id = r.investor_user_id
  INNER JOIN public.businesses AS b
    ON b.id = r.business_id
   AND b.is_active = true
   AND b.archived_at IS NULL
  WHERE r.id = p_request_id
    AND r.status = 'approved_disclosure'
    AND (
      (public.is_investor() AND r.investor_user_id = v_uid)
      OR (public.is_retailer() AND b.owner_user_id = v_uid)
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Disclosed business identity is not available for this request.'
      USING ERRCODE = '42501';
  END IF;
END;
$fn$;

-- Explicit ownership & least-privilege grants on all 5 public RPCs
ALTER FUNCTION public.upsert_blind_pitch(uuid, text, text, text, text, text, numeric, text, numeric, boolean) OWNER TO postgres;
ALTER FUNCTION public.set_blind_pitch_published(uuid, boolean) OWNER TO postgres;
ALTER FUNCTION public.express_pitch_interest(uuid, uuid, numeric, text) OWNER TO postgres;
ALTER FUNCTION public.decide_pitch_interest(uuid, uuid, text, boolean, text) OWNER TO postgres;
ALTER FUNCTION public.get_disclosed_pitch_identity(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public.upsert_blind_pitch(uuid, text, text, text, text, text, numeric, text, numeric, boolean),
  public.set_blind_pitch_published(uuid, boolean),
  public.express_pitch_interest(uuid, uuid, numeric, text),
  public.decide_pitch_interest(uuid, uuid, text, boolean, text),
  public.get_disclosed_pitch_identity(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.upsert_blind_pitch(uuid, text, text, text, text, text, numeric, text, numeric, boolean),
  public.set_blind_pitch_published(uuid, boolean),
  public.express_pitch_interest(uuid, uuid, numeric, text),
  public.decide_pitch_interest(uuid, uuid, text, boolean, text),
  public.get_disclosed_pitch_identity(uuid)
  TO authenticated;

COMMIT;
