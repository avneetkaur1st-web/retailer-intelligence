import type { Paise } from './sales.ts'

export interface PayrollRun {
  readonly id: string
  /** First day of the payroll month. */
  readonly month: string
  readonly status: 'draft' | 'finalized'
  /** Sent back when finalizing, so only the reviewed figures can be finalized. */
  readonly fingerprint: string
  readonly employeeCount: number
  readonly totalBasePaise: Paise
  readonly totalDeductionsPaise: Paise
  readonly totalNetPaise: Paise
}

export interface PayrollLine {
  readonly employeeId: string
  readonly employeeCode: string
  readonly employeeName: string
  readonly designation: string
  readonly eligibleDays: number
  readonly daysInMonth: number
  readonly absentDays: number
  readonly basePaise: Paise
  readonly deductionPaise: Paise
  readonly netPaise: Paise
}

export type SalaryStatus = 'invalid_balance' | 'not_payable' | 'unpaid' | 'partially_paid' | 'paid'

/** v_payroll_employee_balances: one employee in one finalized month. */
export interface SalaryBalance {
  readonly runId: string
  readonly employeeId: string
  readonly netPaise: Paise
  readonly adjustmentsPaise: Paise
  readonly entitlementPaise: Paise
  readonly paidPaise: Paise
  readonly owedPaise: Paise
  readonly status: SalaryStatus
}

export interface PayrollAdjustment {
  readonly id: string
  readonly employeeId: string
  /** Signed. */
  readonly amountPaise: Paise
  readonly recognizedOn: string
  readonly reason: string | null
}

export interface Payment {
  readonly id: string
  readonly number: string
  readonly amountPaise: Paise
  readonly paidAt: string
  readonly method: string
  readonly reference: string | null
}

export interface SalaryPayment extends Payment {
  readonly employeeId: string
}

export interface PaymentReversal {
  readonly id: string
  readonly number: string
  readonly paymentId: string
  readonly amountPaise: Paise
  readonly reversedAt: string
  readonly reason: string | null
}

export interface PayrollOverview {
  /** Newest month first. */
  readonly runs: readonly PayrollRun[]
  readonly balances: readonly SalaryBalance[]
}

export interface PayrollRunDetails {
  readonly run: PayrollRun
  readonly lines: readonly PayrollLine[]
  readonly balances: readonly SalaryBalance[]
  readonly adjustments: readonly PayrollAdjustment[]
  readonly payments: readonly SalaryPayment[]
  readonly reversals: readonly PaymentReversal[]
}
