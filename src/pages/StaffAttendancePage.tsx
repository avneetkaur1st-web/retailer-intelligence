import { isDemoTab } from '../demo/demoMode.ts'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { ClockInDialog, ClockOutDialog, DayMarkDialog, ShiftDialog } from '../components/staff/AttendanceDialogs.tsx'
import { ReasonDialog } from '../components/staff/StaffActionDialogs.tsx'
import { PANEL_LINK_CLASSES } from '../components/shared/Panel.tsx'
import { Avatar, EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { TextField } from '../components/staff/StaffFormFields.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useNow } from '../hooks/useNow.ts'
import { useEmployees } from '../hooks/useStaff.ts'
import { useAttendanceDay } from '../hooks/useStaffOperations.ts'
import { supabase } from '../lib/supabase.ts'
import { voidShift } from '../services/staffAttendanceService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { EmployeeRecord } from '../types/staff.ts'
import type { AttendanceDay, AttendanceEntry, DayMark, DayMarkRecord } from '../types/staffAttendance.ts'
import {
  axisPercent,
  countNotMarked,
  dayAxis,
  formatMinutes,
  hourLabel,
  shiftMinutes,
  workedMinutes,
  type DayAxis,
} from '../utils/staffDisplay.ts'
import { describeShift, employedBetween, formatClock, MARK_LABELS } from '../utils/staffOperations.ts'
import { addDays, formatCalendarDate, isCalendarDate, todayInIndia } from '../utils/staffValidation.ts'

type OpenDialog =
  | { readonly kind: 'in' | 'add'; readonly employee: EmployeeRecord }
  | { readonly kind: 'out' | 'correct' | 'void'; readonly employee: EmployeeRecord; readonly entry: AttendanceEntry }
  | { readonly kind: 'mark'; readonly employee: EmployeeRecord; readonly current: DayMarkRecord | null }

const ROW_LINK = `${PANEL_LINK_CLASSES} min-h-9 cursor-pointer`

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

  const now = useNow()
  const isToday = day === today
  const employees = staff.employees.filter((e) => employedBetween(e, day, day))
  const isFrozen = data?.frozenThrough != null && day <= data.frozenThrough
  const earlierOpen = data?.openEntries.filter((e) => e.workDate !== day) ?? []
  const conflictDays = [...new Set(data?.conflicts.map((c) => c.workDate) ?? [])]
  const employeeOf = (id: string) => staff.employees.find((e) => e.id === id) ?? null

  return (
    <>
      <StaffPageFrame
        title={`${storeName} attendance`}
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
            <Button variant="secondary" className="max-[360px]:px-3!" aria-label="Previous day" onClick={() => goTo(addDays(day, -1))}>
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </Button>
            <TextField label="Day" type="date" value={day} max={today} onChange={goTo} />
            <Button variant="secondary" className="max-[360px]:px-3!" aria-label="Next day" disabled={day >= today} onClick={() => goTo(addDays(day, 1))}>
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
                              <Button writeAction variant="secondary" size="sm" onClick={() => open({ kind: 'out', employee, entry })}>Clock out</Button>
                              <Button variant="secondary" size="sm" onClick={() => goTo(entry.workDate)}>Open day</Button>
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
              <EmptyPanel title="No one was employed on this day">
                <p>Add employees on the People page, or choose another day.</p>
              </EmptyPanel>
            ) : (
              <DayView
                day={day} now={now} isToday={isToday} isFrozen={isFrozen} data={data} employees={employees}
                indexOf={(employee) => staff.employees.findIndex((e) => e.id === employee.id)} onOpen={open}
              />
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
          title="Remove shift"
          description={`Remove ${dialog.employee.fullName}’s shift ${describeShift(dialog.entry)}? It stays in the history and no longer counts.`}
          submitLabel="Remove shift"
          savedMessage="The shift was removed."
          send={(reason) => voidShift(client, { entryId: dialog.entry.id, reason })}
        />
      ) : null}
    </>
  )
}

interface DayViewProps {
  day: string
  now: number
  isToday: boolean
  isFrozen: boolean
  data: AttendanceDay
  employees: readonly EmployeeRecord[]
  indexOf: (employee: EmployeeRecord) => number
  onOpen: (dialog: OpenDialog) => void
}

const ROW_COLUMNS = 'lg:grid lg:grid-cols-[11rem_minmax(0,1fr)_7rem] lg:gap-x-gutter-md'

