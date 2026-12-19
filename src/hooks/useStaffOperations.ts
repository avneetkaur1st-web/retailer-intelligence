import { useCallback } from 'react'
import { fetchAttendanceDay } from '../services/staffAttendanceService.ts'
import { fetchExpenseActivity, fetchStaffExpenses } from '../services/staffExpenseService.ts'
import { fetchPayrollOverview, fetchPayrollRun } from '../services/staffPayrollService.ts'
import type { StaffClient } from '../services/staffService.ts'
import { useLoad } from './useStaff.ts'

// Pages are mounted once per business (key={business.id}), and useLoad drops
// answers for an earlier day, payroll or expense.

export function useAttendanceDay(client: StaffClient | null, businessId: string, day: string) {
  return useLoad(day, useCallback((key: string) => fetchAttendanceDay(client, businessId, key), [client, businessId]))
}

export function usePayrollOverview(client: StaffClient | null, businessId: string) {
  return useLoad(businessId, useCallback((key: string) => fetchPayrollOverview(client, key), [client]))
}

export function usePayrollRun(client: StaffClient | null, businessId: string, runId: string | null) {
  return useLoad(runId, useCallback((key: string) => fetchPayrollRun(client, businessId, key), [client, businessId]))
}

export function useStaffExpenses(client: StaffClient | null, businessId: string) {
  return useLoad(businessId, useCallback((key: string) => fetchStaffExpenses(client, key), [client]))
}

export function useExpenseActivity(client: StaffClient | null, businessId: string, expenseId: string) {
  return useLoad(expenseId, useCallback((key: string) => fetchExpenseActivity(client, businessId, key), [client, businessId]))
}
