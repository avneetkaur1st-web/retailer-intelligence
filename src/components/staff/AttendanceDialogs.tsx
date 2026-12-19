import { useState } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { clockIn, clockOut, correctShift, recordShift, setDayMark } from '../../services/staffAttendanceService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { EmployeeRecord } from '../../types/staff.ts'
import { DAY_MARKS, type AttendanceEntry, type DayMark, type DayMarkRecord } from '../../types/staffAttendance.ts'
import {
  checkOptional,
  checkReason,
  checkShift,
  describeShift,
  indiaDateTime,
  MARK_LABELS,
  MAX_LABEL_LENGTH,
  toDateTimeInput,
} from '../../utils/staffOperations.ts'
import { formatCalendarDate, MAX_REASON_LENGTH } from '../../utils/staffValidation.ts'
import { Modal } from '../ui/Modal.tsx'
import type { ActionDialogProps } from './StaffActionDialogs.tsx'
import { StaffForm, TextField } from './StaffFormFields.tsx'
import { SelectField } from './StaffPageParts.tsx'

interface AttendanceDialogProps extends ActionDialogProps {
  client: StaffClient | null
  employee: EmployeeRecord
}

const NOW_HELP = 'Leave empty for right now.'

export function ClockInDialog({ client, employee, onClose, onSaved, onStale }: AttendanceDialogProps) {
  const [form, setForm] = useState({ start: '', label: '' })
  const [errors, setErrors] = useState<{ start?: string; label?: string }>({})
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`${employee.fullName} is clocked in.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={employee.employeeCode} title={`Clock In • ${employee.fullName}`} closeLabel="Close clock in dialog">
      <StaffForm
        submitLabel="Clock In" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const startedAt = form.start === '' ? null : indiaDateTime(form.start)
          const label = checkOptional(form.label, MAX_LABEL_LENGTH)
          const start =
            form.start !== '' && (startedAt === null || Date.parse(startedAt) > Date.now())
              ? 'Enter a time that is not in the future.'
              : undefined
          setErrors({ start, label: label.ok ? undefined : label.error })
          if (start || !label.ok) return
          void submit((idempotencyKey) => clockIn(client, { employeeId: employee.id, idempotencyKey, startedAt, shiftLabel: label.value }))
        }}
      >
        <TextField
          label="Started at" type="datetime-local" value={form.start} help={NOW_HELP} error={errors.start} disabled={isSubmitting}
          onChange={(start) => setForm((previous) => ({ ...previous, start }))}
        />
        <TextField
          label="Shift name (optional)" value={form.label} placeholder="e.g., Morning" maxLength={MAX_LABEL_LENGTH} error={errors.label}
          disabled={isSubmitting} onChange={(label) => setForm((previous) => ({ ...previous, label }))}
        />
      </StaffForm>
    </Modal>
  )
}

export function ClockOutDialog({ client, employee, entry, onClose, onSaved, onStale }: AttendanceDialogProps & { entry: AttendanceEntry }) {
  const [end, setEnd] = useState('')
  const [endError, setEndError] = useState<string>()
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`${employee.fullName} is clocked out.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={employee.employeeCode} title={`Clock Out • ${employee.fullName}`} closeLabel="Close clock out dialog">
      <StaffForm
        submitLabel="Clock Out" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const now = new Date().toISOString()
          // An empty time means now, which must also give a shift of 24 hours at most.
          const tooLong = end === '' && Date.parse(now) - Date.parse(entry.startedAt) > 86_400_000
          const checked = checkShift({ start: toDateTimeInput(entry.startedAt), end: end === '' ? toDateTimeInput(now) : end }, true, now)
          const problem = tooLong
            ? 'This shift started more than 24 hours ago. Enter when it really ended.'
            : end === '' ? undefined : checked.end
          setEndError(problem)
          if (problem) return
          void submit(() => clockOut(client, { entryId: entry.id, endedAt: end === '' ? null : indiaDateTime(end) }))
        }}
      >
        <p className="font-body text-body-md text-on-surface">
          {`Shift of ${formatCalendarDate(entry.workDate)}: ${describeShift(entry)}.`}
        </p>
        <TextField label="Ended at" type="datetime-local" value={end} onChange={setEnd} help={NOW_HELP} error={endError} disabled={isSubmitting} />
      </StaffForm>
    </Modal>
  )
}

