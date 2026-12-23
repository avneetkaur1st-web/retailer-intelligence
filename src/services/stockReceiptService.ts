import { supabase } from '../lib/supabase.ts'
import { isOutcomeUnknown, mapInventorySupabaseError } from './inventoryService.ts'

export interface PurchaseUnit {
  id: string
  label: string
  factor: string
}

export async function loadPurchaseUnits(productId: string) {
  if (!supabase) return { units: [], error: 'Supabase is not configured.' }
  const { data, error } = await supabase.from('product_purchase_units')
    .select('id, purchase_label, conversion_factor')
    .eq('product_id', productId).order('created_at', { ascending: false })
  return {
    units: (data ?? []).map((row): PurchaseUnit => ({
      id: row.id, label: row.purchase_label, factor: String(row.conversion_factor),
    })),
    error: error ? mapInventorySupabaseError(error) : null,
  }
}

export async function definePurchaseUnit(productId: string, label: string, standardCode: string | null, factor: string) {
  if (!supabase) return { error: 'Supabase is not configured.' }
  const { error } = await supabase.rpc('define_product_purchase_unit', {
    p_product_id: productId, p_label: label, p_standard_code: standardCode, p_factor: factor,
  })
  return { error: error ? mapInventorySupabaseError(error) : null }
}

export async function recordStockReceipt(params: {
  requestKey: string; productId: string; quantity: number; note: string | null
  purchaseUnitId: string | null; purchaseUnitCost: number
}): Promise<{ result: { quantity: number; replayed: boolean } | null; error: string | null }> {
  if (!supabase) return { result: null, error: 'Supabase is not configured.' }
  const unknown = 'Receipt outcome is unconfirmed. Retry the same inputs to reuse the request key.'
  try {
    const { data, error } = await supabase.rpc('record_stock_receipt', {
      p_idempotency_key: params.requestKey, p_product_id: params.productId,
      p_received_quantity: params.quantity, p_note: params.note,
      p_purchase_unit_id: params.purchaseUnitId, p_purchase_unit_cost: params.purchaseUnitCost,
    })
    if (error || !data) return { result: null, error: !error || isOutcomeUnknown(error) ? unknown : mapInventorySupabaseError(error) }
    return { result: { quantity: Number(data.quantity), replayed: Boolean(data.replayed) }, error: null }
  } catch (error) {
    return { result: null, error: isOutcomeUnknown(error) ? unknown : mapInventorySupabaseError(error) }
  }
}

export async function upgradeBusinessToManufacturing(businessId: string) {
  if (!supabase) return { error: 'Supabase is not configured.' }
  const { error } = await supabase.rpc('set_business_model', {
    p_business_id: businessId, p_business_model: 'manufacturing',
  })
  return { error: error ? mapInventorySupabaseError(error) : null }
}