function DayView({ day, now, isToday, isFrozen, data, employees, indexOf, onOpen }: DayViewProps) {
  const counted = data.entries.filter((e) => !e.isVoided)
  const spans = counted.map((e) => shiftMinutes(e, day, now))
  const nowMinutes = isToday ? shiftMinutes({ startedAt: `${day}T00:00:00+05:30`, endedAt: null }, day, now).end : null
  const axis = dayAxis(nowMinutes === null ? spans : [...spans, { start: nowMinutes, end: nowMinutes }])
  const atWork = employees.filter((e) => data.openEntries.some((x) => x.employeeId === e.id)).length
  const cameIn = employees.filter((e) => counted.some((x) => x.employeeId === e.id)).length

  return (
    <>
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm sm:gap-gutter-md">
        {(
          [
            isToday ? ['At work now', String(atWork), 'bg-pink'] : ['Came to work', String(cameIn), 'bg-pink'],
            [isToday ? 'Hours worked today' : 'Hours worked', formatMinutes(workedMinutes(counted, day, now, isToday)), 'bg-golden'],
            ['Not marked', String(countNotMarked(employees, data.entries, data.marks)), 'bg-surface-container-highest'],
          ] as const
        ).map(([label, value, colour]) => (
          <div key={label} className={`min-w-0 rounded-xl ${colour} text-chocolate px-gutter-md py-gutter-sm sm:p-gutter-md flex sm:flex-col xl:flex-row items-center sm:items-start xl:items-center justify-between gap-x-gutter-sm`}>
            <dt className="font-label text-label-lg">{label}</dt>
            <dd className="font-headline text-headline-lg-mobile tabular-nums whitespace-nowrap">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Shifts of the day" className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg">
        <div aria-hidden="true" className={`hidden ${ROW_COLUMNS} pb-gutter-sm font-body text-body-sm text-on-surface-variant`}>
          <span />
          <span className="relative block h-5">
            {axis.ticks.map((hour) => (
              <span key={hour} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${axisPercent(hour * 60, axis)}%` }}>
                {hourLabel(hour)}
              </span>
            ))}
            {nowMinutes === null ? null : (
              <span
                className="absolute top-5 -translate-x-1/2 rounded bg-chocolate px-gutter-sm font-label text-label-sm text-cream whitespace-nowrap z-10"
                style={{ left: `${axisPercent(nowMinutes, axis)}%` }}
              >
                {formatClock(new Date(now).toISOString())}
              </span>
            )}
          </span>
          <span />
        </div>
        <ul className="divide-y divide-outline-variant lg:border-t lg:border-outline-variant">
          {employees.map((employee) => (
            <PersonDay
              key={employee.id} employee={employee} index={indexOf(employee)} day={day} now={now} isToday={isToday} isFrozen={isFrozen}
              entries={data.entries.filter((e) => e.employeeId === employee.id)}
              isRunning={data.openEntries.some((e) => e.employeeId === employee.id)}
              mark={data.marks.get(employee.id) ?? null} axis={axis} nowMinutes={nowMinutes} onOpen={onOpen}
            />
          ))}
        </ul>
      </section>
    </>
  )
}

interface PersonDayProps extends Pick<DayViewProps, 'day' | 'now' | 'isToday' | 'isFrozen' | 'onOpen'> {
  employee: EmployeeRecord
  index: number
  entries: readonly AttendanceEntry[]
  isRunning: boolean
  mark: DayMarkRecord | null
  axis: DayAxis
  nowMinutes: number | null
}

function PersonDay({ employee, index, day, now, isToday, isFrozen, entries, isRunning, mark, axis, nowMinutes, onOpen }: PersonDayProps) {
  const counted = entries.filter((e) => !e.isVoided)
  const canAdd = !isFrozen && employee.status === 'active'
  const shownMark = mark && mark.mark !== 'cleared' ? mark.mark : null
  return (
    <li className="py-gutter-md last:pb-0 flex flex-col gap-gutter-sm">
      <div className={`flex flex-col gap-gutter-sm ${ROW_COLUMNS} lg:items-center`}>
        <div className="flex items-center gap-gutter-sm min-w-0">
          <Avatar name={employee.fullName} index={index} />
          <div className="min-w-0 flex-1">
            <p className="font-title text-title-sm text-on-surface break-words">{employee.fullName}</p>
            <p className="font-body text-body-sm text-on-surface-variant break-words">{employee.designation}</p>
          </div>
          <DayTotal className="lg:hidden" entries={counted} mark={shownMark} day={day} now={now} isToday={isToday} />
        </div>
        <div aria-hidden="true" className="relative h-9 rounded bg-surface">
          {counted.map((entry) => {
            const { start, end } = shiftMinutes(entry, day, now)
            const left = axisPercent(start, axis)
            return (
              <span
                key={entry.id}
                className={`absolute inset-y-0 min-w-1 rounded ${entry.endedAt === null ? 'bg-orange' : 'bg-outline/45'}`}
                style={{ left: `${left}%`, width: `${axisPercent(end, axis) - left}%` }}
              />
            )
          })}
          {nowMinutes === null ? null : (
            <span className="absolute -inset-y-1 w-0.5 -ml-px bg-chocolate" style={{ left: `${axisPercent(nowMinutes, axis)}%` }} />
          )}
        </div>
        <DayTotal className="hidden lg:block" entries={counted} mark={shownMark} day={day} now={now} isToday={isToday} />
      </div>

      <div className="flex flex-col gap-gutter-xs lg:pl-[12rem]">
        {entries.length === 0 ? (
          <p className="font-body text-body-sm text-on-surface-variant">No shift recorded.</p>
        ) : (
          <ul className="flex flex-col gap-gutter-sm">
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-gutter-md gap-y-gutter-xs">
                <div className="min-w-0">
                  <p className={`font-body text-body-sm tabular-nums ${entry.isVoided ? 'line-through text-on-surface-variant' : 'text-on-surface'}`}>
                    {describeShift(entry)}
                  </p>
                  <p className="font-body text-body-sm text-on-surface-variant break-words">
                    {[entry.shiftLabel, entry.isCorrection ? 'Corrected entry' : null, entry.note, entry.isVoided ? `Removed: ${entry.voidReason}` : null]
                      .filter(Boolean).join(', ')}
                  </p>
                </div>
                {entry.isVoided || isFrozen ? null : (
                  <div className="flex flex-wrap items-center gap-gutter-md">
                    {entry.endedAt === null ? (
                      <Button writeAction size="sm" aria-label={`Clock out ${employee.fullName}`} onClick={() => onOpen({ kind: 'out', employee, entry })}>Clock out</Button>
                    ) : null}
                    <button disabled={isDemoTab()} type="button" className={ROW_LINK} aria-label={`Correct shift of ${employee.fullName}`} onClick={() => onOpen({ kind: 'correct', employee, entry })}>Correct</button>
                    <button disabled={isDemoTab()} type="button" className={ROW_LINK} aria-label={`Remove shift of ${employee.fullName}`} onClick={() => onOpen({ kind: 'void', employee, entry })}>Remove</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {isFrozen || employee.isAnonymized ? null : (
          <div className="flex flex-wrap items-center gap-gutter-md">
            {canAdd && isToday && !isRunning ? (
              <Button writeAction size="sm" aria-label={`Clock in ${employee.fullName}`} onClick={() => onOpen({ kind: 'in', employee })}>Clock in</Button>
            ) : null}
            {canAdd ? (
              <button disabled={isDemoTab()} type="button" className={ROW_LINK} aria-label={`Add shift for ${employee.fullName}`} onClick={() => onOpen({ kind: 'add', employee })}>Add shift</button>
            ) : null}
            <button disabled={isDemoTab()} type="button" className={ROW_LINK} aria-label={`${mark ? 'Change mark' : 'Mark day'} for ${employee.fullName}`} onClick={() => onOpen({ kind: 'mark', employee, current: mark })}>
              {mark ? 'Change mark' : 'Mark day'}
            </button>
          </div>
        )}
      </div>
    </li>
  )
}

/** Hours worked, the day mark, or both. */
function DayTotal({ entries, mark, day, now, isToday, className }: {
  entries: readonly AttendanceEntry[]
  mark: DayMark | null
  day: string
  now: number
  isToday: boolean
  className: string
}) {
  const isUnknown = !isToday && entries.some((e) => e.endedAt === null)
  const hasHours = entries.some((e) => e.endedAt !== null || isToday)
  return (
    <div className={`text-right ${className}`}>
      {hasHours ? <p className="font-title text-title-md tabular-nums text-on-surface">{formatMinutes(workedMinutes(entries, day, now, isToday))}</p> : null}
      {mark ? (
        <p className={hasHours ? 'font-body text-body-sm text-on-surface' : 'font-title text-title-sm text-on-surface'}>{MARK_LABELS[mark]}</p>
      ) : entries.length === 0 ? (
        <p className="font-body text-body-sm text-on-surface-variant">Not marked</p>
      ) : null}
      {isUnknown ? <p className="font-body text-body-sm text-warning">Not clocked out</p> : null}
    </div>
  )
}
