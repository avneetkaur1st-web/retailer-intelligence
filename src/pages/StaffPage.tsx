import { UserPlus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { AnonymizeEmployeeDialog } from '../components/staff/AnonymizeEmployeeDialog.tsx'
import { EmployeeDetails, EmployeeDetailsDialog } from '../components/staff/EmployeeDetailsDialog.tsx'
import {
  AddEmployeeDialog,
  ChangeSalaryDialog,
  DeactivateEmployeeDialog,
  EditEmployeeDialog,
  WithdrawSalaryDialog,
} from '../components/staff/EmployeeDialogs.tsx'
import { EmployeeStatusBadge } from '../components/staff/EmployeeStatusBadge.tsx'
import { Avatar, CountTabs, EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import { useEmployees } from '../hooks/useStaff.ts'
import { useAttendanceDay } from '../hooks/useStaffOperations.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { CompensationRecord, EmployeeWithSalary } from '../types/staff.ts'
import { formatPaiseInr } from '../utils/money.ts'
import { dayStatus } from '../utils/staffDisplay.ts'
import {
  filterEmployees,
  totalCurrentSalary,
  type EmployeeStatusFilter,
} from '../utils/staffRecords.ts'
import { formatCalendarDate, todayInIndia } from '../utils/staffValidation.ts'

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
  // Only for the "At work now" labels. Without it the list still works.
  const today = useAttendanceDay(client, businessId, todayInIndia())
  const isWide = useMediaQuery('(min-width: 1280px)')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<EmployeeStatusFilter>('active')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  /** Counts saves, so the side panel loads the salary history again. */
  const [saves, setSaves] = useState(0)

  const visible = filterEmployees(employees, search, status)
  const activeCount = employees.filter((employee) => employee.status === 'active').length
  const panelEmployee = isWide ? (visible.find((employee) => employee.id === selectedId) ?? visible[0] ?? null) : null

  const open = (next: OpenDialog) => {
    setMessage(null)
    setDialog(next)
  }
  const reloadAll = () => {
    reload()
    today.reload()
  }

  const statusOf = (employee: EmployeeWithSalary) => {
    const now = employee.status === 'active' && today.value ? dayStatus(employee.id, today.value) : null
    return now ? <Badge variant={now.isWorking ? 'success' : 'neutral'}>{now.label}</Badge> : <EmployeeStatusBadge employee={employee} />
  }

  const selected =
    dialog && dialog.kind !== 'add'
      ? (employees.find((employee) => employee.id === dialog.employeeId) ?? null)
      : null
  const closeDialog = () => setDialog(null)
  const formProps = {
    client,
    onStale: reload,
    onSaved: (text: string) => {
      setDialog(null)
      setMessage(text)
      setSaves((count) => count + 1)
      reload()
    },
  }
  const backToDetails = (employeeId: string) => () =>
    setDialog(isWide ? null : { kind: 'details', employeeId })
  const detailsFor = (employee: EmployeeWithSalary) => ({
    client,
    employee,
    index: employees.indexOf(employee),
    status: statusOf(employee),
    onEdit: () => open({ kind: 'edit', employeeId: employee.id }),
    onDeactivate: () => open({ kind: 'deactivate', employeeId: employee.id }),
    onAnonymize: () => open({ kind: 'anonymize', employeeId: employee.id }),
    onChangeSalary: (latest: CompensationRecord | null) => open({ kind: 'salary', employeeId: employee.id, latest }),
    onWithdraw: (record: CompensationRecord) => open({ kind: 'withdraw', employeeId: employee.id, record }),
  })

  return (
    <>
      <StaffPageFrame
        title={`${storeName} staff`}
        subtitle={
          hasLoaded
            ? `${activeCount} active ${activeCount === 1 ? 'employee' : 'employees'}, ${formatPaiseInr(totalCurrentSalary(employees))} in current monthly salaries`
            : undefined
        }
        message={message}
        noun="staff"
        hasLoaded={hasLoaded}
        isLoading={isLoading}
        error={error}
        reload={reloadAll}
        actions={
          <Button writeAction leftIcon={<UserPlus className="w-4 h-4" />} disabled={!hasLoaded} onClick={() => open({ kind: 'add' })}>
            Add employee
          </Button>
        }
      >
        {employees.length === 0 ? (
          <EmptyPanel title="No employees yet">
            <p>Add your first employee with their joining date and monthly salary.</p>
            <Button writeAction onClick={() => open({ kind: 'add' })}>Add employee</Button>
          </EmptyPanel>
        ) : (
          <div className={`grid items-start gap-gutter-md ${panelEmployee ? 'grid-cols-[minmax(0,1fr)_minmax(320px,360px)]' : 'grid-cols-1'}`}>
            <div className="min-w-0 flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <CountTabs
                  ariaLabel="Filter by employment status"
                  value={status}
                  onChange={setStatus}
                  options={[
                    { value: 'active', label: 'Active', count: activeCount },
                    { value: 'inactive', label: 'Inactive', count: employees.length - activeCount },
                    { value: 'all', label: 'All', count: employees.length },
                  ]}
                />
                <SearchInput label="Search staff" placeholder="Name, job, code or phone" value={search} onChange={setSearch} />
              </div>

              {visible.length === 0 ? (
                <EmptyPanel title="No matching employees">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearch('')
                      setStatus('all')
                    }}
                  >
                    Show all staff
                  </Button>
                </EmptyPanel>
              ) : (
                <ul aria-label="Employees" className="flex flex-col gap-gutter-sm">
                  {visible.map((employee) => (
                    <li key={employee.id}>
                      <EmployeeRow
                        employee={employee}
                        index={employees.indexOf(employee)}
                        status={statusOf(employee)}
                        isSelected={employee.id === panelEmployee?.id}
                        onSelect={() => {
                          setSelectedId(employee.id)
                          if (!isWide) open({ kind: 'details', employeeId: employee.id })
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {panelEmployee ? (
              <aside
                aria-label="Selected employee"
                className="min-w-0 sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-xl"
              >
                <EmployeeDetails key={`${panelEmployee.id}/${saves}`} {...detailsFor(panelEmployee)} />
              </aside>
            ) : null}
          </div>
        )}
      </StaffPageFrame>

      {dialog?.kind === 'add' ? (
        <AddEmployeeDialog {...formProps} businessId={businessId} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === 'details' && selected && !isWide ? (
        <EmployeeDetailsDialog {...detailsFor(selected)} onClose={closeDialog} />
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
    </>
  )
}

interface EmployeeRowProps {
  employee: EmployeeWithSalary
  index: number
  status: ReactNode
  isSelected: boolean
  onSelect: () => void
}

function EmployeeRow({ employee, index, status, isSelected, onSelect }: EmployeeRowProps) {
  const { currentSalary, nextSalary } = employee
  return (
    <button
      type="button"
      aria-current={isSelected ? true : undefined}
      onClick={onSelect}
      className={`w-full rounded-xl p-gutter-md grid grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_minmax(6.5rem,auto)] items-center gap-x-gutter-md gap-y-gutter-sm text-left text-on-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
        isSelected ? 'bg-golden' : 'bg-surface-container hover:bg-surface-container-high'
      }`}
    >
      <span className="sr-only">View </span>
      <Avatar name={employee.fullName} index={isSelected ? 2 : index} />
      <span className="min-w-0">
        <span className="block font-title text-title-md break-words">{employee.fullName}</span>
        <span className="block font-body text-body-sm break-words">{employee.designation}</span>
        <span className="sm:hidden block font-body text-body-sm break-words">{employee.phone}</span>
      </span>
      <span className="hidden sm:block font-body text-body-sm tabular-nums break-words">{employee.phone}</span>
      <span className="col-start-2 row-start-2 sm:col-auto sm:row-auto">{status}</span>
      <span className="col-start-3 row-start-1 sm:col-auto sm:row-auto text-right">
        <span className="block font-title text-title-md tabular-nums whitespace-nowrap">
          {currentSalary ? formatPaiseInr(currentSalary.monthlySalaryPaise) : 'Not set'}
        </span>
        {employee.status === 'inactive' ? (
          <span className="block font-body text-body-sm">Last salary</span>
        ) : nextSalary ? (
          <span className="block font-body text-body-sm">
            {formatPaiseInr(nextSalary.monthlySalaryPaise)} from {formatCalendarDate(nextSalary.effectiveFrom)}
          </span>
        ) : null}
      </span>
    </button>
  )
}
