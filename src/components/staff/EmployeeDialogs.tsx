import { useState } from 'react'
import {
  createEmployee,
  deactivateEmployee,
  setEmployeeCompensation,
  updateEmployeeDetails,
  withdrawEmployeeCompensation,
  type StaffClient,
} from '../../services/staffService.ts'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { useTouched } from '../../hooks/useTouched.ts'
import type {
  CompensationRecord,
  EmployeeRecord,
  EmployeeWithSalary,
} from '../../types/staff.ts'
import { formatPaiseInr, paiseToDecimalString } from '../../utils/money.ts'
import {
  MAX_DESIGNATION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_REASON_LENGTH,
  formatCalendarDate,
  todayInIndia,
  validateDeactivation,
  validateEmployeeDetails,
  validateNewEmployee,
  validateSalaryChange,
  type FieldErrors,
} from '../../utils/staffValidation.ts'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { DeductionsField, StaffForm, TextField } from './StaffFormFields.tsx'

interface DialogProps {
  client: StaffClient | null
  onClose: () => void
  /** The change is saved; the caller closes the dialog and reloads. */
  onSaved: (message: string) => void
  /** The saved data may have changed; the caller reloads the list. */
  onStale: () => void
}

export function AddEmployeeDialog({
  client,
  businessId,
  onClose,
  onSaved,
  onStale,
}: DialogProps & { businessId: string }) {
  const [form, setForm] = useState(() => ({
    fullName: '',
    phone: '',
    designation: '',
    joinedOn: todayInIndia(),
    monthlySalary: '',
    attendanceDeductionsEnabled: false,
  }))
  const { touch, shown } = useTouched()
  const live = validateNewEmployee(form)
  const errors: FieldErrors<keyof typeof form> = live.ok ? {} : live.errors
  const labels: Partial<Record<keyof typeof form, string>> = { fullName: 'Full name', designation: 'Job title', phone: 'Phone', joinedOn: 'Joining date', monthlySalary: 'Monthly salary' }
  const invalidFields = Object.keys(errors).map((key) => labels[key as keyof typeof form] ?? key)
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`${form.fullName.trim()} was added.`),
    onStale,
  )
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }

  return (
    <Modal
      isOpen
      onClose={close}
      title="Add employee"
      subtitle="An employee code is assigned automatically."
      size="xl"
      closeLabel="Close add employee dialog"
    >
      <StaffForm
        submitLabel="Add employee"
        error={error}
        invalidFields={invalidFields}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          const checked = validateNewEmployee(form)
          if (!checked.ok) return
          void submit((idempotencyKey) =>
            createEmployee(client, { businessId, idempotencyKey, employee: checked.value }),
          )
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <TextField
            label="Full name"
            value={form.fullName}
            onChange={set('fullName')}
            error={shown(errors, 'fullName')}
            onBlur={() => touch('fullName')}
            maxLength={MAX_NAME_LENGTH}
            disabled={isSubmitting}
            autoComplete="off"
          />
          <TextField
            label="Job title"
            value={form.designation}
            onChange={set('designation')}
            error={shown(errors, 'designation')}
            onBlur={() => touch('designation')}
            maxLength={MAX_DESIGNATION_LENGTH}
            placeholder="e.g., Cashier"
            disabled={isSubmitting}
          />
          <TextField
            label="Phone (optional)"
            type="tel"
            value={form.phone}
            onChange={set('phone')}
            error={shown(errors, 'phone')}
            onBlur={() => touch('phone')}
            disabled={isSubmitting}
            autoComplete="off"
          />
          <TextField
            label="Joining date"
            type="date"
            value={form.joinedOn}
            onChange={set('joinedOn')}
            error={shown(errors, 'joinedOn')}
            onBlur={() => touch('joinedOn')}
            help="Cannot be changed after saving."
            disabled={isSubmitting}
          />
          <TextField
            label="Monthly salary (₹)"
            inputMode="decimal"
            value={form.monthlySalary}
            onChange={set('monthlySalary')}
            error={shown(errors, 'monthlySalary')}
            onBlur={() => touch('monthlySalary')}
            help="Applies from the joining date."
            placeholder="e.g., 15000"
            disabled={isSubmitting}
          />
        </div>
        <DeductionsField
          checked={form.attendanceDeductionsEnabled}
          disabled={isSubmitting}
          onChange={(attendanceDeductionsEnabled) =>
            setForm((previous) => ({ ...previous, attendanceDeductionsEnabled }))
          }
        />
      </StaffForm>
    </Modal>
  )
}

