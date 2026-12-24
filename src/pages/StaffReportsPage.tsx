import { useState, type FormEvent, type ReactNode } from 'react'
import { DataTable } from '../components/shared/DataTable.tsx'
import { EmptyPanel, LoadingPanel, SelectField } from '../components/staff/StaffPageParts.tsx'
import { TextField } from '../components/staff/StaffFormFields.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useLatestRequest } from '../hooks/useStaffReport.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import { loadApproximateReport, loadLiveReport, recalculateReport, reproduceReport } from '../services/staffReportService.ts'
import { REPORT_TYPES, type CalculatedReport, type FigureUnit, type ReportCell, type ReportType, type StaffReport } from '../types/staffReports.ts'
import { downloadFile } from '../utils/downloadFile.ts'
import { formatPaiseInr } from '../utils/money.ts'
import { formatPeriod, parseReference, REPORT_TITLES } from '../utils/reportReference.ts'
import { formatMonth, indiaDateTime } from '../utils/staffOperations.ts'
import { addMonths, CALCULATION_VERSIONS, MAX_REPORT_MONTHS, monthPeriod } from '../utils/staffReportCalc.ts'
import { mainFigure, percentOf, registerByMonth } from '../utils/staffDisplay.ts'
import { describeReport, formatDuration, reportFileName, reportToCsv, reportToXlsx, visibleFigures } from '../utils/staffReportExport.ts'
import { todayInIndia } from '../utils/staffValidation.ts'

type Mode = 'live' | 'past' | 'reference'
/** A report, or figures that do not match the exported report they came from. */
type Outcome =
  | { readonly kind: 'report'; readonly view: StaffReport }
  | { readonly kind: 'different'; readonly message: string; readonly recomputed: CalculatedReport }

const MODES = [
  { value: 'live', label: 'Now' },
  { value: 'past', label: 'Past date' },
  { value: 'reference', label: 'Repeat an export' },
] as const

const MODE_HELP: Readonly<Record<Mode, string>> = {
  live: 'Uses everything recorded up to now. Exports carry a reference that can repeat them exactly.',
  past: 'Approximates what was recorded at a past moment. It cannot be repeated exactly.',
  reference: 'Paste the “Reference data” line of an exported report to calculate it again and check it.',
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const asOutcome = async (request: ReturnType<typeof loadLiveReport>) => {
  const result = await request
  return result.ok ? { ok: true as const, value: { kind: 'report' as const, view: result.value } } : result
}

export function StaffReportsPage() {
  const { business } = useBusiness()
  if (!business) return null
  return <ReportsContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} hasManufacturing={business.businessModel === 'manufacturing'} />
}

