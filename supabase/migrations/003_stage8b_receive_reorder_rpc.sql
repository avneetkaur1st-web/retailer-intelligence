-- =============================================================================
-- Migration: 003_stage8b_receive_reorder_rpc.sql
-- Stage 8B: Atomic Reorder Receipt RPC (public.receive_reorder_item)
--
-- Prerequisites:
--   - Stage 0 auth migration (public.profiles) and Stage 7B migration
--     (002_stage7b_business_inventory.sql) have been executed.
--   - Intended to be executed in Supabase PostgreSQL (PG 15+) as role `postgres`.
--
-- Purpose:
--   - Atomically mark an `ordered` reorder_queue_items record as `received` AND
--     restock the active product strictly through `public.adjust_inventory_stock()`.
--   - Prevents partial failures (stock incremented without marking received, or
--     terminal `received` status locked without incrementing stock) and blocks
--     double-receiving under concurrent requests.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.receive_reorder_item(
  p_reorder_id uuid,
  p_received_quantity numeric,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_reorder public.reorder_queue_items%ROWTYPE;
  v_product_active boolean;
  v_clean_note text;
  v_effective_queue_note text;
  v_movement_note text;
  v_adjust_result jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Authenticated retailer account required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_reorder_id IS NULL THEN
    RAISE EXCEPTION 'p_reorder_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_received_quantity IS NULL
    OR NOT (p_received_quantity > 0 AND p_received_quantity <= 999999999.999) THEN
    RAISE EXCEPTION 'p_received_quantity must be a finite positive number within bounds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_received_quantity <> pg_catalog.round(p_received_quantity, 3) THEN
    RAISE EXCEPTION 'p_received_quantity supports at most 3 decimal places.'
      USING ERRCODE = '22023';
  END IF;

  -- Enforce 300-character limit so the note satisfies both reorder_queue_items (<= 300)
  -- and inventory_movements (<= 500, even with movement context prefix).
  v_clean_note := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  IF v_clean_note IS NOT NULL AND pg_catalog.char_length(v_clean_note) > 300 THEN
    RAISE EXCEPTION 'Receiving note must be 300 characters or fewer.'
      USING ERRCODE = '22023';
  END IF;

  -- Lock order matches Stage 7B hierarchy: businesses -> reorder_queue_items -> products.
  PERFORM 1
  FROM public.reorder_queue_items AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_reorder_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR SHARE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.*
  INTO v_reorder
  FROM public.reorder_queue_items AS r
  JOIN public.businesses AS b ON b.id = r.business_id
  WHERE r.id = p_reorder_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reorder item not found or access denied.'
      USING ERRCODE = '42501';
  END IF;

  IF v_reorder.status <> 'ordered' THEN
    RAISE EXCEPTION 'Only ordered reorder items can be received (current status: %).', v_reorder.status
      USING ERRCODE = '22023';
  END IF;

  SELECT p.is_active
  INTO v_product_active
  FROM public.products AS p
  WHERE p.id = v_reorder.product_id
    AND p.business_id = v_reorder.business_id
  FOR UPDATE OF p;

  IF NOT FOUND OR v_product_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cannot receive reorder for an archived or missing product. Reactivate the product or cancel this reorder.'
      USING ERRCODE = '22023';
  END IF;

  v_effective_queue_note := COALESCE(v_clean_note, v_reorder.note);
  v_movement_note := CASE
    WHEN v_effective_queue_note IS NOT NULL THEN 'Reorder receipt: ' || v_effective_queue_note
    ELSE 'Reorder receipt'
  END;

  -- Delegate stock update and immutable audit movement creation to adjust_inventory_stock.
  v_adjust_result := public.adjust_inventory_stock(
    v_reorder.product_id,
    p_received_quantity,
    'restock',
    v_movement_note
  );

  -- Transition ordered -> received in the same transaction; protect_reorder_queue_columns()
  -- permits ordered -> received and freezes all future updates to this row.
  UPDATE public.reorder_queue_items
  SET
    status = 'received',
    note = v_effective_queue_note
  WHERE id = v_reorder.id;

  RETURN pg_catalog.jsonb_build_object(
    'reorder_id', v_reorder.id,
    'product_id', v_reorder.product_id,
    'movement_id', v_adjust_result->'movement_id',
    'stock_before', v_adjust_result->'stock_before',
    'stock_after', v_adjust_result->'stock_after',
    'status', 'received'
  );
END;
$$;

ALTER FUNCTION public.receive_reorder_item(uuid, numeric, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.receive_reorder_item(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.receive_reorder_item(uuid, numeric, text) TO authenticated;

COMMIT;
