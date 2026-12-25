-- =============================================================================
-- Migration: 015_ml_weekly_sales_history_rpc.sql
-- Purpose: Server-side 26-week per-SKU sales & stockout aggregation RPC for
--          browser ML v4 inference, eliminating the 200-movement feed cap on
--          high-volume retail stores.
--
-- Security & Safety:
--   - Read-only (STABLE) function; does not mutate any table.
--   - Enforces strict owner isolation via public.businesses.owner_user_id = auth.uid().
--   - Fixed search_path = '' and least-privilege GRANT EXECUTE TO authenticated.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.get_ml_weekly_sales_history(
  p_business_id uuid,
  p_weeks integer DEFAULT 26
)
RETURNS TABLE (
  product_id uuid,
  week_offset integer,
  qty_sold numeric(14,3),
  tx_count integer,
  had_stockout boolean,
  last_sale_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_weeks integer := LEAST(52, GREATEST(1, COALESCE(p_weeks, 26)));
  v_now timestamptz := pg_catalog.now();
  v_cutoff timestamptz := v_now - pg_catalog.make_interval(days => v_weeks * 7);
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

  RETURN QUERY
  SELECT
    m.product_id,
    FLOOR(EXTRACT(EPOCH FROM (v_now - m.created_at)) / 604800.0)::integer AS week_offset,
    COALESCE(SUM(ABS(m.quantity_delta)) FILTER (WHERE m.movement_type = 'sale'), 0)::numeric(14,3) AS qty_sold,
    COUNT(*) FILTER (WHERE m.movement_type = 'sale')::integer AS tx_count,
    BOOL_OR(m.stock_after <= 0) AS had_stockout,
    MAX(m.created_at) FILTER (WHERE m.movement_type = 'sale') AS last_sale_at
  FROM public.inventory_movements AS m
  WHERE m.business_id = p_business_id
    AND m.created_at >= v_cutoff
    AND m.created_at <= v_now
  GROUP BY
    m.product_id,
    FLOOR(EXTRACT(EPOCH FROM (v_now - m.created_at)) / 604800.0)::integer
  HAVING
    FLOOR(EXTRACT(EPOCH FROM (v_now - m.created_at)) / 604800.0)::integer BETWEEN 0 AND (v_weeks - 1)
  ORDER BY m.product_id, week_offset;
END;
$$;

ALTER FUNCTION public.get_ml_weekly_sales_history(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ml_weekly_sales_history(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ml_weekly_sales_history(uuid, integer) TO authenticated;

COMMIT;
