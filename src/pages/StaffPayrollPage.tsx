import { IndianRupee } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { KpiCard } from '../components/shared/KpiCard.tsx'
import { AdjustmentDialog, PayDetailsDialog } from '../components/staff/PayrollDialogs.tsx'
import { ConfirmDialog, MoneyDialog } from '../components/staff/StaffActionDialogs.tsx'
import { EmptyPanel, LoadedContent, SelectField, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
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
} from '../services/staffPayrollService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { PayrollLine, PayrollRun, SalaryBalance, SalaryPayment, SalaryStatus } from '../types/staffPayroll.ts'
import { formatPaiseInr } from '../utils/money.ts'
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
        title={`${storeName} — Payroll`}
        subtitle={overview.value ? `${formatPaiseInr(totalOwed)} in salaries still owed for all finalized months` : undefined}
        message={message}
        noun="payroll"
        hasLoaded={overview.value !== null}
        isLoading={overview.isLoading || runDetails.isLoading}
        error={overview.error}
        reload={reload}
      >
        {next.kind === 'first' ? (
          <section aria-label="First payroll" className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-md text-on-surface">Start payroll</h3>
              <p className="font-body text-body-md text-on-surface-variant">
                Choose the first month to pay through this app. Earlier months can no longer be added once it is finalized.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-gutter-sm">
              <SelectField
                label="First month" value={firstMonth} onChange={setFirstMonth}
                options={monthOptions.map((value) => ({ value, label: formatMonth(value) }))}
              />
              <Button onClick={() => open({ kind: 'compute', month: firstMonth, isFirst: true })}>Calculate Payroll</Button>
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
              <Button size="sm" variant={next.hasEnded ? 'primary' : 'secondary'} onClick={() => open({ kind: 'compute', month: next.month, isFirst: false })}>
                {next.hasEnded ? 'Calculate Payroll' : 'Preview Payroll'}
              </Button>
            }
          />
        ) : null}

        {selected === null ? (
          <EmptyPanel icon={<IndianRupee className="w-8 h-8" />} title="No payroll yet" />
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
                  run={details.run}
                  lines={details.lines}
                  balanceOf={balanceOf}
                  canFinalize={lastDayOfMonth(details.run.month) < today}
                  isBusy={runDetails.isLoading || runDetails.error !== null}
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
          eyebrow="PAYROLL"
          title={`Calculate ${formatMonth(dialog.month)}`}
          submitLabel="Calculate"
          savedMessage={`A draft for ${formatMonth(dialog.month)} is ready to review.`}
          send={() => computePayrollDraft(client, businessId, dialog.month)}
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
          eyebrow="PAYROLL"
          title={`Finalize ${formatMonth(dialog.run.month)}`}
          submitLabel="Finalize Payroll"
          savedMessage={`Payroll for ${formatMonth(dialog.run.month)} is finalized. Payments can now be recorded.`}
          send={() => finalizePayrollRun(client, dialog.run)}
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
            setChosenRun(null)
            setDialog(null)
            setMessage(text)
            overview.reload()
          }}
          eyebrow="PAYROLL"
          title={`Discard ${formatMonth(dialog.run.month)} Draft`}
          submitLabel="Discard Draft"
          submitVariant="danger-outline"
          savedMessage="The draft was discarded."
          send={() => discardPayrollDraft(client, dialog.run.id)}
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
          submitLabel="Record Payment"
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
          title="Reverse Payment"
          description="Use this when a payment was wrong or came back. The payment stays in the history and the amount is owed again."
          submitLabel="Reverse Payment"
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
  run: PayrollRun
  lines: readonly PayrollLine[]
  balanceOf: (employeeId: string) => SalaryBalance | null
  canFinalize: boolean
  /** While loading, or after a failed refresh, the figures may be old. */
  isBusy: boolean
  onOpen: (dialog: OpenDialog) => void
}

