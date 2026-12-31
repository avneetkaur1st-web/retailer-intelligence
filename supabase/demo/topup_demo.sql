-- =============================================================================
-- Adds fictional sales from the day after the last demo sale up to now, so the
-- dashboard has recent figures. Run in the SQL Editor (role postgres), for
-- example on the morning of a presentation, after 09:00 India time. Safe to
-- repeat: a day that already has sales gets no more. Disables nothing.
-- =============================================================================
BEGIN;

DO $topup$
DECLARE
  v_business uuid;
  v_owner uuid;
  v_last date;
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_added integer := 0;
BEGIN
  SELECT b.id, b.owner_user_id INTO v_business, v_owner
  FROM demo_private.demo_business AS d
  JOIN public.businesses AS b ON b.id = d.business_id;
  IF v_business IS NULL THEN
    RAISE EXCEPTION 'No demo business is registered. Run seed_demo.sql first.';
  END IF;

  SELECT (pg_catalog.max(s.created_at) AT TIME ZONE 'Asia/Kolkata')::date INTO v_last
  FROM public.sales AS s WHERE s.business_id = v_business;

  IF v_last < v_today THEN
    v_added := demo_private.add_sales(v_business, v_owner, v_last + 1, v_today);
    PERFORM demo_private.set_low_stock(v_business, v_owner);
  END IF;
  RAISE NOTICE 'Demo sales added: %', v_added;
END
$topup$;

COMMIT;