function ReportsContent({ client, businessId, storeName, hasManufacturing }: { client: StaffClient | null; businessId: string; storeName: string; hasManufacturing: boolean }) {
  const thisMonth = `${todayInIndia().slice(0, 7)}-01`
  const [mode, setMode] = useState<Mode>('live')
  const [type, setType] = useState<ReportType>('net_operating_profit')
  const [firstMonth, setFirstMonth] = useState(thisMonth.slice(0, 7))
  const [months, setMonths] = useState('1')
  const [at, setAt] = useState('')
  const [reference, setReference] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const { value: outcome, error, isLoading, run, clear } = useLatestRequest<Outcome>()

  // A report on screen always belongs to the choices above it.
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    setFormError(null)
    clear()
  }

  const parsed = mode === 'reference' ? parseReference(reference.trim()) : null
  const isOldVersion = parsed !== null && !CALCULATION_VERSIONS.has(parsed.calculation_version)

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    const fail = (message: string) => {
      clear()
      setFormError(message)
    }
    if (mode === 'reference') {
      if (parsed === null) return fail('This is not a complete report reference. Copy the whole “Reference data” line.')
      setFormError(null)
      void run(async () => {
        const result = await reproduceReport(client, businessId, parsed)
        if (!result.ok) return result
        return {
          ok: true,
          value:
            result.value.status === 'reproduced'
              ? { kind: 'report', view: result.value.report }
              : { kind: 'different', message: result.value.message, recomputed: result.value.recomputed },
        }
      })
      return
    }
    const period = monthPeriod(`${firstMonth}-01`, Number(months))
    if (period === null) return fail('Choose a month.')
    if (period.endDateExclusive > addMonths(thisMonth, 1)) return fail('The period cannot go past this month.')
    const request = { businessId, type, period, includeOperatingExpenses: type === 'net_operating_profit' }
    if (mode === 'live') {
      setFormError(null)
      void run(() => asOutcome(loadLiveReport(client, request)))
      return
    }
    const moment = indiaDateTime(at)
    if (moment === null || Date.parse(moment) > Date.now()) return fail('Choose a date and time that is not in the future.')
    setFormError(null)
    void run(() => asOutcome(loadApproximateReport(client, request, moment)))
  }

  return (
    <div className="flex flex-col gap-gutter-lg">
      <h2 className="font-headline text-headline-sm text-on-surface">{storeName} staff reports</h2>

      <div className="grid grid-cols-1 xl:grid-cols-[17rem_minmax(0,1fr)] items-start gap-gutter-md">
        <form noValidate onSubmit={onSubmit} className="min-w-0 flex flex-col gap-gutter-md">
          {mode === 'reference' ? null : (
            <>
              <div role="group" aria-label="Report" className="hidden xl:flex flex-col gap-gutter-xs rounded-xl bg-surface-container p-gutter-sm">
                {REPORT_TYPES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={value === type}
                    onClick={() => {
                      if (value !== type) change(setType)(value)
                    }}
                    className={`min-h-10 rounded px-gutter-md py-gutter-sm text-left font-label text-label-lg text-on-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      value === type ? 'bg-golden font-bold' : 'hover:bg-surface-container-high'
                    }`}
                  >
                    {REPORT_TITLES[value]}
                  </button>
                ))}
              </div>
              <div className="xl:hidden rounded-xl bg-surface-container p-gutter-md">
                <SelectField label="Report" value={type} onChange={change(setType)} options={REPORT_TYPES.map((value) => ({ value, label: REPORT_TITLES[value] }))} />
              </div>
            </>
          )}

          <div className="min-w-0 rounded-xl bg-surface-container p-gutter-md flex flex-col gap-gutter-md">
            <SelectField label="Figures as recorded" value={mode} onChange={change(setMode)} options={MODES} />
            <p className="font-body text-body-sm text-on-surface-variant">{MODE_HELP[mode]}</p>
            {mode === 'reference' ? (
              <TextField label="Reference data" value={reference} onChange={change(setReference)} placeholder='{"ref_format":1,...}' autoComplete="off" spellCheck={false} />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-gutter-md">
                <SelectField
                  label="First month" value={firstMonth} onChange={change(setFirstMonth)}
                  options={Array.from({ length: 36 }, (_, i) => addMonths(thisMonth, -i)).map((m) => ({ value: m.slice(0, 7), label: formatMonth(m) }))}
                />
                <SelectField
                  label="Length" value={months} onChange={change(setMonths)}
                  options={Array.from({ length: MAX_REPORT_MONTHS }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '1 month' : `${i + 1} months` }))}
                />
                {mode === 'past' ? <TextField label="As recorded at (India time)" type="datetime-local" value={at} onChange={change(setAt)} /> : null}
              </div>
            )}
            {formError ? <StatusBanner tone="error" description={formError} /> : null}
            <Button type="submit" fullWidth isLoading={isLoading} loadingText="Preparing…">{mode === 'reference' ? 'Repeat report' : 'Show report'}</Button>
            {isOldVersion ? (
              <Button variant="secondary" fullWidth className="whitespace-normal" disabled={isLoading} onClick={() => void run(() => asOutcome(recalculateReport(client, businessId, parsed)))}>
                Recalculate with this version
              </Button>
            ) : null}
          </div>
        </form>

        <div className="min-w-0 flex flex-col gap-gutter-md">
          {error ? <StatusBanner tone="error" title="No report" description={error} /> : null}
          {isLoading ? (
            <LoadingPanel text="Preparing the report…" />
          ) : outcome?.kind === 'report' ? (
            <ReportView view={outcome.view} hasManufacturing={hasManufacturing} />
          ) : outcome ? (
            <>
              <StatusBanner tone="error" title="The figures do not match" description={`${outcome.message} The figures calculated now are shown below so you can compare them with the export.`} />
              <ReportFigures report={outcome.recomputed} hasManufacturing={hasManufacturing} />
            </>
          ) : error ? null : (
            <EmptyPanel title={mode === 'reference' ? 'Repeat an exported report' : REPORT_TITLES[type]}>
              <p>{mode === 'reference' ? 'Paste its reference data, then choose “Repeat report”.' : 'Choose the months, then “Show report”.'}</p>
            </EmptyPanel>
          )}
        </div>
      </div>
    </div>
  )
}

