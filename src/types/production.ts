import type { Paise, QuantityMilli } from './sales.ts'

/** Rupees x 100,000: production costs are stored with five decimals. */
export type ExactCost = bigint

export interface RecipeMaterial {
  readonly productId: string
  /** As entered, in `enteredUnit`. */
  readonly enteredMilli: QuantityMilli
  readonly enteredUnit: string
  /** The same amount in the stock unit, x 1,000,000 (six decimals are stored). */
  readonly stockMicro: bigint
  readonly stockUnit: string
}

/** One saved version. Versions are never changed; the highest is the current one. */
export interface Recipe {
  readonly id: string
  readonly productId: string
  readonly version: number
  readonly outputMilli: QuantityMilli
  readonly unit: string
  readonly createdAt: string
  readonly materials: readonly RecipeMaterial[]
}

export interface ProductionCorrection {
  readonly id: string
  readonly number: number
  readonly reason: string
  readonly materialsBefore: ExactCost
  readonly materialsAfter: ExactCost
  readonly createdAt: string
}

export interface ProductionReversal {
  readonly reason: string
  readonly createdAt: string
}

export interface ProductionRun {
  readonly id: string
  readonly productId: string
  readonly recipeVersion: number
  readonly quantityMilli: QuantityMilli
  readonly unit: string
  /** As recorded, before any correction. */
  readonly recordedMaterialsCost: ExactCost
  readonly wastageCost: ExactCost
  readonly extraCost: ExactCost
  readonly note: string | null
  readonly createdAt: string
  /** In the order they were made; the last one gives the current cost. */
  readonly corrections: readonly ProductionCorrection[]
  readonly reversal: ProductionReversal | null
}

export interface ProductionMaterial {
  readonly productId: string
  readonly expectedMilli: QuantityMilli
  /** Actual use after every correction. */
  readonly actualMilli: QuantityMilli
  readonly unit: string
  readonly unitCostPaise: Paise
}

export interface ProductionWastage {
  readonly productId: string
  readonly quantityMilli: QuantityMilli
  readonly unit: string
  readonly cost: ExactCost
  readonly reason: string
}

export interface ProductionDetails {
  readonly materials: readonly ProductionMaterial[]
  readonly wastage: readonly ProductionWastage[]
}

export interface RecipePayload {
  readonly productId: string
  readonly outputMilli: QuantityMilli
  /** `unit` is null for the stock unit of the material. */
  readonly materials: readonly { readonly productId: string; readonly quantityMilli: QuantityMilli; readonly unit: string | null }[]
}

export interface MaterialUse {
  readonly productId: string
  readonly quantityMilli: QuantityMilli
}

export interface ProductionPayload {
  readonly recipeId: string
  readonly quantityMilli: QuantityMilli
  readonly actual: readonly MaterialUse[]
  readonly wastage: readonly (MaterialUse & { readonly reason: string })[]
  readonly extraCostPaise: Paise
  readonly note: string | null
}

export interface CorrectionPayload {
  readonly runId: string
  /** Only the materials whose use changes. */
  readonly actual: readonly MaterialUse[]
  readonly reason: string
}
