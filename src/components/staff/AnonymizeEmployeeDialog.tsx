import { useState } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { anonymizeFormerEmployee, type StaffClient } from '../../services/staffService.ts'
import type { EmployeeRecord } from '../../types/staff.ts'
import { Modal } from '../ui/Modal.tsx'
import type { ActionDialogProps } from './StaffActionDialogs.tsx'
import { StaffForm, TextField } from './StaffFormFields.tsx'

/** This cannot be undone, so the employee code has to be typed first. */
export function AnonymizeEmployeeDialog({
  client, employee, onClose, onSaved, onStale,
}: ActionDialogProps & { client: StaffClient | null; employee: EmployeeRecord }) {
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string>()
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`Personal details of ${employee.employeeCode} were removed.`), onStale,
  )
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={employee.employeeCode} title={`Anonymize ${employee.fullName}`} closeLabel="Close anonymize dialog">
      <StaffForm
        submitLabel="Anonymize permanently" submitVariant="danger-outline" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const matches = code.trim().toUpperCase() === employee.employeeCode.toUpperCase()
          setCodeError(matches ? undefined : `Type ${employee.employeeCode} to confirm.`)
          if (matches) void submit(() => anonymizeFormerEmployee(client, employee.id))
        }}
      >
        <p className="font-body text-body-md text-on-surface">
          The name, phone number and reason for leaving are removed for good. <strong>This cannot be undone.</strong> Attendance, payroll and payment records stay, under the employee code.
        </p>
        <ul className="list-disc pl-gutter-lg font-body text-body-sm text-on-surface-variant">
          <li>Payroll must be finalized up to the last working day, and everything owed must be settled.</li>
          <li>Names typed into notes, reasons or descriptions are not removed.</li>
        </ul>
        <TextField label={`Type ${employee.employeeCode} to confirm`} value={code} onChange={setCode} error={codeError} disabled={isSubmitting} autoComplete="off" />
      </StaffForm>
    </Modal>
  )
}
