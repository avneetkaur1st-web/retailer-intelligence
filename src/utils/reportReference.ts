// The reference printed in every exported report (approved 1G section B): what
// is needed to calculate it again, and a digest to check the result against.

import {
  REPORT_TYPES,
  type CalculatedReport,
  type ReportReference,
  type ReportType,
  type ReportWatermark,
} from '../types/staffReports.ts'
import { timestampNanos } from '../hooks/useSalesHistory.ts'
import { IST_OFFSET_MS, shiftIstCalendarDate } from './dashboardSalesPeriod.ts'
import { isUuid } from './saleValidation.ts'
import { digestLines, OPERATING_CALCULATION_VERSION, periodMonths, PRODUCTION_CALCULATION_VERSION } from './staffReportCalc.ts'

export const REPORT_TITLES: Readonly<Record<ReportType, string>> = {
  net_operating_profit: 'Net operating profit',
  operating_expenses: 'Staff operating expenses',
  payroll_register: 'Payroll register',
  salary_history: 'Salary payment history',
  staff_expenses: 'Staff expenses and reimbursements',
  staff_cash: 'Staff cash paid',
  balances_owed: 'Balances owed to staff',
  attendance_summary: 'Attendance summary',
}

const MAX_REFERENCE_LENGTH = 2000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Any offset to UTC with exactly six decimals; null when not a timestamp. */
export function toUtcMicros(timestamp: string): string | null {
  const value = timestampNanos(timestamp)
  if (value === null || value < 0n) return null
  const seconds = value / 1_000_000_000n
  const micros = ((value % 1_000_000_000n) / 1000n).toString().padStart(6, '0')
  return `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19)}.${micros}Z`
}

export function formatDay(date: string): string {
  return `${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`
}

/** '05 Apr 2027, 14:42:33 IST' */
export function formatIndiaTime(timestamp: string): string {
  const value = timestampNanos(timestamp)
  if (value === null) return timestamp
  const local = new Date(Number(value / 1_000_000n) + IST_OFFSET_MS).toISOString()
  return `${formatDay(local.slice(0, 10))}, ${local.slice(11, 19)} IST`
}

export function formatPeriod(startDate: string, endDateExclusive: string): string {
  const last = shiftIstCalendarDate(endDateExclusive, -1) ?? endDateExclusive
  return startDate.slice(0, 7) === last.slice(0, 7)
    ? `${startDate.slice(8, 10)}–${formatDay(last)}`
    : `${formatDay(startDate)} – ${formatDay(last)}`
}

export async function reportDigest(report: CalculatedReport): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(digestLines(report)))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function buildReference(
  report: CalculatedReport,
  source: ReportWatermark,
): Promise<ReportReference> {
  const { production, operatingSeq } = source
  const fields = {
    report_type: report.type,
    business_id: source.businessId.toLowerCase(),
    period: { start_date: report.period.startDate, end_date_exclusive: report.period.endDateExclusive },
    timezone: source.timezone,
    sales_seq: source.salesSeq,
    staff_seq: source.staffSeq,
    calculation_version: report.calculationVersion,
    rules_version: source.rulesVersion,
    captured_at: source.capturedAt,
    result_digest: await reportDigest(report),
  }
  if (operatingSeq !== undefined && production !== undefined && report.calculationVersion >= OPERATING_CALCULATION_VERSION) {
    return {
      ref_format: 3,
      ...fields,
      production_seq: production.productionSeq,
      correction_seq: production.correctionSeq,
      operating_seq: operatingSeq,
    }
  }
  if (production === undefined) return { ref_format: 1, ...fields }
  return { ref_format: 2, ...fields, production_seq: production.productionSeq, correction_seq: production.correctionSeq }
}

export const serializeReference = (reference: ReportReference): string => JSON.stringify(reference)

export const shortReference = (r: ReportReference): string =>
  `S-${r.sales_seq}/T-${r.staff_seq}${r.ref_format === 2 || r.ref_format === 3 ? `/P-${r.production_seq}/C-${r.correction_seq}` : ''}${r.ref_format === 3 ? `/O-${r.operating_seq}` : ''}`

export function describeReference(r: ReportReference): string {
  return [
    `RI-REPORT v${r.ref_format}`,
    REPORT_TITLES[r.report_type],
    `${formatPeriod(r.period.start_date, r.period.end_date_exclusive)} (${r.timezone})`,
    `Ref ${shortReference(r)}`,
    `Calc v${r.calculation_version}`,
    `Rules ${r.rules_version}`,
    `Captured ${formatIndiaTime(r.captured_at)}`,
    `Digest ${r.result_digest.slice(0, 4)}…${r.result_digest.slice(-4)}`,
  ].join(' · ')
}

const KEYS = [
  'ref_format', 'report_type', 'business_id', 'period', 'timezone', 'sales_seq', 'staff_seq',
  'calculation_version', 'rules_version', 'captured_at', 'result_digest',
]
const KEYS_V2 = [...KEYS, 'production_seq', 'correction_seq']
const KEYS_V3 = [...KEYS_V2, 'operating_seq']

const hasExactly = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))

const isWhole = (value: unknown, min: number): value is number => Number.isSafeInteger(value) && (value as number) >= min

/** Reads a pasted reference. Anything missing, extra or malformed gives null. */
export function parseReference(text: string): ReportReference | null {
  if (text.length > MAX_REFERENCE_LENGTH) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const isV3 = typeof raw === 'object' && raw !== null && 'operating_seq' in raw
  const isV2 = !isV3 && typeof raw === 'object' && raw !== null && 'production_seq' in raw
  const expectedKeys = isV3 ? KEYS_V3 : isV2 ? KEYS_V2 : KEYS
  if (!hasExactly(raw, expectedKeys) || !hasExactly(raw.period, ['start_date', 'end_date_exclusive'])) return null
  const { start_date, end_date_exclusive } = raw.period
  const expectedFormat = isV3 ? 3 : isV2 ? 2 : 1
  if (
    raw.ref_format !== expectedFormat ||
    (isV2 && (
      raw.report_type !== 'net_operating_profit' || !isWhole(raw.calculation_version, PRODUCTION_CALCULATION_VERSION) ||
      !isWhole(raw.production_seq, 0) || !isWhole(raw.correction_seq, 0)
    )) ||
    (isV3 && (
      raw.report_type !== 'net_operating_profit' || !isWhole(raw.calculation_version, OPERATING_CALCULATION_VERSION) ||
      !isWhole(raw.production_seq, 0) || !isWhole(raw.correction_seq, 0) || !isWhole(raw.operating_seq, 0)
    )) ||
    !REPORT_TYPES.includes(raw.report_type as ReportType) ||
    typeof raw.business_id !== 'string' || !isUuid(raw.business_id) || raw.business_id !== raw.business_id.toLowerCase() ||
    typeof start_date !== 'string' || typeof end_date_exclusive !== 'string' ||
    periodMonths({ startDate: start_date, endDateExclusive: end_date_exclusive }).length === 0 ||
    typeof raw.timezone !== 'string' || typeof raw.rules_version !== 'string' ||
    !isWhole(raw.sales_seq, 0) || !isWhole(raw.staff_seq, 0) || !isWhole(raw.calculation_version, 1) ||
    typeof raw.captured_at !== 'string' || toUtcMicros(raw.captured_at) !== raw.captured_at ||
    typeof raw.result_digest !== 'string' || !/^[0-9a-f]{64}$/.test(raw.result_digest)
  ) {
    return null
  }
  return raw as unknown as ReportReference
}