export function EditEmployeeDialog({
  client,
  employee: latest,
  onClose,
  onSaved,
  onStale,
}: DialogProps & { employee: EmployeeRecord }) {
  // Fixed at opening: if the list reloads behind this form, the old version is
  // still sent, so another person's change is reported instead of overwritten.
  const [employee] = useState(latest)
  const [form, setForm] = useState(() => ({
    fullName: employee.fullName,
    phone: employee.phone ?? '',
    designation: employee.designation,
  }))
  const { touch, shown } = useTouched()
  const live = validateEmployeeDetails(form)
  const errors: FieldErrors<keyof typeof form> = live.ok ? {} : live.errors
  const labels: Partial<Record<keyof typeof form, string>> = { fullName: 'Full name', designation: 'Job title', phone: 'Phone' }
  const invalidFields = Object.keys(errors).map((key) => labels[key as keyof typeof form] ?? key)
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`${form.fullName.trim()}’s details were saved.`),
    onStale,
  )
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }

  return (
    <Modal
      isOpen
      onClose={close}
      eyebrow={employee.employeeCode}
      title="Edit employee details"
      subtitle="Salary is changed separately, so its history is kept."
      closeLabel="Close edit employee dialog"
    >
      <StaffForm
        submitLabel="Save details"
        error={error}
        invalidFields={invalidFields}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          const checked = validateEmployeeDetails(form)
          if (!checked.ok) return
          void submit(() =>
            updateEmployeeDetails(client, {
              employeeId: employee.id,
              expectedUpdatedAt: employee.updatedAt,
              details: checked.value,
            }),
          )
        }}
      >
        <TextField
          label="Full name"
          value={form.fullName}
          onChange={set('fullName')}
          error={shown(errors, 'fullName')}
            onBlur={() => touch('fullName')}
          maxLength={MAX_NAME_LENGTH}
          disabled={isSubmitting}
          autoComplete="off"
        />
        <TextField
          label="Job title"
          value={form.designation}
          onChange={set('designation')}
          error={shown(errors, 'designation')}
            onBlur={() => touch('designation')}
          maxLength={MAX_DESIGNATION_LENGTH}
          disabled={isSubmitting}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          value={form.phone}
          onChange={set('phone')}
          error={shown(errors, 'phone')}
            onBlur={() => touch('phone')}
          disabled={isSubmitting}
          autoComplete="off"
        />
      </StaffForm>
    </Modal>
  )
}

export function DeactivateEmployeeDialog({
  client,
  employee,
  onClose,
  onSaved,
  onStale,
}: DialogProps & { employee: EmployeeRecord }) {
  const [form, setForm] = useState(() => ({ deactivatedOn: todayInIndia(), reason: '' }))
  const [errors, setErrors] = useState<FieldErrors<keyof typeof form>>({})
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`${employee.fullName} is now inactive. Their history is kept.`),
    onStale,
  )
  const close = () => {
    if (!isSubmitting) onClose()
  }

  return (
    <Modal
      isOpen
      onClose={close}
      eyebrow={employee.employeeCode}
      title={`Deactivate ${employee.fullName}`}
      closeLabel="Close deactivate employee dialog"
    >
      <StaffForm
        submitLabel="Deactivate employee"
        submitVariant="danger-outline"
        error={error}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          const checked = validateDeactivation(form, employee, todayInIndia())
          setErrors(checked.ok ? {} : checked.errors)
          if (!checked.ok) return
          void submit(() =>
            deactivateEmployee(client, { employeeId: employee.id, ...checked.value }),
          )
        }}
      >
        <StatusBanner
          tone="warning"
          description="This cannot be undone here, and salary can no longer be changed. The employee’s record and salary history are kept."
        />
        <TextField
          label="Last working day"
          type="date"
          value={form.deactivatedOn}
          min={employee.joinedOn}
          max={todayInIndia()}
          onChange={(deactivatedOn) => setForm((previous) => ({ ...previous, deactivatedOn }))}
          error={errors.deactivatedOn}
          disabled={isSubmitting}
        />
        <TextField
          label="Reason (optional)"
          value={form.reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={(reason) => setForm((previous) => ({ ...previous, reason }))}
          error={errors.reason}
          disabled={isSubmitting}
        />
      </StaffForm>
    </Modal>
  )
}

