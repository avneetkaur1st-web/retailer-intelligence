import { useCallback, useState } from 'react'

/**
 * Which fields the person has left or changed. A field's message is shown only
 * after that, so a new form does not open covered in errors.
 */
export function useTouched() {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const touch = useCallback((field: string) => {
    setTouched((previous) => (previous.has(field) ? previous : new Set(previous).add(field)))
  }, [])
  const shown = <K extends string>(errors: Partial<Record<K, string>>, field: K): string | undefined =>
    touched.has(field) ? errors[field] : undefined
  return { touch, shown }
}
