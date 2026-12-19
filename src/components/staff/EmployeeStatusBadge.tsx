import type { EmployeeRecord } from '../../types/staff.ts'
import { formatCalendarDate, todayInIndia } from '../../utils/staffValidation.ts'
import { Badge } from '../ui/Badge.tsx'

export function EmployeeStatusBadge({ employee }: { employee: EmployeeRecord }) {
  if (employee.status === 'inactive') return <Badge variant="neutral">Inactive</Badge>
  if (employee.joinedOn > todayInIndia()) {
    return <Badge variant="accent">Joins {formatCalendarDate(employee.joinedOn)}</Badge>
  }
  return <Badge variant="success">Active</Badge>
}