function ReportView({ view, hasManufacturing }: { view: StaffReport; hasManufacturing: boolean }) {
  const [exportError, setExportError] = useState(false)
  const save = (extension: 'csv' | 'xlsx') => {
    try {
      downloadFile(
        reportFileName(view, extension),
        extension === 'csv' ? reportToCsv(view, hasManufacturing) : reportToXlsx(view, hasManufacturing),
        extension === 'csv' ? 'text/csv;charset=utf-8' : XLSX_TYPE,
      )
      setExportError(false)
    } catch {
      setExportError(true)
    }
  }
  const notes = describeReport(view, hasManufacturing)
  const important = new Set(['Warning', 'PROVISIONAL', 'Payroll not tracked', 'Scope'])
  return (
    <section aria-label="Report" className="min-w-0 flex flex-col gap-gutter-md">
      {exportError ? <StatusBanner tone="error" description="The file could not be created. Try again." /> : null}
      {notes.filter(([label]) => important.has(label) && label !== 'Scope').map(([label, text], i) => (
        <StatusBanner key={i} tone="warning" title={label === 'PROVISIONAL' ? 'Provisional' : label} description={text} />
      ))}
      <ReportFigures
        report={view.report}
        hasManufacturing={hasManufacturing}
        label={view.label}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => save('csv')}>Export CSV</Button>
            <Button size="sm" onClick={() => save('xlsx')}>Export Excel</Button>
          </>
        }
      />
      {notes.filter(([label]) => label === 'Scope').map(([label, text]) => (
        <StatusBanner key={label} title="What is included" description={text} />
      ))}
      <details className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg">
        <summary className="cursor-pointer rounded font-label text-label-lg text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Report details and reference</summary>
        <dl className="pt-gutter-md flex flex-col gap-gutter-sm">
          {notes.filter(([label]) => !important.has(label)).map(([label, text]) => (
            <div key={label} className="min-w-0">
              <dt className="font-label text-label-sm text-on-surface-variant">{label}</dt>
              <dd className={`text-on-surface break-all select-text ${label === 'Reference data' ? 'font-mono text-label-sm' : 'font-body text-body-sm'}`}>{text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  )
}

function showCell(unit: FigureUnit | 'text', cell: ReportCell): string {
  if (typeof cell === 'string') return cell
  if (unit === 'money') return formatPaiseInr(cell)
  return unit === 'seconds' ? formatDuration(cell) : cell.toString()
}

const isBelowZero = (unit: FigureUnit | 'text', cell: ReportCell) => unit === 'money' && typeof cell === 'bigint' && cell < 0n

interface ReportFiguresProps {
  report: CalculatedReport
  hasManufacturing: boolean
  label?: string
  actions?: ReactNode
}

function ReportFigures({ report, hasManufacturing, label, actions }: ReportFiguresProps) {
  const main = mainFigure(report)
  const byMonth = registerByMonth(report)
  return (
    <>
      <section aria-label={REPORT_TITLES[report.type]} className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-start justify-between gap-gutter-md">
          <div className="min-w-0 flex-1 basis-60">
            <h3 className="font-headline text-headline-sm font-extrabold text-on-surface">{REPORT_TITLES[report.type]}</h3>
            <p className="font-body text-body-md text-on-surface-variant">{formatPeriod(report.period.startDate, report.period.endDateExclusive)}</p>
            {label ? <p className="font-body text-body-sm text-on-surface-variant break-words">{label}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-gutter-sm">{actions}</div> : null}
        </header>
        {main ? (
          <div>
            <p className="font-label text-label-lg text-on-surface">{main.label}</p>
            <p className={`font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums break-words ${isBelowZero(main.unit, main.value) ? 'text-error' : 'text-on-surface'}`}>
              {showCell(main.unit, main.value)}
            </p>
          </div>
        ) : null}
        {byMonth.length > 1 ? <MonthBars months={byMonth} /> : null}
        <dl className="divide-y divide-outline-variant border-t border-outline-variant">
          {visibleFigures(report, hasManufacturing).map((figure) => (
            <div key={figure.key} className={`flex items-baseline justify-between gap-gutter-md py-gutter-sm last:pb-0 ${figure.key === main?.key ? 'font-bold' : ''}`}>
              <dt className="min-w-0 font-body text-body-md text-on-surface">{figure.label}</dt>
              <dd className={`shrink-0 font-label text-label-lg tabular-nums ${isBelowZero(figure.unit, figure.value) ? 'text-error' : 'text-on-surface'}`}>{showCell(figure.unit, figure.value)}</dd>
            </div>
          ))}
        </dl>
      </section>
      {report.tables.map((table) => (
        <section key={table.key} aria-label={table.title} className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm">
          <h4 className="font-title text-title-md text-on-surface">{table.title}</h4>
          {table.rows.length === 0 ? (
            <p className="font-body text-body-md text-on-surface-variant">Nothing recorded for this period.</p>
          ) : (
            <DataTable
              className="rounded-none! border-x-0! border-b-0!"
              caption={table.title}
              rows={table.rows}
              getRowKey={(row) => row.key}
              columns={table.columns.map((column, i) => ({
                key: column.key,
                header: column.label,
                align: column.unit === 'text' ? ('left' as const) : ('right' as const),
                renderCell: (row: (typeof table.rows)[number]) => (
                  <span className={`text-on-surface text-body-sm ${column.unit === 'text' ? 'block max-w-72 break-words font-body' : 'font-label tabular-nums whitespace-nowrap'}`}>
                    {showCell(column.unit, row.cells[i])}
                  </span>
                ),
              }))}
            />
          )}
        </section>
      ))}
    </>
  )
}

/** To be paid in each finalized month. The latest month is orange. */
function MonthBars({ months }: { months: readonly { month: string; paise: bigint }[] }) {
  const largest = months.reduce((most, m) => (m.paise > most ? m.paise : most), 0n)
  return (
    <figure className="min-w-0">
      <figcaption className="pb-gutter-sm font-body text-body-sm text-on-surface-variant">To be paid, by payroll month</figcaption>
      <ul className="flex items-start gap-gutter-sm overflow-x-auto">
        {months.map(({ month, paise }, i) => (
          <li key={month} className="flex-1 min-w-20 flex flex-col items-center gap-gutter-xs text-center font-body text-body-sm text-on-surface">
            <span className="font-label text-label-sm tabular-nums">{formatPaiseInr(paise)}</span>
            <span aria-hidden="true" className="w-full h-32 flex items-end justify-center border-b border-outline-variant">
              <span className={`w-full max-w-24 rounded-t ${i === months.length - 1 ? 'bg-orange' : 'bg-outline/45'}`} style={{ height: `${percentOf(paise, largest)}%` }} />
            </span>
            {formatMonth(month)}
          </li>
        ))}
      </ul>
    </figure>
  )
}