export function ChangeSalaryDialog({
  client,
  employee,
  latestRecord,
  onClose,
  onSaved,
  onStale,
}: DialogProps & {
  employee: EmployeeWithSalary
  /** Source of the starting deductions setting; null when there is none. */
  latestRecord: CompensationRecord | null
}) {
  const [form, setForm] = useState(() => {
    const today = todayInIndia()
    return {
      effectiveFrom: employee.joinedOn > today ? employee.joinedOn : today,
      monthlySalary: employee.currentSalary
        ? paiseToDecimalString(employee.currentSalary.monthlySalaryPaise)
        : '',
      attendanceDeductionsEnabled: latestRecord?.attendanceDeductionsEnabled ?? false,
      reason: '',
    }
  })
  const { touch, shown } = useTouched()
  const live = validateSalaryChange(form, employee)
  const errors: FieldErrors<keyof typeof form> = live.ok ? {} : live.errors
  const labels: Partial<Record<keyof typeof form, string>> = { effectiveFrom: 'Applies from', monthlySalary: 'Monthly salary', reason: 'Reason' }
  const invalidFields = Object.keys(errors).map((key) => labels[key as keyof typeof form] ?? key)
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`${employee.fullName}’s salary change was saved.`),
    onStale,
  )
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }

  return (
    <Modal
      isOpen
      onClose={close}
      eyebrow={employee.employeeCode}
      title={`Change salary, ${employee.fullName}`}
      subtitle="Earlier salaries stay in the history."
      closeLabel="Close change salary dialog"
    >
      <StaffForm
        submitLabel="Save salary"
        error={error}
        invalidFields={invalidFields}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          const checked = validateSalaryChange(form, employee)
          if (!checked.ok) return
          void submit((idempotencyKey) =>
            setEmployeeCompensation(client, {
              employeeId: employee.id,
              idempotencyKey,
              change: checked.value,
            }),
          )
        }}
      >
        <TextField
          label="Applies from"
          type="date"
          value={form.effectiveFrom}
          min={employee.joinedOn}
          onChange={set('effectiveFrom')}
          error={shown(errors, 'effectiveFrom')}
            onBlur={() => touch('effectiveFrom')}
          help="A second change for the same date replaces the first."
          disabled={isSubmitting}
        />
        <TextField
          label="Monthly salary (₹)"
          inputMode="decimal"
          value={form.monthlySalary}
          onChange={set('monthlySalary')}
          error={shown(errors, 'monthlySalary')}
            onBlur={() => touch('monthlySalary')}
          disabled={isSubmitting}
        />
        <TextField
          label="Reason (optional)"
          value={form.reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={set('reason')}
          error={shown(errors, 'reason')}
            onBlur={() => touch('reason')}
          placeholder="e.g., Annual increment"
          disabled={isSubmitting}
        />
        <DeductionsField
          checked={form.attendanceDeductionsEnabled}
          disabled={isSubmitting}
          onChange={(attendanceDeductionsEnabled) =>
            setForm((previous) => ({ ...previous, attendanceDeductionsEnabled }))
          }
        />
      </StaffForm>
    </Modal>
  )
}

export function WithdrawSalaryDialog({
  client,
  employee,
  record,
  onClose,
  onSaved,
  onStale,
}: DialogProps & { employee: EmployeeRecord; record: CompensationRecord }) {
  const [reason, setReason] = useState('')
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved('The salary change was withdrawn.'),
    onStale,
  )
  const close = () => {
    if (!isSubmitting) onClose()
  }
  const amount =
    record.monthlySalaryPaise === null ? '' : formatPaiseInr(record.monthlySalaryPaise)

  return (
    <Modal
      isOpen
      onClose={close}
      eyebrow={employee.employeeCode}
      title="Withdraw salary change"
      closeLabel="Close withdraw salary dialog"
    >
      <StaffForm
        submitLabel="Withdraw change"
        submitVariant="danger-outline"
        error={error}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          void submit((idempotencyKey) =>
            withdrawEmployeeCompensation(client, {
              employeeId: employee.id,
              idempotencyKey,
              effectiveFrom: record.effectiveFrom,
              reason: reason.trim() || null,
            }),
          )
        }}
      >
        <p className="font-body text-body-md text-on-surface">
          {`Withdraw the ${amount} monthly salary that applies to ${employee.fullName} from ${formatCalendarDate(record.effectiveFrom)}? The previous salary continues from that date. This entry stays in the history.`}
        </p>
        <TextField
          label="Reason (optional)"
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={setReason}
          disabled={isSubmitting}
        />
      </StaffForm>
    </Modal>
  )
}
