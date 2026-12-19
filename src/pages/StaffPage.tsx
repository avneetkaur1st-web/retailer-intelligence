import { Eye, Loader2, RefreshCw, SearchX, UserPlus, Users } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { AnonymizeEmployeeDialog } from '../components/staff/AnonymizeEmployeeDialog.tsx'
import { EmployeeDetailsDialog } from '../components/staff/EmployeeDetailsDialog.tsx'
import {
  AddEmployeeDialog,
  ChangeSalaryDialog,
  DeactivateEmployeeDialog,
  EditEmployeeDialog,
  WithdrawSalaryDialog,
} from '../components/staff/EmployeeDialogs.tsx'
import { EmployeeStatusBadge } from '../components/staff/EmployeeStatusBadge.tsx'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SegmentedToggle, type SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useEmployees } from '../hooks/useStaff.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { CompensationRecord, EmployeeWithSalary } from '../types/staff.ts'
import { formatPaiseInr } from '../utils/money.ts'
import {
  filterEmployees,
  totalCurrentSalary,
  type EmployeeStatusFilter,
} from '../utils/staffRecords.ts'
import { formatCalendarDate } from '../utils/staffValidation.ts'

const STATUS_OPTIONS: readonly SegmentedOption<EmployeeStatusFilter>[] = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'all', label: 'All' },
]

type OpenDialog =
  | { readonly kind: 'add' }
  | { readonly kind: 'details' | 'edit' | 'deactivate' | 'anonymize'; readonly employeeId: string }
  | {
      readonly kind: 'salary'
      readonly employeeId: string
      readonly latest: CompensationRecord | null
    }
  | {
      readonly kind: 'withdraw'
      readonly employeeId: string
      readonly record: CompensationRecord
    }

function SalaryCell({ employee }: { employee: EmployeeWithSalary }) {
  const { currentSalary, nextSalary } = employee
  return (
    <div className="flex flex-col">
      <span className="font-mono tabular-nums text-body-md text-on-surface whitespace-nowrap">
        {currentSalary ? formatPaiseInr(currentSalary.monthlySalaryPaise) : '—'}
      </span>
      {employee.status === 'inactive' ? (
        <span className="font-label text-label-sm text-on-surface-variant">Last salary</span>
      ) : nextSalary ? (
        <span className="font-label text-label-sm text-accent whitespace-nowrap">
          {formatPaiseInr(nextSalary.monthlySalaryPaise)} from{' '}
          {formatCalendarDate(nextSalary.effectiveFrom)}
        </span>
      ) : null}
    </div>
  )
}

export function StaffPage() {
  const { business } = useBusiness()
  if (!business) return null
  // The key resets every dialog, filter and message when the business changes.
  return (
    <StaffContent
      key={business.id}
      client={supabase}
      businessId={business.id}
      storeName={business.storeName}
    />
  )
}

interface StaffContentProps {
  client: StaffClient | null
  businessId: string
  storeName: string
}

