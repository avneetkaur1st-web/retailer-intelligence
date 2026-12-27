-- =============================================================================
-- Migration: 024_ml_weekly_sales_history_rpc.sql
-- Purpose: Server-side 26-week per-SKU sales & stockout aggregation RPC for
--          browser ML v4 inference, eliminating the 200-movement feed cap on
--          high-volume retail stores.
--
-- Requires: migration 013 (inventory_movements.movement_seq).
-- Not yet applied or run against any database.
--
-- Security & Safety:
--   - Read-only (STABLE) function; does not mutate any table.
--   - Enforces strict owner isolation via public.businesses.owner_user_id = auth.uid().
--   - Fixed search_path = '' and least-privilege GRANT EXECUTE TO authenticated.
-- =============================================================================
BEGIN;

-- One jsonb array, not a row set: the API cuts a row set off at its row limit
-- (1,000 by default), and a single call also reads one consistent "now".
-- An earlier draft of this function returned rows, so it is dropped first.
DROP FUNCTION IF EXISTS public.get_ml_weekly_sales_history(uuid, integer);

CREATE FUNCTION public.get_ml_weekly_sales_history(
  p_business_id uuid,
  p_weeks integer DEFAULT 26
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_weeks integer := LEAST(52, GREATEST(1, COALESCE(p_weeks, 26)));
  v_now timestamptz := pg_catalog.now();
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Only authenticated retailers may read ML weekly sales history.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.businesses AS b
    WHERE b.id = p_business_id
      AND b.owner_user_id = auth.uid()
      AND b.is_active = true
  ) THEN
    RAISE EXCEPTION 'Business not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  -- Week 0 is the last 7 days. A week is listed when stock moved in it, or
  -- when it began with nothing in stock. Any other week had no sales.
  WITH activity AS (
    SELECT
      m.product_id,
      pg_catalog.floor(EXTRACT(EPOCH FROM (v_now - m.created_at)) / 604800.0)::integer AS week_offset,
      -- Customer returns come off the sales of the week they are recorded in.
      GREATEST(
        0,
        COALESCE(pg_catalog.sum(pg_catalog.abs(m.quantity_delta)) FILTER (WHERE m.movement_type = 'sale'), 0)
          - COALESCE(pg_catalog.sum(pg_catalog.abs(m.quantity_delta)) FILTER (WHERE m.movement_type = 'return'), 0)
      )::numeric(14,3) AS qty_sold,
      (pg_catalog.count(*) FILTER (WHERE m.movement_type = 'sale'))::integer AS tx_count,
      pg_catalog.bool_or(m.stock_after <= 0) AS hit_zero,
      pg_catalog.max(m.created_at) FILTER (WHERE m.movement_type = 'sale') AS last_sale_at
    FROM public.inventory_movements AS m
    WHERE m.business_id = p_business_id
      AND m.created_at > v_now - pg_catalog.make_interval(hours => v_weeks * 168)
      AND m.created_at <= v_now
    GROUP BY 1, 2
  ),
  weeks AS (
    SELECT p.product_id, w.week_offset
    FROM (
      SELECT DISTINCT m.product_id
      FROM public.inventory_movements AS m
      WHERE m.business_id = p_business_id
    ) AS p
    CROSS JOIN pg_catalog.generate_series(0, v_weeks - 1) AS w(week_offset)
  ),
  history AS (
    SELECT
      w.product_id,
      w.week_offset,
      COALESCE(a.qty_sold, 0) AS qty_sold,
      COALESCE(a.tx_count, 0) AS tx_count,
      COALESCE(a.hit_zero, false) OR COALESCE(opening.stock_after <= 0, false) AS had_stockout,
      a.last_sale_at,
      a.product_id IS NOT NULL AS has_activity
    FROM weeks AS w
    LEFT JOIN activity AS a
      ON a.product_id = w.product_id AND a.week_offset = w.week_offset
    -- The stock left by the last movement before this week began.
    LEFT JOIN LATERAL (
      SELECT m.stock_after
      FROM public.inventory_movements AS m
      WHERE m.business_id = p_business_id
        AND m.product_id = w.product_id
        AND m.created_at <= v_now - pg_catalog.make_interval(hours => (w.week_offset + 1) * 168)
      ORDER BY m.movement_seq DESC
      LIMIT 1
    ) AS opening ON true
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'product_id', h.product_id,
        'week_offset', h.week_offset,
        'qty_sold', h.qty_sold,
        'tx_count', h.tx_count,
        'had_stockout', h.had_stockout,
        'last_sale_at', h.last_sale_at
      )
      ORDER BY h.product_id, h.week_offset
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM history AS h
  WHERE h.has_activity OR h.had_stockout;

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.get_ml_weekly_sales_history(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ml_weekly_sales_history(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ml_weekly_sales_history(uuid, integer) TO authenticated;

COMMIT;
