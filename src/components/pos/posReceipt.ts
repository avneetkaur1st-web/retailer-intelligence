import { getSaleDetail, type SalesClient } from '../../services/salesService.ts'
import type { BusinessRecord } from '../../types/business.ts'
import type {
  Paise,
  RecordSaleResult,
  SaleItemRecord,
  SaleRecord,
} from '../../types/sales.ts'
import { isUuid } from '../../utils/saleValidation.ts'

export type PosReceiptDetailState =
  | {
      readonly status: 'idle'
      readonly businessId: null
      readonly saleId: null
      readonly sale: null
      readonly items: readonly SaleItemRecord[]
      readonly errorMessage: null
    }
  | {
      readonly status: 'loading'
      readonly businessId: string
      readonly saleId: string
      readonly sale: null
      readonly items: readonly SaleItemRecord[]
      readonly errorMessage: null
    }
  | {
      readonly status: 'loaded'
      readonly businessId: string
      readonly saleId: string
      readonly sale: SaleRecord
      readonly items: readonly SaleItemRecord[]
      readonly errorMessage: null
    }
  | {
      readonly status: 'error'
      readonly businessId: string
      readonly saleId: string
      readonly sale: null
      readonly items: readonly SaleItemRecord[]
      readonly errorMessage: string
    }

export interface PosReceiptDetailController {
  getSnapshot(): PosReceiptDetailState
  subscribe(listener: () => void): () => void
  setTarget(businessId: string | null, saleId: string | null): void
  reload(): Promise<boolean>
}

export interface PosReceiptDetailDeps {
  readonly client: SalesClient | null
}

const EMPTY_ITEMS: readonly SaleItemRecord[] = []

const IDLE_STATE: PosReceiptDetailState = {
  status: 'idle',
  businessId: null,
  saleId: null,
  sale: null,
  items: EMPTY_ITEMS,
  errorMessage: null,
}

function normalizeUuid(value: string | null): string | null {
  return typeof value === 'string' && isUuid(value) ? value.toLowerCase() : null
}

/**
 * Loads full invoice header + immutable line-item snapshots via getSaleDetail
 * for a confirmed checkout, strictly scoped to (businessId, saleId) with
 * stale-response protection on business switch or receipt dismissal.
 */
export function createPosReceiptDetailController(
  deps: PosReceiptDetailDeps,
): PosReceiptDetailController {
  const listeners = new Set<() => void>()
  let generation = 0
  let snapshot: PosReceiptDetailState = IDLE_STATE
  let currentBusinessId: string | null = null
  let currentSaleId: string | null = null

  function publish(next: PosReceiptDetailState): void {
    snapshot = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A broken listener must not stop other subscribers.
      }
    }
  }

  async function load(
    gen: number,
    businessId: string,
    saleId: string,
  ): Promise<boolean> {
    const result = await getSaleDetail(deps.client, businessId, saleId)
    if (gen !== generation) return false
    if (result.ok) {
      publish({
        status: 'loaded',
        businessId,
        saleId,
        sale: result.sale,
        items: result.items,
        errorMessage: null,
      })
      return true
    }
    publish({
      status: 'error',
      businessId,
      saleId,
      sale: null,
      items: EMPTY_ITEMS,
      errorMessage: result.message,
    })
    return false
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setTarget(businessId, saleId) {
      const nextBusiness = normalizeUuid(businessId)
      const nextSale = normalizeUuid(saleId)
      if (nextBusiness === currentBusinessId && nextSale === currentSaleId) {
        return
      }
      generation += 1
      const gen = generation
      currentBusinessId = nextBusiness
      currentSaleId = nextSale

      if (nextBusiness === null || nextSale === null) {
        publish(IDLE_STATE)
        return
      }

      publish({
        status: 'loading',
        businessId: nextBusiness,
        saleId: nextSale,
        sale: null,
        items: EMPTY_ITEMS,
        errorMessage: null,
      })
      void load(gen, nextBusiness, nextSale)
    },
    reload() {
      if (currentBusinessId === null || currentSaleId === null) {
        return Promise.resolve(false)
      }
      generation += 1
      const gen = generation
      const businessId = currentBusinessId
      const saleId = currentSaleId
      publish({
        status: 'loading',
        businessId,
        saleId,
        sale: null,
        items: EMPTY_ITEMS,
        errorMessage: null,
      })
      return load(gen, businessId, saleId)
    },
  }
}

export interface ReceiptFinancials {
  readonly totalPaise: Paise
  readonly amountPaidPaise: Paise
  readonly outstandingPaise: Paise
  readonly isCredit: boolean
  readonly isUnpaid: boolean
  /** Retailer-only internal fields from server sale record; never printed. */
  readonly retailerCostPaise: Paise | null
  readonly retailerProfitPaise: Paise | null
}

export function computeReceiptFinancials(
  receipt: RecordSaleResult,
  sale: SaleRecord | null,
): ReceiptFinancials {
  const totalPaise = sale ? sale.totalPaise : receipt.totalPaise
  const amountPaidPaise = sale ? sale.amountPaidPaise : receipt.amountPaidPaise
  const outstandingPaise =
    totalPaise > amountPaidPaise ? totalPaise - amountPaidPaise : 0n
  const method = sale ? sale.paymentMethod : receipt.paymentMethod
  const status = sale ? sale.paymentStatus : receipt.paymentStatus

  return {
    totalPaise,
    amountPaidPaise,
    outstandingPaise,
    isCredit: method === 'credit',
    isUnpaid: status === 'unpaid',
    retailerCostPaise: sale ? sale.totalCostPaise : null,
    retailerProfitPaise: sale ? sale.totalPaise - sale.totalCostPaise : null,
  }
}

export interface ReceiptBusinessInfo {
  readonly storeName: string
  readonly legalName: string | null
  readonly location: string | null
  readonly contactPhone: string | null
  readonly contactEmail: string | null
}

function cleanText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function extractReceiptBusinessInfo(
  business: BusinessRecord | null,
): ReceiptBusinessInfo | null {
  if (business === null) return null
  const storeName = cleanText(business.storeName) ?? 'Store'
  const rawLegal = cleanText(business.legalName)
  const legalName =
    rawLegal !== null && rawLegal.toLowerCase() !== storeName.toLowerCase()
      ? rawLegal
      : null
  const city = cleanText(business.city)
  const state = cleanText(business.state)
  const location =
    city && state ? `${city}, ${state}` : (city ?? state ?? null)

  return {
    storeName,
    legalName,
    location,
    contactPhone: cleanText(business.contactPhone),
    contactEmail: cleanText(business.contactEmail),
  }
}
