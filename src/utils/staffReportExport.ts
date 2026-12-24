// CSV and Excel files of one report. Every file carries what is needed to
// understand it and to calculate it again (1F B3, 1G B).

import * as XLSX from 'xlsx'
import type { CalculatedReport, FigureUnit, ReportCell, ReportColumn, StaffReport } from '../types/staffReports.ts'
import { paiseToDecimalString } from './money.ts'
import {
  describeReference,
  formatDay,
  formatIndiaTime,
  formatPeriod,
  REPORT_TITLES,
  serializeReference,
} from './reportReference.ts'
import { OPERATING_CALCULATION_VERSION, PRODUCTION_CALCULATION_VERSION } from './staffReportCalc.ts'

/**
 * Text that a spreadsheet could run as a formula gets a leading apostrophe.
 * Applied to every text cell; numbers below are made by this app only.
 */
export function safeCell(value: string): string {
  return /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value
}

/** 30600 seconds -> '8h 30m' */
export function formatDuration(seconds: bigint): string {
  return `${seconds / 3600n}h ${((seconds % 3600n) / 60n).toString().padStart(2, '0')}m`
}

const KIND_LABELS = {
  live: 'Live',
  reproduced: 'Reproduced from a reference',
  recalculated: 'Recalculated; not a reproduction',
  approximate: 'Approximate past date',
} as const

type Line = readonly [string, string]

const isProductionFigure = (figure: { readonly key: string }) => figure.key.startsWith('memo.production_')

/**
 * The figures to show. A shop without manufacturing does not see its production
 * costs, which are all zero. An amount that is not zero is never hidden. The
 * report itself, its totals and its reference stay as calculated.
 */
export function visibleFigures(report: CalculatedReport, hasManufacturing: boolean): CalculatedReport['figures'] {
  if (hasManufacturing || report.figures.some((f) => isProductionFigure(f) && f.value !== 0n)) return report.figures
  return report.figures.filter((f) => !isProductionFigure(f))
}

/** The information block at the top of every export. */
export function describeReport(view: StaffReport, hasManufacturing = true): Line[] {
  const { report, reference } = view
  const { startDate, endDateExclusive } = report.period
  const months = (list: readonly string[]) => list.map((m) => formatDay(m).slice(3)).join(', ')
  const lines: Line[] = [
    ['Report', REPORT_TITLES[report.type]],
    ['Period', `${formatPeriod(startDate, endDateExclusive)} (India time)`],
    ['Report kind', KIND_LABELS[view.kind]],
    ['As of (India time)', formatIndiaTime(view.approximateAt ?? view.capturedAt)],
    ['As of (UTC)', view.approximateAt ?? view.capturedAt],
    ['Note', view.label],
  ]
  if (reference === null) {
    lines.push(['Report reference', 'None: an approximate view cannot be reproduced'])
  } else {
    lines.push(['Report reference', describeReference(reference)], ['Reference data', serializeReference(reference)])
  }
  for (const warning of view.warnings) lines.push(['Warning', warning])
  if (report.provisionalMonths.length > 0) {
    lines.push(['PROVISIONAL', `Payroll is not finalized for ${months(report.provisionalMonths)}, so these figures can change.`])
  }
  if (report.untrackedMonths.length > 0) {
    lines.push(['Payroll not tracked', `${months(report.untrackedMonths)}: before the first finalized payroll month.`])
  }
  if (report.type === 'net_operating_profit' || report.type === 'operating_expenses') {
    const expenses =
      report.type === 'net_operating_profit' && report.calculationVersion >= OPERATING_CALCULATION_VERSION
        ? 'Counts staff expenses and business operating expenses (accrual basis by expense date; void adjustments in void date period). Capital purchases, cash paid, and outstanding balances are disclosed separately and not deducted from operating profit. Operational reporting model, not formal tax or GAAP compliance.'
        : 'Counts only expenses recorded under staff expenses. Rent, electricity, taxes and other costs are not included.'
    const production =
      ' Production costs are shown for information only and are not deducted again: they are part of the cost of goods sold once the finished goods are sold.'
    lines.push(['Scope', report.calculationVersion >= PRODUCTION_CALCULATION_VERSION && visibleFigures(report, hasManufacturing).some(isProductionFigure) ? expenses + production : expenses])
  }
  if (report.type === 'balances_owed') {
    lines.push(['Scope', 'Everything still owed at the time above, for all finalized months, whatever the period.'])
  }
  return lines
}