function StaffContent({ client, businessId, storeName }: StaffContentProps) {
  const { employees, hasLoaded, isLoading, error, reload } = useEmployees(client, businessId)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<EmployeeStatusFilter>('active')
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const visible = useMemo(
    () => filterEmployees(employees, search, status),
    [employees, search, status],
  )
  const activeCount = employees.filter((employee) => employee.status === 'active').length

  const open = useCallback((next: OpenDialog) => {
    setSuccessMessage(null)
    setDialog(next)
  }, [])

  const columns = useMemo<readonly DataTableColumn<EmployeeWithSalary>[]>(
    () => [
      {
        key: 'employee',
        header: 'Employee',
        renderCell: (employee) => (
          <div className="flex flex-col min-w-0 max-w-60">
            <span className="font-body text-body-md text-on-surface truncate">
              {employee.fullName}
            </span>
            <span className="font-mono text-label-sm text-on-surface-variant">
              {employee.employeeCode}
            </span>
          </div>
        ),
      },
      {
        key: 'designation',
        header: 'Job Title',
        renderCell: (employee) => (
          <span className="block max-w-48 truncate font-body text-body-md text-on-surface">
            {employee.designation}
          </span>
        ),
      },
      {
        key: 'joined',
        header: 'Joined',
        renderCell: (employee) => (
          <span className="font-body text-body-sm text-on-surface whitespace-nowrap">
            {formatCalendarDate(employee.joinedOn)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        renderCell: (employee) => <EmployeeStatusBadge employee={employee} />,
      },
      {
        key: 'salary',
        header: 'Monthly Salary',
        align: 'right',
        renderCell: (employee) => <SalaryCell employee={employee} />,
      },
      {
        key: 'actions',
        header: 'Details',
        align: 'right',
        renderCell: (employee) => (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Eye className="w-3.5 h-3.5" />}
            aria-label={`View ${employee.fullName}`}
            onClick={() => open({ kind: 'details', employeeId: employee.id })}
          >
            View
          </Button>
        ),
      },
    ],
    [open],
  )

  const selected =
    dialog && dialog.kind !== 'add'
      ? (employees.find((employee) => employee.id === dialog.employeeId) ?? null)
      : null
  const closeDialog = () => setDialog(null)
  const formProps = {
    client,
    onStale: reload,
    onSaved: (message: string) => {
      setDialog(null)
      setSuccessMessage(message)
      reload()
    },
  }
  const backToDetails = (employeeId: string) => () => setDialog({ kind: 'details', employeeId })

  return (
    <div className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <p className="font-label text-label-sm uppercase tracking-wider text-accent">
            STAFF & PAYROLL
          </p>
          <h2 className="font-headline text-headline-sm text-on-surface">
            {storeName} — Staff
          </h2>
          {hasLoaded ? (
            <p className="font-body text-body-md text-on-surface-variant">
              {activeCount} active {activeCount === 1 ? 'employee' : 'employees'} •{' '}
              {formatPaiseInr(totalCurrentSalary(employees))} in current monthly salaries
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />}
            disabled={isLoading}
            onClick={reload}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            leftIcon={<UserPlus className="w-4 h-4" />}
            disabled={!hasLoaded}
            onClick={() => open({ kind: 'add' })}
          >
            Add Employee
          </Button>
        </div>
      </div>

      {successMessage ? (
        <StatusBanner tone="success" description={successMessage} announce />
      ) : null}

      {error ? (
        <StatusBanner
          tone="error"
          title={hasLoaded ? 'Could Not Refresh Staff' : 'Could Not Load Staff'}
          description={hasLoaded ? `${error} The list below may be out of date.` : error}
          actions={
            <Button variant="secondary" size="sm" isLoading={isLoading} onClick={reload}>
              Try Again
            </Button>
          }
        />
      ) : null}

      {!hasLoaded ? (
        error ? null : (
        <div
          role="status"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2 className="w-5 h-5 animate-spin text-accent shrink-0" aria-hidden="true" />
          <span className="font-label text-label-lg">Loading staff...</span>
        </div>
        )
      ) : employees.length === 0 ? (
        <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
          <Users className="w-8 h-8 text-on-surface-variant" aria-hidden="true" />
          <p className="font-title text-title-md text-on-surface">No employees yet</p>
          <p className="font-body text-body-md text-on-surface-variant max-w-md">
            Add your first employee with their joining date and monthly salary.
          </p>
          <Button size="sm" onClick={() => open({ kind: 'add' })}>
            Add Employee
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <SearchInput
              label="Search staff"
              placeholder="Search name, code, job title or phone"
              value={search}
              onChange={setSearch}
            />
            <SegmentedToggle
              ariaLabel="Filter by employment status"
              options={STATUS_OPTIONS}
              value={status}
              onChange={setStatus}
            />
          </div>

          {visible.length === 0 ? (
            <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
              <SearchX className="w-8 h-8 text-on-surface-variant" aria-hidden="true" />
              <p className="font-title text-title-md text-on-surface">No matching employees</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setStatus('all')
                }}
              >
                Show All Staff
              </Button>
            </div>
          ) : (
            <>
              <ul className="sm:hidden flex flex-col gap-gutter-sm">
                {visible.map((employee) => (
                  <li
                    key={employee.id}
                    className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                  >
                    <div className="flex items-start justify-between gap-gutter-sm">
                      <div className="min-w-0">
                        <p className="font-body text-body-md text-on-surface break-words">
                          {employee.fullName}
                        </p>
                        <p className="font-body text-body-sm text-on-surface-variant break-words">
                          {employee.employeeCode} • {employee.designation}
                        </p>
                      </div>
                      <EmployeeStatusBadge employee={employee} />
                    </div>
                    <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                      <SalaryCell employee={employee} />
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={`View ${employee.fullName}`}
                        onClick={() => open({ kind: 'details', employeeId: employee.id })}
                      >
                        View
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block">
                <DataTable
                  columns={columns}
                  rows={visible}
                  getRowKey={(employee) => employee.id}
                  caption="Employees"
                />
              </div>
            </>
          )}
        </>
      )}

      {dialog?.kind === 'add' ? (
        <AddEmployeeDialog {...formProps} businessId={businessId} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === 'details' && selected ? (
        <EmployeeDetailsDialog
          client={client}
          employee={selected}
          onClose={closeDialog}
          onEdit={() => open({ kind: 'edit', employeeId: selected.id })}
          onDeactivate={() => open({ kind: 'deactivate', employeeId: selected.id })}
          onAnonymize={() => open({ kind: 'anonymize', employeeId: selected.id })}
          onChangeSalary={(latest) => open({ kind: 'salary', employeeId: selected.id, latest })}
          onWithdraw={(record) => open({ kind: 'withdraw', employeeId: selected.id, record })}
        />
      ) : null}
      {dialog?.kind === 'edit' && selected ? (
        <EditEmployeeDialog
          {...formProps}
          employee={selected}
          onClose={backToDetails(selected.id)}
        />
      ) : null}
      {dialog?.kind === 'deactivate' && selected ? (
        <DeactivateEmployeeDialog
          {...formProps}
          employee={selected}
          onClose={backToDetails(selected.id)}
        />
      ) : null}
      {dialog?.kind === 'anonymize' && selected ? (
        <AnonymizeEmployeeDialog
          {...formProps}
          employee={selected}
          onClose={backToDetails(selected.id)}
        />
      ) : null}
      {dialog?.kind === 'salary' && selected ? (
        <ChangeSalaryDialog
          {...formProps}
          employee={selected}
          latestRecord={dialog.latest}
          onClose={backToDetails(selected.id)}
        />
      ) : null}
      {dialog?.kind === 'withdraw' && selected ? (
        <WithdrawSalaryDialog
          {...formProps}
          employee={selected}
          record={dialog.record}
          onClose={backToDetails(selected.id)}
        />
      ) : null}
    </div>
  )
}
