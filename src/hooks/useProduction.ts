import { useCallback } from 'react'
import { fetchBusinessProducts } from '../services/inventoryService.ts'
import { fetchProductionDetails, fetchProductionRuns, fetchRecipes } from '../services/productionService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { ProductRecord } from '../types/inventory.ts'
import type { ProductionDetails, ProductionRun, Recipe } from '../types/production.ts'
import type { StaffResult } from '../types/staff.ts'
import { useLoad } from './useStaff.ts'

export interface ProductionOverview {
  readonly products: readonly ProductRecord[]
  readonly recipes: readonly Recipe[]
  readonly runs: readonly ProductionRun[]
}

export function useProductionOverview(client: StaffClient | null, businessId: string) {
  const load = useCallback(
    async (id: string): Promise<StaffResult<ProductionOverview>> => {
      const [products, recipes, runs] = await Promise.all([
        fetchBusinessProducts(id), fetchRecipes(client, id), fetchProductionRuns(client, id),
      ])
      if (!recipes.ok) return recipes
      if (!runs.ok) return runs
      if (products.error) return { ok: false, error: { kind: 'unknown', message: products.error } }
      return { ok: true, value: { products: products.products, recipes: recipes.value, runs: runs.value } }
    },
    [client],
  )
  return useLoad(businessId, load)
}

/** Loaded again when the production has been corrected. */
export function useProductionDetails(client: StaffClient | null, businessId: string, run: ProductionRun) {
  const load = useCallback(() => fetchProductionDetails(client, businessId, run), [client, businessId, run])
  return useLoad<ProductionDetails>(`${run.id}/${run.corrections.length}`, load)
}
