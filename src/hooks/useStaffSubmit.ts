import { useCallback, useRef, useState } from 'react'
import type { StaffError, StaffErrorKind, StaffResult } from '../types/staff.ts'

/** After these, the data behind the form is loaded again. */
const OUT_OF_DATE: ReadonlySet<StaffErrorKind> = new Set<StaffErrorKind>([
  'unconfirmed',
  'already_submitted',
  'state_conflict',
  'period_finalized',
  'stale_draft',
  'exceeds_outstanding',
  'unreversed_payments',
  'overlap',
  'absence_conflict',
])

/**
 * One staff form's submission. The idempotency key lives as long as the form,
 * so retrying after a lost response cannot create a second record. Double
 * clicks are ignored while a request is running.
 */
export function useStaffSubmit(onSaved: () => void, onOutcomeUnknown: () => void) {
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<StaffError | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const runningRef = useRef(false)

  const submit = useCallback(
    async (send: (key: string) => Promise<StaffResult<unknown>>) => {
      if (runningRef.current) return
      runningRef.current = true
      setIsSubmitting(true)
      setError(null)
      const result = await send(idempotencyKey)
      runningRef.current = false
      setIsSubmitting(false)
      if (result.ok) {
        onSaved()
        return
      }
      setError(result.error)
      // The list behind the form may be out of date in these cases.
      if (OUT_OF_DATE.has(result.error.kind)) {
        onOutcomeUnknown()
      }
    },
    [idempotencyKey, onOutcomeUnknown, onSaved],
  )

  return { submit, error, isSubmitting }
}
