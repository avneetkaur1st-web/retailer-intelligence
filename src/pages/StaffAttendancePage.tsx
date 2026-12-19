import { ChevronLeft, ChevronRight, Clock, Users } from 'lucide-react'
import { useState } from 'react'
import { ClockInDialog, ClockOutDialog, DayMarkDialog, ShiftDialog } from '../components/staff/AttendanceDialogs.tsx'
import { ReasonDialog } from '../components/staff/StaffActionDialogs.tsx'
import { EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { TextField } from '../components/staff/StaffFormFields.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useEmployees } from '../hooks/useStaff.ts'
import { useAttendanceDay } from '../hooks/useStaffOperations.ts'
import { supabase } from '../lib/supabase.ts'
import { voidShift } from '../services/staffAttendanceService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { EmployeeRecord } from '../types/staff.ts'
import type { AttendanceEntry, DayMarkRecord } from '../types/staffAttendance.ts'
import { describeShift, employedBetween, formatClock, MARK_LABELS } from '../utils/staffOperations.ts'
import { addDays, formatCalendarDate, isCalendarDate, todayInIndia } from '../utils/staffValidation.ts'

type OpenDialog =
  | { readonly kind: 'in' | 'add'; readonly employee: EmployeeRecord }
  | { readonly kind: 'out' | 'correct' | 'void'; readonly employee: EmployeeRecord; readonly entry: AttendanceEntry }
  | { readonly kind: 'mark'; readonly employee: EmployeeRecord; readonly current: DayMarkRecord | null }

export function StaffAttendancePage() {
  const { business } = useBusiness()
  if (!business) return null
  return <AttendanceContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function AttendanceContent({ client, businessId, storeName }: { client: StaffClient | null; businessId: string; storeName: string }) {
  const today = todayInIndia()
  const [day, setDay] = useState(today)
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const staff = useEmployees(client, businessId)
  const attendance = useAttendanceDay(client, businessId, day)
  const data = attendance.value

  const open = (next: OpenDialog) => {
    setMessage(null)
    setDialog(next)
  }
  const goTo = (next: string) => {
    if (!isCalendarDate(next) || next > todayInIndia()) return
    setMessage(null)
    setDay(next)
  }
  const close = () => setDialog(null)
  const formProps = {
    onClose: close,
    onStale: attendance.reload,
    onSaved: (text: string) => {
      setDialog(null)
      setMessage(text)
      attendance.reload()
    },
  }

  const employees = staff.employees.filter((e) => employedBetween(e, day, day))
  const isFrozen = data?.frozenThrough != null && day <= data.frozenThrough
  const earlierOpen = data?.openEntries.filter((e) => e.workDate !== day) ?? []
  const conflictDays = [...new Set(data?.conflicts.map((c) => c.workDate) ?? [])]
  const employeeOf = (id: string) => staff.employees.find((e) => e.id === id) ?? null

  return (
    <>
      <StaffPageFrame
        title={`${storeName} — Attendance`}
        subtitle="Shifts and day marks, in India time."
        message={message}
        noun="attendance"
        hasLoaded={staff.hasLoaded && data !== null}
        isLoading={staff.isLoading || attendance.isLoading}
        error={staff.error ?? attendance.error}
        reload={() => {
          staff.reload()
          attendance.reload()
        }}
        toolbar={
          <div className="flex flex-wrap items-end gap-gutter-sm">
            <Button variant="secondary" aria-label="Previous day" onClick={() => goTo(addDays(day, -1))}>
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </Button>
            <TextField label="Day" type="date" value={day} max={today} onChange={goTo} />
            <Button variant="secondary" aria-label="Next day" disabled={day >= today} onClick={() => goTo(addDays(day, 1))}>
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </Button>
            {day === today ? null : <Button variant="secondary" onClick={() => goTo(today)}>Today</Button>}
          </div>
        }
      >
        {data ? (
          <>
            {isFrozen ? (
              <StatusBanner description={`Payroll is finalized up to ${formatCalendarDate(data.frozenThrough!)}, so this day can no longer be changed.`} />
            ) : null}
            {earlierOpen.length > 0 ? (
              <StatusBanner
                tone="warning"
                title="Shifts not clocked out"
                description={
                  <ul className="flex flex-col gap-gutter-sm">
                    {earlierOpen.map((entry) => {
                      const employee = employeeOf(entry.employeeId)
                      return (
                        <li key={entry.id} className="flex flex-wrap items-center gap-gutter-sm">
                          <span>{`${employee?.fullName ?? 'Employee'}: ${formatCalendarDate(entry.workDate)}, ${formatClock(entry.startedAt)}`}</span>
                          {employee ? (
                            <>
                              <Button variant="secondary" size="sm" onClick={() => open({ kind: 'out', employee, entry })}>Clock Out</Button>
                              <Button variant="secondary" size="sm" onClick={() => goTo(entry.workDate)}>Open Day</Button>
                            </>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                }
              />
            ) : null}
            {conflictDays.length > 0 ? (
              <StatusBanner
                tone="warning"
                title="Worked time on an unpaid absence"
                description="Payroll cannot be finalized until the shift or the mark is changed."
                actions={conflictDays.map((date) => (
                  <Button key={date} variant="secondary" size="sm" onClick={() => goTo(date)}>{formatCalendarDate(date)}</Button>
                ))}
              />
            ) : null}

            {employees.length === 0 ? (
              <EmptyPanel icon={<Users className="w-8 h-8" />} title="No one was employed on this day">
                <p>Add employees on the Staff page, or choose another day.</p>
              </EmptyPanel>
            ) : (
              <ul className="flex flex-col gap-gutter-sm">
                {employees.map((employee) => {
                  const entries = data.entries.filter((e) => e.employeeId === employee.id)
                  const running = data.openEntries.some((e) => e.employeeId === employee.id)
                  const mark = data.marks.get(employee.id) ?? null
                  const canAdd = !isFrozen && employee.status === 'active'
                  return (
                    <li key={employee.id} className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                        <div className="min-w-0">
                          <p className="font-body text-body-md text-on-surface break-words">{employee.fullName}</p>
                          <p className="font-body text-body-sm text-on-surface-variant break-words">
                            {employee.employeeCode} • {employee.designation}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          {mark && mark.mark !== 'cleared' ? (
                            <Badge variant={mark.mark === 'absent_unpaid' ? 'warning' : 'accent'}>{MARK_LABELS[mark.mark]}</Badge>
                          ) : null}
                          {canAdd && day === today && !running ? (
                            <Button size="sm" leftIcon={<Clock className="w-4 h-4" />} aria-label={`Clock in ${employee.fullName}`} onClick={() => open({ kind: 'in', employee })}>
                              Clock In
                            </Button>
                          ) : null}
                          {canAdd ? (
                            <Button variant="secondary" size="sm" aria-label={`Add shift for ${employee.fullName}`} onClick={() => open({ kind: 'add', employee })}>
                              Add Shift
                            </Button>
                          ) : null}
                          {isFrozen || employee.isAnonymized ? null : (
                            <Button variant="secondary" size="sm" aria-label={`${mark ? 'Change mark' : 'Mark day'} for ${employee.fullName}`} onClick={() => open({ kind: 'mark', employee, current: mark })}>
                              {mark ? 'Change Mark' : 'Mark Day'}
                            </Button>
                          )}
                        </div>
                      </div>
                      {entries.length === 0 ? (
                        <p className="font-body text-body-sm text-on-surface-variant">No shift recorded.</p>
                      ) : (
                        <ul className="flex flex-col divide-y divide-outline-variant border-t border-outline-variant">
                          {entries.map((entry) => (
                            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm pb-gutter-xs">
                              <div className="min-w-0">
                                <p className={`font-mono tabular-nums text-body-sm ${entry.isVoided ? 'line-through text-on-surface-variant' : 'text-on-surface'}`}>
                                  {describeShift(entry)}
                                </p>
                                <p className="font-body text-body-sm text-on-surface-variant break-words">
                                  {[entry.shiftLabel, entry.isCorrection ? 'Corrected entry' : null, entry.note, entry.isVoided ? `Removed: ${entry.voidReason}` : null]
                                    .filter(Boolean).join(' • ')}
                                </p>
                              </div>
                              {entry.isVoided || isFrozen ? null : (
                                <div className="flex flex-wrap gap-gutter-xs">
                                  {entry.endedAt === null ? (
                                    <Button size="sm" aria-label={`Clock out ${employee.fullName}`} onClick={() => open({ kind: 'out', employee, entry })}>Clock Out</Button>
                                  ) : null}
                                  <Button variant="secondary" size="sm" aria-label={`Correct shift of ${employee.fullName}`} onClick={() => open({ kind: 'correct', employee, entry })}>Correct</Button>
                                  <Button variant="secondary" size="sm" aria-label={`Remove shift of ${employee.fullName}`} onClick={() => open({ kind: 'void', employee, entry })}>Remove</Button>
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        ) : null}
      </StaffPageFrame>

      {dialog?.kind === 'in' ? <ClockInDialog {...formProps} client={client} employee={dialog.employee} /> : null}
      {dialog?.kind === 'out' ? <ClockOutDialog {...formProps} client={client} employee={dialog.employee} entry={dialog.entry} /> : null}
      {dialog?.kind === 'add' ? <ShiftDialog {...formProps} client={client} employee={dialog.employee} day={day} entry={null} /> : null}
      {dialog?.kind === 'correct' ? <ShiftDialog {...formProps} client={client} employee={dialog.employee} day={day} entry={dialog.entry} /> : null}
      {dialog?.kind === 'mark' ? <DayMarkDialog {...formProps} client={client} employee={dialog.employee} day={day} current={dialog.current} /> : null}
      {dialog?.kind === 'void' ? (
        <ReasonDialog
          {...formProps}
          eyebrow={dialog.employee.employeeCode}
          title="Remove Shift"
          description={`Remove ${dialog.employee.fullName}’s shift ${describeShift(dialog.entry)}? It stays in the history and no longer counts.`}
          submitLabel="Remove Shift"
          savedMessage="The shift was removed."
          send={(reason) => voidShift(client, { entryId: dialog.entry.id, reason })}
        />
      ) : null}
    </>
  )
}
