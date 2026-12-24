import type { Paise } from './sales.ts'

export const OPERATING_EXPENSE_CATEGORIES = [
  'electricity_utilities',
  'rent_internet',
  'water_maintenance',
  'appliance_equipment',
  'equipment_repair',
  'furniture_fixtures',
  'other',
] as const

export type OperatingExpenseCategory = (typeof OPERATING_EXPENSE_CATEGORIES)[number]
export type OperatingExpenseNature = 'operating' | 'capital'
export type OperatingExpenseStatus = 'pending' | 'partially_paid' | 'paid' | 'voided'
export type OperatingPaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'card' | 'other'
export type BillingFrequency = 'monthly' | 'quarterly' | 'yearly'

export const OPERATING_CATEGORY_META: Readonly<
  Record<OperatingExpenseCategory, { readonly label: string; readonly defaultNature: OperatingExpenseNature; readonly lockNature: boolean }>
> = {
  electricity_utilities: { label: 'Electricity & utilities', defaultNature: 'operating', lockNature: true },
  rent_internet: { label: 'Rent & internet', defaultNature: 'operating', lockNature: true },
  water_maintenance: { label: 'Water & maintenance', defaultNature: 'operating', lockNature: true },
  appliance_equipment: { label: 'Appliances & equipment', defaultNature: 'capital', lockNature: true },
  equipment_repair: { label: 'Equipment repairs', defaultNature: 'operating', lockNature: true },
  furniture_fixtures: { label: 'Furniture & fixtures', defaultNature: 'capital', lockNature: true },
  other: { label: 'Other business expense', defaultNature: 'operating', lockNature: false },
}

export const OPERATING_PAYMENT_METHOD_LABELS: Readonly<Record<OperatingPaymentMethod, string>> = {
  cash: 'Cash',
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  other: 'Other',
}

export const BILLING_FREQUENCY_LABELS: Readonly<Record<BillingFrequency, string>> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
}

export interface OperatingExpense {
  readonly id: string
  readonly number: string
  readonly expenseDate: string
  readonly category: OperatingExpenseCategory
  readonly nature: OperatingExpenseNature
  readonly description: string | null
  readonly vendorName: string | null
  readonly amountPaise: Paise
  readonly originalAccrualPaise: Paise
  readonly voidAdjustmentPaise: Paise
  readonly netAccrualPaise: Paise
  readonly receiptRef: string | null
  readonly notes: string | null
  readonly isRecurring: boolean
  readonly recurringSeriesId: string | null
  readonly billingFrequency: BillingFrequency | null
  readonly billingPeriod: string | null
  readonly ledgerSeq: number
  readonly isVoided: boolean
  readonly voidNumber: string | null
  readonly voidedAt: string | null
  readonly voidDate: string | null
  readonly voidReason: string | null
  readonly paidTotalPaise: Paise
  readonly reversedTotalPaise: Paise
  readonly netPaidPaise: Paise
  readonly outstandingPaise: Paise
  readonly paymentStatus: OperatingExpenseStatus
}

export interface OperatingExpensePayment {
  readonly id: string
  readonly number: string
  readonly expenseId: string
  readonly amountPaise: Paise
  readonly paidAt: string
  readonly method: OperatingPaymentMethod
  readonly transactionRef: string | null
  readonly ledgerSeq: number
}

export interface OperatingExpenseReversal {
  readonly id: string
  readonly number: string
  readonly paymentId: string
  readonly amountPaise: Paise
  readonly reversedAt: string
  readonly reason: string
  readonly ledgerSeq: number
}

export interface OperatingExpenseActivity {
  readonly payments: readonly OperatingExpensePayment[]
  readonly reversals: readonly OperatingExpenseReversal[]
}

export interface NextRecurringPrep {
  readonly businessId: string
  readonly category: OperatingExpenseCategory
  readonly nature: OperatingExpenseNature
  readonly description: string | null
  readonly vendorName: string | null
  readonly amountPaise: Paise
  readonly recurringSeriesId: string
  readonly billingFrequency: BillingFrequency
  readonly nextBillingPeriod: string
  readonly alreadyRecorded: boolean
}