/** Adds a finished shift, or corrects an existing one (`entry`). */
export function ShiftDialog({
  client, employee, day, entry, onClose, onSaved, onStale,
}: AttendanceDialogProps & { day: string; entry: AttendanceEntry | null }) {
  const needsEnd = entry === null || entry.endedAt !== null
  const [form, setForm] = useState(() => ({
    start: entry ? toDateTimeInput(entry.startedAt) : `${day}T09:00`,
    end: entry ? (entry.endedAt ? toDateTimeInput(entry.endedAt) : '') : '',
    label: entry?.shiftLabel ?? '',
    note: entry?.note ?? '',
    reason: '',
  }))
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form, string>>>({})
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(entry ? `${employee.fullName}’s shift was corrected.` : `A shift was added for ${employee.fullName}.`), onStale,
  )
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }
  const title = entry ? 'Correct Shift' : 'Add Shift'
  return (
    <Modal
      isOpen onClose={close} eyebrow={employee.employeeCode} title={`${title} • ${employee.fullName}`}
      subtitle={entry ? 'The old entry stays in the history.' : undefined} closeLabel="Close shift dialog"
    >
      <StaffForm
        submitLabel={entry ? 'Save Correction' : 'Add Shift'} error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const times = checkShift(form, needsEnd, new Date().toISOString())
          const label = checkOptional(form.label, MAX_LABEL_LENGTH)
          const note = checkOptional(form.note, MAX_REASON_LENGTH)
          const reason = entry ? checkReason(form.reason) : ({ ok: true, value: '' } as const)
          setErrors({
            start: times.start, end: times.end, label: label.ok ? undefined : label.error,
            note: note.ok ? undefined : note.error, reason: reason.ok ? undefined : reason.error,
          })
          if (times.value === null || !label.ok || !note.ok || !reason.ok) return
          const shift = { ...times.value, shiftLabel: label.value, note: note.value }
          void submit((idempotencyKey) =>
            entry
              ? correctShift(client, { entryId: entry.id, idempotencyKey, shift, reason: reason.value })
              : recordShift(client, { employeeId: employee.id, idempotencyKey, shift }),
          )
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <TextField label="Started at" type="datetime-local" value={form.start} onChange={set('start')} error={errors.start} disabled={isSubmitting} />
          <TextField
            label="Ended at" type="datetime-local" value={form.end} onChange={set('end')} error={errors.end} disabled={isSubmitting}
            help={needsEnd ? undefined : 'Leave empty if still working.'}
          />
          <TextField label="Shift name (optional)" value={form.label} onChange={set('label')} maxLength={MAX_LABEL_LENGTH} error={errors.label} disabled={isSubmitting} />
          <TextField label="Note (optional)" value={form.note} onChange={set('note')} maxLength={MAX_REASON_LENGTH} error={errors.note} disabled={isSubmitting} />
        </div>
        {entry ? (
          <TextField label="Reason for the correction" value={form.reason} onChange={set('reason')} maxLength={MAX_REASON_LENGTH} error={errors.reason} disabled={isSubmitting} />
        ) : null}
      </StaffForm>
    </Modal>
  )
}

export function DayMarkDialog({
  client, employee, day, current, onClose, onSaved, onStale,
}: AttendanceDialogProps & { day: string; current: DayMarkRecord | null }) {
  const [opened] = useState(current)
  const [mark, setMark] = useState<DayMark | 'cleared' | ''>(opened?.mark ?? '')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ mark?: string; reason?: string }>({})
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`${employee.fullName}’s attendance mark was saved.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal
      isOpen onClose={close} eyebrow={employee.employeeCode} title={`Mark Day • ${employee.fullName}`}
      subtitle={formatCalendarDate(day)} closeLabel="Close day mark dialog"
    >
      <StaffForm
        submitLabel="Save Mark" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          // The database asks for a reason whenever an existing mark changes.
          const checked = opened ? checkReason(reason) : checkOptional(reason, MAX_REASON_LENGTH)
          const markError = mark === '' ? 'Choose a mark.' : mark === opened?.mark ? 'This is already the mark.' : undefined
          setErrors({ mark: markError, reason: checked.ok ? undefined : checked.error })
          if (mark === '' || markError || !checked.ok) return
          void submit((idempotencyKey) => setDayMark(client, { employeeId: employee.id, idempotencyKey, workDate: day, mark, reason: checked.value }))
        }}
      >
        <SelectField
          label="Mark" value={mark} onChange={setMark} error={errors.mark} disabled={isSubmitting}
          options={[
            ...(opened ? [] : [{ value: '' as const, label: 'Choose...' }]),
            ...DAY_MARKS.map((value) => ({ value, label: MARK_LABELS[value] })),
            ...(opened ? [{ value: 'cleared' as const, label: 'Remove the mark' }] : []),
          ]}
        />
        <p className="font-body text-body-sm text-on-surface-variant">
          Only “Unpaid absence” can lower pay, and only for employees whose salary has deductions turned on. A half day is a record only.
        </p>
        <TextField
          label={opened ? 'Reason for the change' : 'Reason (optional)'} value={reason} onChange={setReason}
          maxLength={MAX_REASON_LENGTH} error={errors.reason} disabled={isSubmitting}
        />
      </StaffForm>
    </Modal>
  )
}
