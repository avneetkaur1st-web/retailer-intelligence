import { ChartNoAxesColumn, Download } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { DataTable } from '../components/shared/DataTable.tsx'
import { KpiCard } from '../components/shared/KpiCard.tsx'
import { EmptyPanel, LoadingPanel, SelectField } from '../components/staff/StaffPageParts.tsx'
import { TextField } from '../components/staff/StaffFormFields.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SegmentedToggle } from '../components/ui/SegmentedToggle.tsx'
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
import { describeReport, formatDuration, reportFileName, reportToCsv, reportToXlsx } from '../utils/staffReportExport.ts'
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
  return <ReportsContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function ReportsContent({ client, businessId, storeName }: { client: StaffClient | null; businessId: string; storeName: string }) {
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
    const request = { businessId, type, period }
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
      <div className="flex flex-col gap-gutter-xs">
        <p className="font-label text-label-sm uppercase tracking-wider text-accent">STAFF & PAYROLL</p>
        <h2 className="font-headline text-headline-sm text-on-surface">{storeName} — Staff Reports</h2>
      </div>

      <form noValidate onSubmit={onSubmit} className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-col items-start gap-gutter-xs">
          <SegmentedToggle ariaLabel="Kind of report" options={MODES} value={mode} onChange={change(setMode)} />
          <p className="font-body text-body-sm text-on-surface-variant">{MODE_HELP[mode]}</p>
        </div>
        {mode === 'reference' ? (
          <TextField label="Reference data" value={reference} onChange={change(setReference)} placeholder='{"ref_format":1,...}' autoComplete="off" spellCheck={false} />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            <SelectField label="Report" value={type} onChange={change(setType)} options={REPORT_TYPES.map((value) => ({ value, label: REPORT_TITLES[value] }))} />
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
        <div className="flex flex-wrap gap-gutter-sm">
          <Button type="submit" isLoading={isLoading} loadingText="Preparing...">{mode === 'reference' ? 'Repeat Report' : 'Show Report'}</Button>
          {isOldVersion ? (
            <Button variant="secondary" disabled={isLoading} onClick={() => void run(() => asOutcome(recalculateReport(client, businessId, parsed)))}>
              Recalculate With This Version
            </Button>
          ) : null}
        </div>
      </form>

      {error ? <StatusBanner tone="error" title="No report" description={error} /> : null}
      {isLoading ? (
        <LoadingPanel text="Preparing the report..." />
      ) : outcome?.kind === 'report' ? (
        <ReportView view={outcome.view} />
      ) : outcome ? (
        <>
          <StatusBanner tone="error" title="The figures do not match" description={`${outcome.message} The figures calculated now are shown below so you can compare them with the export.`} />
          <ReportFigures report={outcome.recomputed} />
        </>
      ) : error ? null : (
        <EmptyPanel icon={<ChartNoAxesColumn className="w-8 h-8" />} title="Choose a report and a period" />
      )}
    </div>
  )
}

function ReportView({ view }: { view: StaffReport }) {
  const [exportError, setExportError] = useState(false)
  const save = (extension: 'csv' | 'xlsx') => {
    try {
      downloadFile(
        reportFileName(view, extension),
        extension === 'csv' ? reportToCsv(view) : reportToXlsx(view),
        extension === 'csv' ? 'text/csv;charset=utf-8' : XLSX_TYPE,
      )
      setExportError(false)
    } catch {
      setExportError(true)
    }
  }
  const notes = describeReport(view)
  const important = new Set(['Warning', 'PROVISIONAL', 'Payroll not tracked', 'Scope'])
  return (
    <section aria-label="Report" className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h3 className="font-title text-title-lg text-on-surface">{REPORT_TITLES[view.report.type]}</h3>
          <p className="font-body text-body-md text-on-surface-variant">{formatPeriod(view.report.period.startDate, view.report.period.endDateExclusive)}</p>
          <p className="font-body text-body-sm text-on-surface-variant break-words">{view.label}</p>
        </div>
        <div className="flex flex-wrap gap-gutter-sm">
          <Button variant="secondary" size="sm" leftIcon={<Download className="w-4 h-4" />} onClick={() => save('csv')}>Export CSV</Button>
          <Button variant="secondary" size="sm" leftIcon={<Download className="w-4 h-4" />} onClick={() => save('xlsx')}>Export Excel</Button>
        </div>
      </div>
      {exportError ? <StatusBanner tone="error" description="The file could not be created. Try again." /> : null}
      {notes.filter(([label]) => important.has(label)).map(([label, text], i) => (
        <StatusBanner
          key={i} tone={label === 'Scope' ? undefined : 'warning'} description={text}
          title={label === 'PROVISIONAL' ? 'Provisional' : label === 'Scope' ? 'What is included' : label}
        />
      ))}
      <ReportFigures report={view.report} />
      <details className="rounded-md bg-surface-container border border-outline-variant p-gutter-md">
        <summary className="cursor-pointer font-label text-label-lg text-on-surface">Report details and reference</summary>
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

function ReportFigures({ report }: { report: CalculatedReport }) {
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        {report.figures.map((figure) => (
          <KpiCard
            key={figure.key} density="compact" label={figure.label} value={showCell(figure.unit, figure.value)}
            valueTone={figure.unit === 'money' && figure.value < 0n ? 'error' : 'default'}
          />
        ))}
      </div>
      {report.tables.map((table) => (
        <section key={table.key} aria-label={table.title} className="flex flex-col gap-gutter-sm">
          <h4 className="font-title text-title-md text-on-surface">{table.title}</h4>
          <DataTable
            caption={table.title}
            rows={table.rows}
            getRowKey={(row) => row.key}
            emptyState={<p className="font-body text-body-md text-on-surface-variant text-center">Nothing recorded for this period.</p>}
            columns={table.columns.map((column, i) => ({
              key: column.key,
              header: column.label,
              align: column.unit === 'text' ? ('left' as const) : ('right' as const),
              renderCell: (row: (typeof table.rows)[number]) => (
                <span className={`text-on-surface ${column.unit === 'text' ? 'block max-w-72 break-words font-body text-body-sm' : 'font-mono tabular-nums text-body-sm whitespace-nowrap'}`}>
                  {showCell(column.unit, row.cells[i])}
                </span>
              ),
            }))}
          />
        </section>
      ))}
    </>
  )
}
