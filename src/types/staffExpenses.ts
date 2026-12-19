import type { Paise } from './sales.ts'
import type { Payment, PaymentReversal } from './staffPayroll.ts'
import type { ApprovalStatus, ReportExpense } from './staffReports.ts'

export const EXPENSE_CATEGORIES = ['staff_welfare', 'uniform', 'travel', 'training', 'other'] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]
export type ExpenseFunding = ReportExpense['funding']

export interface StaffExpense {
  readonly id: string
  readonly number: string
  readonly employeeId: string | null
  readonly category: string
  readonly description: string | null
  readonly receiptRef: string | null
  readonly funding: ExpenseFunding
  readonly amountPaise: Paise
  readonly approvedPaise: Paise | null
  readonly expenseDate: string
  readonly businessPaidAt: string | null
  readonly businessMethod: string | null
  readonly approvalStatus: ApprovalStatus
  readonly decisionNote: string | null
  readonly isVoided: boolean
  readonly voidReason: string | null
  /** From v_staff_expense_balances. */
  readonly refundedPaise: Paise
  readonly reimbursedPaise: Paise
  readonly owedPaise: Paise
}

export interface ExpenseRefund {
  readonly id: string
  readonly number: string
  readonly amountPaise: Paise
  readonly refundedAt: string
  readonly method: string
  readonly reference: string | null
  readonly reason: string | null
  readonly isVoided: boolean
  readonly voidReason: string | null
}

export interface ExpenseActivity {
  readonly refunds: readonly ExpenseRefund[]
  readonly payments: readonly Payment[]
  readonly reversals: readonly PaymentReversal[]
}
