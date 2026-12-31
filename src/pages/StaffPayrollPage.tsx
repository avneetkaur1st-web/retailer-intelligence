import { useState } from 'react'
import { PANEL_LINK_CLASSES } from '../components/shared/Panel.tsx'
import { AdjustmentDialog, PayDetailsDialog } from '../components/staff/PayrollDialogs.tsx'
import { ConfirmDialog, MoneyDialog } from '../components/staff/StaffActionDialogs.tsx'
import { Avatar, EmptyPanel, LoadedContent, PayrollDraftBlockerBanner, SelectField, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { usePayrollOverview, usePayrollRun } from '../hooks/useStaffOperations.ts'
import { supabase } from '../lib/supabase.ts'
import {
  computePayrollDraft,
  discardPayrollDraft,
  finalizePayrollRun,
  recordSalaryPayment,
  reverseSalaryPayment,
  type PayrollDraftBlocker,
} from '../services/staffPayrollService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { PayrollLine, PayrollRun, PayrollRunDetails, SalaryBalance, SalaryPayment, SalaryStatus } from '../types/staffPayroll.ts'
import { formatPaiseInr } from '../utils/money.ts'
import { percentOf, runTotals } from '../utils/staffDisplay.ts'
import { formatMonth, lastDayOfMonth, nextPayroll, owedByRun, SALARY_METHODS, SALARY_STATUS_LABELS } from '../utils/staffOperations.ts'
import { addMonths } from '../utils/staffReportCalc.ts'
import { formatCalendarDate, todayInIndia } from '../utils/staffValidation.ts'

const STATUS_TONES: Readonly<Record<SalaryStatus, 'error' | 'neutral' | 'warning' | 'success'>> = {
  invalid_balance: 'error',
  not_payable: 'neutral',
  unpaid: 'warning',
  partially_paid: 'warning',
  paid: 'success',
}

type OpenDialog =
  | { readonly kind: 'compute'; readonly month: string; readonly isFirst: boolean }
  | { readonly kind: 'finalize' | 'discard'; readonly run: PayrollRun }
  | { readonly kind: 'details' | 'pay' | 'adjust'; readonly employeeId: string }
  | { readonly kind: 'reverse'; readonly employeeId: string; readonly payment: SalaryPayment; readonly leftPaise: bigint }

export function StaffPayrollPage() {
  const { business } = useBusiness()
  if (!business) return null
  return <PayrollContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function PayrollContent({ client, businessId, storeName }: { client: StaffClient | null; businessId: string; storeName: string }) {
  const today = todayInIndia()
  const overview = usePayrollOverview(client, businessId)
  const [chosenRun, setChosenRun] = useState<string | null>(null)
  const [firstMonth, setFirstMonth] = useState(() => addMonths(`${today.slice(0, 7)}-01`, -1))
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [draftBlockers, setDraftBlockers] = useState<{
    readonly runId: string
    readonly conflicts: readonly PayrollDraftBlocker[]
    readonly openShifts: readonly PayrollDraftBlocker[]
  } | null>(null)

  const runs = overview.value?.runs ?? []
  const selected = runs.find((run) => run.id === chosenRun) ?? runs[0] ?? null
  const runDetails = usePayrollRun(client, businessId, selected?.id ?? null)
  const details = runDetails.value
  const next = nextPayroll(runs, today)
  const owed = owedByRun(overview.value?.balances ?? [])
  const totalOwed = [...owed.values()].reduce((total, value) => total + value, 0n)

  const open = (nextDialog: OpenDialog) => {
    setMessage(null)
    setDialog(nextDialog)
  }
  const reload = () => {
    overview.reload()
    runDetails.reload()
  }
  const close = () => setDialog(null)
  const saved = (text: string) => {
    setDialog(null)
    setMessage(text)
    reload()
  }
  const formProps = { onClose: close, onStale: reload, onSaved: saved }
  // Shows the newest payroll, which is the draft just calculated or the month before a discarded one.
  const savedRun = (text: string) => {
    setChosenRun(null)
    saved(text)
  }

  const balanceOf = (employeeId: string) => details?.balances.find((b) => b.employeeId === employeeId) ?? null
  const dialogLine =
    dialog && 'employeeId' in dialog ? (details?.lines.find((line) => line.employeeId === dialog.employeeId) ?? null) : null
  const dialogBalance = dialogLine ? balanceOf(dialogLine.employeeId) : null

  const monthOptions = Array.from({ length: 12 }, (_, i) => addMonths(`${today.slice(0, 7)}-01`, -1 - i))

  return (
    <>
      <StaffPageFrame
        title={`${storeName} payroll`}
        subtitle={overview.value ? `${formatPaiseInr(totalOwed)} in salaries still owed for all finalized months` : undefined}
        message={message}
        noun="payroll"
        hasLoaded={overview.value !== null}
        isLoading={overview.isLoading || runDetails.isLoading}
        error={overview.error}
        reload={reload}
      >
        {next.kind === 'first' ? (
          <section aria-label="First payroll" className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-headline text-headline-sm text-on-surface">Start payroll</h3>
              <p className="font-body text-body-md text-on-surface-variant">
                Choose the first month to pay through this app. Earlier months can no longer be added once it is finalized.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-gutter-sm">
              <SelectField
                label="First month" value={firstMonth} onChange={setFirstMonth}
                options={monthOptions.map((value) => ({ value, label: formatMonth(value) }))}
              />
              <Button writeAction onClick={() => open({ kind: 'compute', month: firstMonth, isFirst: true })}>Calculate payroll</Button>
            </div>
          </section>
        ) : next.kind === 'next' ? (
          <StatusBanner
            title={`Next payroll: ${formatMonth(next.month)}`}
            description={
              next.hasEnded
                ? 'Calculate a draft, review it, then finalize it.'
                : `The month ends on ${formatCalendarDate(lastDayOfMonth(next.month))}. You can preview it now and finalize it after that.`
            }
            actions={
              <Button writeAction size="sm" variant={next.hasEnded ? 'primary' : 'secondary'} onClick={() => open({ kind: 'compute', month: next.month, isFirst: false })}>
                {next.hasEnded ? 'Calculate payroll' : 'Preview payroll'}
              </Button>
            }
          />
        ) : null}

        {selected === null ? (
          <EmptyPanel title="No payroll yet" />
        ) : (
          <>
            <div className="max-w-xs">
              <SelectField
                label="Payroll month"
                value={selected.id}
                onChange={(id) => {
                  setMessage(null)
                  setChosenRun(id)
                }}
                options={runs.map((run) => ({
                  value: run.id,
                  label: `${formatMonth(run.month)}${run.status === 'draft' ? ' (draft)' : (owed.get(run.id) ?? 0n) > 0n ? ' (owed)' : ''}`,
                }))}
              />
            </div>
            <LoadedContent noun="this payroll" hasLoaded={details !== null} isLoading={runDetails.isLoading} error={runDetails.error} reload={runDetails.reload}>
              {details ? (
                <RunView
                  details={details}
                  balanceOf={balanceOf}
                  canFinalize={lastDayOfMonth(details.run.month) < today}
                  isBusy={overview.isLoading || runDetails.isLoading || runDetails.error !== null}
                  blockers={draftBlockers && draftBlockers.runId === details.run.id ? draftBlockers : null}
                  onOpen={open}
                />
              ) : null}
            </LoadedContent>
          </>
        )}
      </StaffPageFrame>

      {dialog?.kind === 'compute' ? (
        <ConfirmDialog
          {...formProps}
          onSaved={savedRun}
          eyebrow="Payroll"
          title={`Calculate ${formatMonth(dialog.month)}`}
          submitLabel="Calculate"
          savedMessage={`A draft for ${formatMonth(dialog.month)} is ready to review.`}
          send={async () => {
            const res = await computePayrollDraft(client, businessId, dialog.month)
            if (res.ok) {
              setDraftBlockers(
                res.value.conflicts.length > 0 || res.value.openShifts.length > 0
                  ? { runId: res.value.id, conflicts: res.value.conflicts, openShifts: res.value.openShifts }
                  : null,
              )
            }
            return res
          }}
        >
          <p className="font-body text-body-md text-on-surface">
            This calculates every salary from the employment dates, salaries and unpaid absences recorded now. It stays a draft until you finalize it.
          </p>
          {dialog.isFirst ? (
            <p className="font-body text-body-sm text-on-surface-variant">After finalizing, months before {formatMonth(dialog.month)} cannot be added.</p>
          ) : null}
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'finalize' ? (
        <ConfirmDialog
          {...formProps}
          onSaved={(text) => {
            setDraftBlockers(null)
            saved(text)
          }}
          eyebrow="Payroll"
          title={`Finalize ${formatMonth(dialog.run.month)}`}
          submitLabel="Finalize payroll"
          savedMessage={`Payroll for ${formatMonth(dialog.run.month)} is finalized. Payments can now be recorded.`}
          send={async () => {
            const res = await finalizePayrollRun(client, dialog.run)
            if (!res.ok && res.error.kind === 'stale_draft') {
              setDialog(null)
              setMessage('Attendance or salaries changed since this draft was calculated. Recalculate the draft and review it before finalizing.')
            }
            return res
          }}
        >
          <p className="font-body text-body-md text-on-surface">
            {`${formatPaiseInr(dialog.run.totalNetPaise)} for ${dialog.run.employeeCount} ${dialog.run.employeeCount === 1 ? 'employee' : 'employees'}.`}
          </p>
          <p className="font-body text-body-md text-on-surface">
            <strong>This cannot be undone.</strong>{` Attendance and salaries up to ${formatCalendarDate(lastDayOfMonth(dialog.run.month))} can no longer be changed. Later corrections are made with adjustments.`}
          </p>
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'discard' ? (
        <ConfirmDialog
          {...formProps}
          onSaved={(text) => {
            setDraftBlockers(null)
            setChosenRun(null)
            setDialog(null)
            setMessage(text)
            overview.reload()
          }}
          eyebrow="Payroll"
          title={`Discard ${formatMonth(dialog.run.month)} draft`}
          submitLabel="Discard draft"
          submitVariant="danger-outline"
          savedMessage="The draft was discarded."
          send={async () => {
            const res = await discardPayrollDraft(client, dialog.run.id)
            if (!res.ok && res.error.kind === 'access_denied') {
              overview.reload()
            }
            return res
          }}
        >
          <p className="font-body text-body-md text-on-surface">Only the calculated draft is removed. Attendance and salaries stay, and you can calculate it again.</p>
        </ConfirmDialog>
      ) : null}
      {details && dialogLine && dialog?.kind === 'details' ? (
        <PayDetailsDialog
          details={details}
          line={dialogLine}
          balance={dialogBalance}
          onClose={close}
          onPay={() => open({ kind: 'pay', employeeId: dialogLine.employeeId })}
          onAdjust={() => open({ kind: 'adjust', employeeId: dialogLine.employeeId })}
          onReverse={(payment, leftPaise) => open({ kind: 'reverse', employeeId: dialogLine.employeeId, payment, leftPaise })}
        />
      ) : null}
      {details && dialogLine && dialogBalance && dialog?.kind === 'adjust' ? (
        <AdjustmentDialog
          {...formProps} client={client} runId={details.run.id} month={details.run.month} line={dialogLine} owedPaise={dialogBalance.owedPaise}
        />
      ) : null}
      {details && dialogLine && dialogBalance && dialog?.kind === 'pay' ? (
        <MoneyDialog
          {...formProps}
          eyebrow={dialogLine.employeeCode}
          title={`Pay ${dialogLine.employeeName}`}
          description={`Records a payment you already made for ${formatMonth(details.run.month)}. The app does not move money.`}
          submitLabel="Record payment"
          savedMessage={`The payment to ${dialogLine.employeeName} was recorded.`}
          dateLabel="Paid on"
          maxPaise={dialogBalance.owedPaise}
          earliest={details.run.month}
          methods={SALARY_METHODS}
          send={(idempotencyKey, { amountPaise, at, method, reference }) =>
            recordSalaryPayment(client, {
              runId: details.run.id, employeeId: dialogLine.employeeId, idempotencyKey, amountPaise, paidAt: at, method, reference,
            })
          }
        />
      ) : null}
      {dialog?.kind === 'reverse' ? (
        <MoneyDialog
          {...formProps}
          eyebrow={dialog.payment.number}
          title="Reverse payment"
          description="Use this when a payment was wrong or came back. The payment stays in the history and the amount is owed again."
          submitLabel="Reverse payment"
          savedMessage={`Payment ${dialog.payment.number} was reversed.`}
          dateLabel="Reversed on"
          maxPaise={dialog.leftPaise}
          earliest={dialog.payment.paidAt}
          withReason
          send={(idempotencyKey, { amountPaise, at, isToday, reason }) =>
            reverseSalaryPayment(client, {
              paymentId: dialog.payment.id, idempotencyKey, amountPaise, reason, reversedAt: isToday ? null : at,
            })
          }
        />
      ) : null}
    </>
  )
}

interface RunViewProps {
  details: PayrollRunDetails
  balanceOf: (employeeId: string) => SalaryBalance | null
  canFinalize: boolean
  /** While loading, or after a failed refresh, the figures may be old. */
  isBusy: boolean
  blockers: { readonly conflicts: readonly PayrollDraftBlocker[]; readonly openShifts: readonly PayrollDraftBlocker[] } | null
  onOpen: (dialog: OpenDialog) => void
}

function RunView({ details, balanceOf, canFinalize, isBusy, blockers, onOpen }: RunViewProps) {
  const { run, lines } = details
  const isDraft = run.status === 'draft'
  const month = formatMonth(run.month).split(' ')[0]
  const totals = runTotals(details)
  const cuts = lines.filter((line) => line.deductionPaise > 0n)
  const nameById = new Map(lines.map((line) => [line.employeeId, line.employeeName]))
  const formatBlocker = (item: PayrollDraftBlocker) =>
    `${nameById.get(item.employeeId) ?? item.employeeId} (${formatCalendarDate(item.date)})`
  // One scale for every bar, so the salaries can be compared.
  const largest = lines.reduce((most, line) => {
    const value = isDraft ? line.basePaise : (balanceOf(line.employeeId)?.entitlementPaise ?? 0n)
    return value > most ? value : most
  }, 0n)
  const sums: readonly (readonly [string, string])[] = [
    ['Salaries', formatPaiseInr(run.totalBasePaise)],
    ['Cut for absence', formatPaiseInr(-run.totalDeductionsPaise)],
    ...(isDraft
      ? []
      : ([
          ['Adjustments', formatPaiseInr(totals.adjustmentsPaise)],
          ['To be paid', formatPaiseInr(totals.toPayPaise)],
          ['Paid so far', formatPaiseInr(totals.paidPaise)],
        ] as const)),
  ]

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_18rem] items-start gap-gutter-md">
      <section aria-label={`Payroll for ${formatMonth(run.month)}`} className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm">
          <h3 className="font-headline text-headline-sm font-extrabold text-on-surface">{month}, {isDraft ? 'draft' : 'final'}</h3>
          {isDraft ? <Badge variant="warning">Not final yet</Badge> : totals.owedPaise > 0n ? <Badge variant="warning">Not fully paid</Badge> : <Badge variant="success">Nothing owed</Badge>}
        </header>
        {lines.length === 0 ? (
          <p className="border-t border-outline-variant pt-gutter-md font-body text-body-md text-on-surface-variant">No one was employed in this month.</p>
        ) : (
          <>
            <div aria-hidden="true" className={`hidden ${PAY_COLUMNS} pb-gutter-sm font-body text-body-sm text-on-surface-variant`}>
              <span>Employee</span>
              <span>{isDraft ? 'Salary, with absence cut' : 'Paid, and still owed'}</span>
              <span className="text-right">Cut</span>
              <span className="text-right">To pay</span>
              <span />
            </div>
            <ul className="divide-y divide-outline-variant border-t border-outline-variant">
              {lines.map((line, index) => (
                <PayRow key={line.employeeId} line={line} balance={balanceOf(line.employeeId)} index={index} largest={largest} isBusy={isBusy} onOpen={onOpen} />
              ))}
            </ul>
          </>
        )}
      </section>

      <div className="min-w-0 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 items-start gap-gutter-md">
        <section aria-label="Payroll total" className="min-w-0 rounded-xl bg-golden text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm">
          <h3 className="font-label text-label-lg">{isDraft ? `To pay for ${month}` : `Still owed for ${month}`}</h3>
          <p className="font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums break-words">{formatPaiseInr(isDraft ? run.totalNetPaise : totals.owedPaise)}</p>
          <dl className="divide-y divide-chocolate/15 border-t border-chocolate/15">
            {sums.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-gutter-md py-gutter-sm last:pb-0">
                <dt className="font-body text-body-md">{label}</dt>
                <dd className="font-label text-label-lg font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        {cuts.length > 0 ? (
          <section aria-label="Why pay was cut" className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm">
            <h3 className="font-headline text-headline-sm text-on-surface">Why pay was cut</h3>
            <ul className="divide-y divide-outline-variant border-t border-outline-variant">
              {cuts.map((line) => (
                <li key={line.employeeId} className="flex items-baseline justify-between gap-gutter-md py-gutter-sm font-body text-body-md text-on-surface">
                  <span className="min-w-0 break-words">{line.employeeName}</span>
                  <span className="shrink-0">{line.absentDays} unpaid {line.absentDays === 1 ? 'day' : 'days'}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label={isDraft ? 'Finalize this payroll' : 'About this payroll'} className="min-w-0 rounded-xl bg-pink text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md font-body text-body-md">
          {isDraft ? (
            <>
              {blockers ? (
                <PayrollDraftBlockerBanner
                  conflicts={blockers.conflicts.map((item) => ({ label: formatBlocker(item) }))}
                  openShifts={blockers.openShifts.map((item) => ({ label: formatBlocker(item) }))}
                />
              ) : null}
              <p>
                {canFinalize
                  ? 'Check every salary first. If attendance or salaries changed since, recalculate.'
                  : `This is a preview. It can be finalized after ${formatCalendarDate(lastDayOfMonth(run.month))}.`}
              </p>
              <p>Once you finalize, this month is locked. You then record each payment here. The app does not move money.</p>
              <div className="flex flex-wrap gap-gutter-sm">
                <Button writeAction variant="dark" disabled={!canFinalize || isBusy} onClick={() => onOpen({ kind: 'finalize', run })}>Finalize</Button>
                <Button writeAction variant="secondary" disabled={isBusy} onClick={() => onOpen({ kind: 'compute', month: run.month, isFirst: false })}>Recalculate</Button>
                <Button writeAction variant="secondary" disabled={isBusy} onClick={() => onOpen({ kind: 'discard', run })}>Discard</Button>
              </div>
            </>
          ) : (
            <p>This month is locked. Record each payment here after you make it: the app does not move money. Later corrections are made with adjustments.</p>
          )}
        </section>
      </div>
    </div>
  )
}

const PAY_COLUMNS = 'md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.5rem_6.5rem_7rem] md:gap-x-3'

function PayRow({ line, balance, index, largest, isBusy, onOpen }: {
  line: PayrollLine
  balance: SalaryBalance | null
  index: number
  largest: bigint
  isBusy: boolean
  onOpen: (dialog: OpenDialog) => void
}) {
  // Draft: what is left of the salary, and the cut. Final: paid, and still owed.
  const [first, second] = balance ? [balance.paidPaise, balance.owedPaise] : [line.netPaise, line.deductionPaise]
  return (
    <li className={`py-gutter-md last:pb-0 grid grid-cols-2 gap-gutter-sm items-center ${PAY_COLUMNS}`}>
      <div className="col-span-2 md:col-span-1 flex items-center gap-gutter-sm min-w-0">
        <Avatar name={line.employeeName} index={index} />
        <div className="min-w-0 flex flex-col gap-gutter-xs">
          <p className="font-title text-title-sm text-on-surface break-words">{line.employeeName}</p>
          <p className="font-body text-body-sm text-on-surface-variant">
            {line.employeeCode}{line.eligibleDays === line.daysInMonth ? '' : `, ${line.eligibleDays} of ${line.daysInMonth} days`}
          </p>
          {balance ? <Badge variant={STATUS_TONES[balance.status]}>{SALARY_STATUS_LABELS[balance.status]}</Badge> : null}
        </div>
      </div>
      <div aria-hidden="true" className="col-span-2 md:col-span-1 flex h-7 rounded bg-surface overflow-hidden gap-0.5">
        {first > 0n ? <span className={balance ? 'bg-success' : 'bg-orange'} style={{ width: `${percentOf(first, largest)}%` }} /> : null}
        {second > 0n ? <span className={`min-w-1 ${balance ? 'bg-golden' : 'bg-error'}`} style={{ width: `${percentOf(second, largest)}%` }} /> : null}
      </div>
      <p className={`md:text-right font-body text-body-sm tabular-nums ${line.deductionPaise > 0n ? 'text-error' : 'text-on-surface-variant'}`}>
        <span className="md:sr-only">Cut </span>
        {line.deductionPaise > 0n ? formatPaiseInr(-line.deductionPaise) : 'None'}
      </p>
      <div className="text-right">
        <p className="font-title text-title-sm tabular-nums text-on-surface">
          <span className="block md:sr-only font-body text-body-sm font-normal text-on-surface-variant">To pay </span>
          {formatPaiseInr(balance ? balance.entitlementPaise : line.netPaise)}
        </p>
        {balance && balance.owedPaise > 0n ? <p className="font-body text-body-sm tabular-nums text-warning">{formatPaiseInr(balance.owedPaise)} owed</p> : null}
      </div>
      <div className="col-span-2 md:col-span-1 flex items-center justify-end gap-3">
        {balance && balance.owedPaise > 0n ? (
          <Button writeAction size="sm" disabled={isBusy} aria-label={`Record payment to ${line.employeeName}`} onClick={() => onOpen({ kind: 'pay', employeeId: line.employeeId })}>Pay</Button>
        ) : null}
        <button type="button" className={`${PANEL_LINK_CLASSES} min-h-9 cursor-pointer`} aria-label={`View salary of ${line.employeeName}`} onClick={() => onOpen({ kind: 'details', employeeId: line.employeeId })}>View</button>
      </div>
    </li>
  )
}
