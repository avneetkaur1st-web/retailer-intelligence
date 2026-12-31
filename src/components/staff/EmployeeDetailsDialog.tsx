import { isDemoTab } from '../../demo/demoMode.ts'
import { Loader2 } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useCompensationHistory } from '../../hooks/useStaff.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type {
  CompensationHistoryEntry,
  CompensationRecord,
  CompensationState,
  EmployeeWithSalary,
} from '../../types/staff.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { buildCompensationHistory, salaryDateFor } from '../../utils/staffRecords.ts'
import { formatCalendarDate, todayInIndia } from '../../utils/staffValidation.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { Avatar } from './StaffPageParts.tsx'

const PANEL_BUTTON =
  'min-h-[42px] rounded px-gutter-md font-label text-label-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cream focus-visible:ring-offset-2 focus-visible:ring-offset-chocolate disabled:opacity-50 disabled:cursor-not-allowed'

const STATE_LABELS: Record<CompensationState, string> = {
  current: 'Current',
  scheduled: 'Scheduled',
  past: 'Past',
  replaced: 'Replaced',
  withdrawn: 'Withdrawn',
}

function describePeriod(entry: CompensationHistoryEntry): string {
  const from = formatCalendarDate(entry.effectiveFrom)
  if (entry.state === 'replaced' || entry.state === 'withdrawn') return `For ${from}`
  return entry.effectiveTo
    ? `${from} to ${formatCalendarDate(entry.effectiveTo)}`
    : `From ${from}`
}

export interface EmployeeDetailsProps {
  client: StaffClient | null
  employee: EmployeeWithSalary
  /** Position in the full list, for the colour of the initials. */
  index: number
  status: ReactNode
  onEdit: () => void
  onDeactivate: () => void
  onAnonymize: () => void
  onChangeSalary: (latest: CompensationRecord | null) => void
  onWithdraw: (record: CompensationRecord) => void
}

