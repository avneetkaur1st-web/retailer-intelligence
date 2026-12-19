import { EyeOff, IndianRupee, Loader2, Pencil, UserX } from 'lucide-react'
import { useMemo } from 'react'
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
import { EmployeeStatusBadge } from './EmployeeStatusBadge.tsx'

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
    ? `${from} – ${formatCalendarDate(entry.effectiveTo)}`
    : `From ${from}`
}

interface EmployeeDetailsDialogProps {
  client: StaffClient | null
  employee: EmployeeWithSalary
  onClose: () => void
  onEdit: () => void
  onDeactivate: () => void
  onAnonymize: () => void
  onChangeSalary: (latest: CompensationRecord | null) => void
  onWithdraw: (record: CompensationRecord) => void
}

export function EmployeeDetailsDialog({
  client,
  employee,
  onClose,
  onEdit,
  onDeactivate,
  onAnonymize,
  onChangeSalary,
  onWithdraw,
}: EmployeeDetailsDialogProps) {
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

  const facts: readonly (readonly [string, string])[] = [
    ['Job title', employee.designation],
    ['Phone', employee.phone ?? 'Not recorded'],
    ['Joining date', formatCalendarDate(employee.joinedOn)],
    ...(employee.deactivatedOn
      ? ([
          ['Last working day', formatCalendarDate(employee.deactivatedOn)],
          ['Reason for leaving', employee.deactivationReason ?? 'Not recorded'],
        ] as const)
      : []),
  ]

  return (
    <Modal
      isOpen
      onClose={onClose}
      eyebrow={employee.employeeCode}
      title={employee.fullName}
      size="xl"
      closeLabel="Close employee details dialog"
      footer={
        <>
          {isActive ? (
            <Button
              variant="danger-outline"
              size="sm"
              leftIcon={<UserX className="w-4 h-4" />}
              onClick={onDeactivate}
            >
              Deactivate
            </Button>
          ) : null}
          {!isActive && !employee.isAnonymized ? (
            <Button
              variant="danger-outline"
              size="sm"
              leftIcon={<EyeOff className="w-4 h-4" />}
              onClick={onAnonymize}
            >
              Anonymize
            </Button>
          ) : null}
          {employee.isAnonymized ? null : (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Pencil className="w-4 h-4" />}
              onClick={onEdit}
            >
              Edit Details
            </Button>
          )}
          {isActive ? (
            <Button
              size="sm"
              leftIcon={<IndianRupee className="w-4 h-4" />}
              disabled={history === null}
              onClick={() => onChangeSalary(inForce)}
            >
              Change Salary
            </Button>
          ) : null}
        </>
      }
    >
      <div>
        <EmployeeStatusBadge employee={employee} />
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="font-label text-label-sm text-on-surface-variant">{label}</dt>
            <dd className="font-body text-body-md text-on-surface break-words">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Salary history" className="flex flex-col gap-gutter-sm">
        <h3 className="font-title text-title-md text-on-surface">Salary history</h3>
        {error ? (
          <StatusBanner
            tone="error"
            description={error}
            actions={
              <Button variant="secondary" size="sm" isLoading={isLoading} onClick={reload}>
                Try Again
              </Button>
            }
          />
        ) : history === null ? (
          <p
            role="status"
            className="flex items-center gap-gutter-sm font-label text-label-lg text-on-surface-variant"
          >
            <Loader2 className="w-4 h-4 animate-spin text-accent" aria-hidden="true" />
            Loading salary history...
          </p>
        ) : history.length === 0 ? (
          <p className="font-body text-body-md text-on-surface-variant">
            No salary is recorded.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-outline-variant rounded-md border border-outline-variant">
            {history.map((entry) => {
              const inactiveEntry = entry.state === 'replaced' || entry.state === 'withdrawn'
              const canWithdraw =
                isActive && !inactiveEntry && entry.effectiveFrom !== employee.joinedOn
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md"
                >
                  <div className="min-w-0">
                    <p
                      className={`font-mono tabular-nums text-body-md ${
                        inactiveEntry ? 'text-on-surface-variant' : 'text-on-surface'
                      }`}
                    >
                      {entry.monthlySalaryPaise === null
                        ? 'Change withdrawn'
                        : `${formatPaiseInr(entry.monthlySalaryPaise)} / month`}
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {describePeriod(entry)}
                      {entry.attendanceDeductionsEnabled && !inactiveEntry
                        ? ' • Unpaid absences deducted'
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
                      <Button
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
    </Modal>
  )
}