function cellText(unit: FigureUnit | 'text', cell: ReportCell): string {
  if (typeof cell === 'string') return safeCell(cell)
  if (unit === 'money') return paiseToDecimalString(cell)
  return unit === 'seconds' ? formatDuration(cell) : cell.toString()
}

const heading = (c: ReportColumn) => (c.unit === 'money' ? `${c.label} (INR)` : c.label)

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const csvRow = (cells: readonly string[]) =>
  cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',')

/** UTF-8 with a byte order mark, so Excel reads names in Indian scripts. */
export function reportToCsv(view: StaffReport, hasManufacturing = true): string {
  const { tables } = view.report
  const figures = visibleFigures(view.report, hasManufacturing)
  const rows = [
    ...describeReport(view, hasManufacturing).map(([label, value]) => [label, safeCell(value)]),
    [],
    ['Figure', 'Value'],
    ...figures.map((f) => [f.unit === 'money' ? `${f.label} (INR)` : f.label, cellText(f.unit, f.value)]),
  ]
  for (const t of tables) {
    rows.push([], [t.title], t.columns.map(heading))
    for (const row of t.rows) rows.push(row.cells.map((c, i) => cellText(t.columns[i].unit, c)))
  }
  return `\uFEFF${rows.map(csvRow).join('\r\n')}\r\n`
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

/** Up to 15 digits, an Excel number shows exactly the stored amount. */
const MAX_EXACT = 999_999_999_999_999n

function excelCell(unit: FigureUnit | 'text', cell: ReportCell): XLSX.CellObject {
  if (typeof cell === 'bigint' && unit !== 'seconds' && cell <= MAX_EXACT && cell >= -MAX_EXACT) {
    return unit === 'money'
      ? { t: 'n', v: Number(paiseToDecimalString(cell)), z: '0.00' }
      : { t: 'n', v: Number(cell), z: '0' }
  }
  return { t: 's', v: cellText(unit, cell) }
}

export function reportToXlsx(view: StaffReport, hasManufacturing = true): ArrayBuffer {
  const { tables } = view.report
  const figures = visibleFigures(view.report, hasManufacturing)
  const str = (value: string): XLSX.CellObject => ({ t: 's', v: safeCell(value) })
  const sheet = (rows: XLSX.CellObject[][], widths: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = widths.map((wch) => ({ wch }))
    return ws
  }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet([
    ...describeReport(view, hasManufacturing).map(([label, value]) => [str(label), str(value)]),
    [],
    [str('Figure'), str('Value')],
    ...figures.map((f) => [str(f.unit === 'money' ? `${f.label} (INR)` : f.label), excelCell(f.unit, f.value)]),
  ], [44, 60]), 'Report')
  for (const t of tables) {
    XLSX.utils.book_append_sheet(book, sheet([
      t.columns.map((c) => str(heading(c))),
      ...t.rows.map((row) => row.cells.map((c, i) => excelCell(t.columns[i].unit, c))),
    ], t.columns.map((c) => Math.max(12, heading(c).length + 2))), t.title.slice(0, 31))
  }
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

/** 'staff-report-payroll-register-2027-03.csv' */
export function reportFileName(view: StaffReport, extension: 'csv' | 'xlsx'): string {
  const { type, period } = view.report
  return `staff-report-${type.replaceAll('_', '-')}-${period.startDate.slice(0, 7)}.${extension}`
}