function RunView({ run, lines, balanceOf, canFinalize, isBusy, onOpen }: RunViewProps) {
  const isDraft = run.status === 'draft'
  const owedPaise = lines.reduce((total, line) => total + (balanceOf(line.employeeId)?.owedPaise ?? 0n), 0n)
  const amount = (value: bigint) => <span className="font-mono tabular-nums text-body-md text-on-surface whitespace-nowrap">{formatPaiseInr(value)}</span>
  const actions = (line: PayrollLine) => {
    const balance = balanceOf(line.employeeId)
    return (
      <div className="flex flex-wrap justify-end gap-gutter-xs">
        {balance && balance.owedPaise > 0n ? (
          <Button size="sm" aria-label={`Record payment to ${line.employeeName}`} onClick={() => onOpen({ kind: 'pay', employeeId: line.employeeId })}>Pay</Button>
        ) : null}
        <Button variant="secondary" size="sm" aria-label={`View salary of ${line.employeeName}`} onClick={() => onOpen({ kind: 'details', employeeId: line.employeeId })}>View</Button>
      </div>
    )
  }
  const status = (line: PayrollLine) => {
    const balance = balanceOf(line.employeeId)
    return balance ? <Badge variant={STATUS_TONES[balance.status]}>{SALARY_STATUS_LABELS[balance.status]}</Badge> : <Badge variant="neutral">Draft</Badge>
  }
  const columns: readonly DataTableColumn<PayrollLine>[] = [
    {
      key: 'employee',
      header: 'Employee',
      renderCell: (line) => (
        <div className="flex flex-col min-w-0 max-w-60">
          <span className="font-body text-body-md text-on-surface truncate">{line.employeeName}</span>
          <span className="font-mono text-label-sm text-on-surface-variant">{line.employeeCode}</span>
        </div>
      ),
    },
    { key: 'days', header: 'Days', align: 'right', renderCell: (line) => `${line.eligibleDays} / ${line.daysInMonth}` },
    { key: 'base', header: 'Salary', align: 'right', renderCell: (line) => amount(line.basePaise) },
    { key: 'deduction', header: 'Absence', align: 'right', renderCell: (line) => amount(-line.deductionPaise) },
    { key: 'net', header: 'Net Salary', align: 'right', renderCell: (line) => amount(line.netPaise) },
    ...(isDraft
      ? []
      : [{ key: 'owed', header: 'Owed', align: 'right' as const, renderCell: (line: PayrollLine) => amount(balanceOf(line.employeeId)?.owedPaise ?? 0n) }]),
    { key: 'status', header: 'Status', renderCell: status },
    { key: 'actions', header: 'Actions', align: 'right', renderCell: actions },
  ]

  return (
    <>
      {isDraft ? (
        <StatusBanner
          tone="warning"
          title="Draft: not final yet"
          description={
            canFinalize
              ? 'Check every salary. If attendance or salaries changed since, recalculate first.'
              : `A preview only. It can be finalized after ${formatCalendarDate(lastDayOfMonth(run.month))}.`
          }
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={() => onOpen({ kind: 'discard', run })}>Discard</Button>
              <Button variant="secondary" size="sm" onClick={() => onOpen({ kind: 'compute', month: run.month, isFirst: false })}>Recalculate</Button>
              <Button size="sm" disabled={!canFinalize || isBusy} onClick={() => onOpen({ kind: 'finalize', run })}>Finalize</Button>
            </>
          }
        />
      ) : null}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        <KpiCard density="compact" label="Salaries" value={formatPaiseInr(run.totalBasePaise)} />
        <KpiCard density="compact" label="Deducted for absence" value={formatPaiseInr(run.totalDeductionsPaise)} />
        <KpiCard density="compact" label="Net payroll" value={formatPaiseInr(run.totalNetPaise)} />
        <KpiCard density="compact" label={isDraft ? 'Employees' : 'Still owed'} value={isDraft ? String(run.employeeCount) : formatPaiseInr(owedPaise)} />
      </div>
      {lines.length === 0 ? (
        <EmptyPanel title="No one was employed in this month" />
      ) : (
        <>
          <ul className="sm:hidden flex flex-col gap-gutter-sm">
            {lines.map((line) => (
              <li key={line.employeeId} className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <p className="font-body text-body-md text-on-surface break-words">{line.employeeName}</p>
                    <p className="font-body text-body-sm text-on-surface-variant">{line.employeeCode} • {line.eligibleDays} of {line.daysInMonth} days</p>
                  </div>
                  {status(line)}
                </div>
                <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                  <div className="flex flex-col">
                    {amount(line.netPaise)}
                    {isDraft ? null : (
                      <span className="font-label text-label-sm text-on-surface-variant">{formatPaiseInr(balanceOf(line.employeeId)?.owedPaise ?? 0n)} owed</span>
                    )}
                  </div>
                  {actions(line)}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <DataTable columns={columns} rows={lines} getRowKey={(line) => line.employeeId} caption={`Payroll for ${formatMonth(run.month)}`} />
          </div>
        </>
      )}
    </>
  )
}
