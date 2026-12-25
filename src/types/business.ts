export type BusinessCategory =
  | 'fmcg_kirana'
  | 'pharmacy_wellness'
  | 'electronics'
  | 'apparel'
  | 'food_cold_chain'
  | 'other'

export type BusinessModel = 'trading' | 'manufacturing'

export type EnterpriseStage = 'new_venture' | 'existing_unit'

export type AnnualTurnoverBand =
  | 'under_40l'
  | '40l_to_1cr'
  | '1cr_to_5cr'
  | 'above_5cr'

export interface BusinessRecord {
  readonly id: string
  readonly ownerUserId: string
  readonly storeName: string
  readonly legalName: string
  readonly ownerName: string
  readonly businessCategory: BusinessCategory
  readonly enterpriseStage: EnterpriseStage
  readonly businessModel?: BusinessModel
  readonly city: string
  readonly state: string
  readonly latitude?: number | null
  readonly longitude?: number | null
  readonly annualTurnoverBand: AnnualTurnoverBand
  readonly nicCode: string | null
  readonly udyamRegistered: boolean
  readonly fssaiApplicable: boolean
  readonly contactEmail: string | null
  readonly contactPhone: string | null
  readonly defaultReorderThreshold: number
  readonly deadStockMinDays: number
  readonly healthyBarMultiplier: number
  readonly isActive: boolean
  readonly archivedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface CreateBusinessInput {
  storeName: string
  legalName: string
  ownerName: string
  businessCategory: BusinessCategory
  enterpriseStage: EnterpriseStage
  businessModel?: BusinessModel
  city: string
  state: string
  annualTurnoverBand: AnnualTurnoverBand
  nicCode: string
  udyamRegistered: boolean
  fssaiApplicable: boolean
  contactEmail: string
  contactPhone: string
}

export interface CreateBusinessResult {
  readonly business: BusinessRecord | null
  readonly error: string | null
  readonly alreadyExisted?: boolean
}

export interface BusinessContextValue {
  readonly business: BusinessRecord | null
  readonly isBusinessLoading: boolean
  readonly businessError: string | null
  readonly refreshBusiness: () => Promise<BusinessRecord | null>
  readonly createBusiness: (
    input: CreateBusinessInput,
  ) => Promise<CreateBusinessResult>
}