/** One employee: salary, details, salary history and every action for them. */
export function EmployeeDetails({
  client, employee, index, status, onEdit, onDeactivate, onAnonymize, onChangeSalary, onWithdraw,
}: EmployeeDetailsProps) {
  const { records, error, isLoading, reload } = useCompensationHistory(
    client,
    employee.businessId,
    employee.id,
  )
  const history = useMemo(
    () =>
      records
        ? buildCompensationHistory(records, salaryDateFor(employee, todayInIndia()))
        : null,
    [records, employee],
  )
  const isActive = employee.status === 'active'
  const inForce =
    history?.find((entry) => entry.state === 'current') ??
    history?.find((entry) => entry.state === 'scheduled') ??
    null
  const before = history?.find((entry) => entry.state === 'past')

  const facts: readonly (readonly [string, string])[] = [
    ['Joined', formatCalendarDate(employee.joinedOn)],
    ['Phone', employee.phone ?? 'Not recorded'],
    ...(before && before.monthlySalaryPaise !== null && before.effectiveTo
      ? ([['Salary before', `${formatPaiseInr(before.monthlySalaryPaise)} until ${formatCalendarDate(before.effectiveTo)}`]] as const)
      : []),
    ...(isActive && employee.nextSalary
      ? ([['Next salary', `${formatPaiseInr(employee.nextSalary.monthlySalaryPaise)} from ${formatCalendarDate(employee.nextSalary.effectiveFrom)}`]] as const)
      : []),
    ...(employee.deactivatedOn
      ? ([
          ['Last working day', formatCalendarDate(employee.deactivatedOn)],
          ['Reason for leaving', employee.deactivationReason ?? 'Not recorded'],
        ] as const)
      : []),
  ]
  const salary = employee.currentSalary ? formatPaiseInr(employee.currentSalary.monthlySalaryPaise) : 'Not set'

  return (
    <div className="min-w-0 flex flex-col gap-gutter-md">
      <section aria-label={employee.fullName} className="min-w-0 rounded-xl bg-chocolate text-cream p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex items-center gap-gutter-md min-w-0">
          <Avatar name={employee.fullName} index={index} size="lg" />
          <div className="min-w-0">
            <h2 className="font-headline text-headline-sm break-words">{employee.fullName}</h2>
            <p className="font-body text-body-md break-words">{employee.designation}, {employee.employeeCode}</p>
          </div>
        </div>
        <div>{status}</div>
        <div>
          <p className="font-label text-label-sm">{isActive ? 'Salary each month' : 'Last salary'}</p>
          <p className={`font-headline font-extrabold tabular-nums leading-tight break-words ${salary.length > 9 ? 'text-headline-lg-mobile' : 'text-headline-lg'}`}>{salary}</p>
        </div>
        <dl className="flex flex-col divide-y divide-cream/20 border-y border-cream/20">
          {facts.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-gutter-md py-gutter-sm">
              <dt className="shrink-0 font-body text-body-sm">{label}</dt>
              <dd className="min-w-0 text-right font-label text-label-lg break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {employee.isAnonymized ? null : (
          <div className="flex flex-col gap-gutter-sm">
            {isActive ? (
              <button
                type="button"
                disabled={history === null || isDemoTab()}
                onClick={() => onChangeSalary(inForce)}
                className={`${PANEL_BUTTON} bg-golden text-chocolate hover:bg-apricot`}
              >
                Change salary
              </button>
            ) : null}
            <button disabled={isDemoTab()} type="button" onClick={onEdit} className={`${PANEL_BUTTON} border border-cream/60 text-cream hover:bg-cream/10`}>
              Edit details
            </button>
          </div>
        )}
      </section>

      <section aria-label="Salary history" className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm">
        <h3 className="font-headline text-headline-sm text-on-surface">Salary history</h3>
        {error ? (
          <StatusBanner
            tone="error"
            description={error}
            actions={
              <Button variant="secondary" size="sm" isLoading={isLoading} onClick={reload}>
                Try again
              </Button>
            }
          />
        ) : history === null ? (
          <p
            role="status"
            className="flex items-center gap-gutter-sm font-label text-label-lg text-on-surface-variant"
          >
            <Loader2 className="w-4 h-4 animate-spin text-accent" aria-hidden="true" />
            Loading salary history…
          </p>
        ) : history.length === 0 ? (
          <p className="font-body text-body-md text-on-surface-variant">
            No salary is recorded.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-outline-variant border-t border-outline-variant">
            {history.map((entry) => {
              const inactiveEntry = entry.state === 'replaced' || entry.state === 'withdrawn'
              const canWithdraw =
                isActive && !inactiveEntry && entry.effectiveFrom !== employee.joinedOn
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-gutter-sm py-gutter-sm"
                >
                  <div className="min-w-0">
                    <p
                      className={`font-label font-bold tabular-nums text-body-md ${
                        inactiveEntry ? 'text-on-surface-variant' : 'text-on-surface'
                      }`}
                    >
                      {entry.monthlySalaryPaise === null
                        ? 'Change withdrawn'
                        : `${formatPaiseInr(entry.monthlySalaryPaise)} each month`}
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {describePeriod(entry)}
                      {entry.attendanceDeductionsEnabled && !inactiveEntry
                        ? ', unpaid absences deducted'
                        : ''}
                    </p>
                    {entry.reason ? (
                      <p className="font-body text-body-sm text-on-surface-variant break-words">
                        {entry.reason}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-gutter-sm">
                    <Badge
                      variant={
                        entry.state === 'current'
                          ? isActive
                            ? 'success'
                            : 'neutral'
                          : entry.state === 'scheduled' && isActive
                            ? 'accent'
                            : 'neutral'
                      }
                    >
                      {entry.state === 'current' && !isActive
                        ? 'Last salary'
                        : entry.state === 'scheduled' && !isActive
                          ? 'Never applied'
                          : STATE_LABELS[entry.state]}
                    </Badge>
                    {canWithdraw ? (
                      <Button writeAction
                        variant="secondary"
                        size="sm"
                        aria-label={`Withdraw the salary from ${formatCalendarDate(entry.effectiveFrom)}`}
                        onClick={() => onWithdraw(entry)}
                      >
                        Withdraw
                      </Button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {isActive || !employee.isAnonymized ? (
        <div className="flex justify-end">
          {isActive ? (
            <Button writeAction variant="danger-outline" size="sm" onClick={onDeactivate}>Deactivate employee</Button>
          ) : (
            <Button writeAction variant="danger-outline" size="sm" onClick={onAnonymize}>Anonymize</Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** The same details in a dialog, for screens without room for the side panel. */
export function EmployeeDetailsDialog({ onClose, ...props }: EmployeeDetailsProps & { onClose: () => void }) {
  return (
    <Modal isOpen onClose={onClose} title="Employee details" closeLabel="Close employee details dialog">
      <EmployeeDetails {...props} />
    </Modal>
  )
}
