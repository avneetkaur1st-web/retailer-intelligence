// Strict readers for the columns of Staff module rows. A value that does not
// match the schema throws, so it is never shown as if it were real.

import { timestampNanos } from '../hooks/useSalesHistory.ts'
import { parseMoneyToPaise } from '../utils/money.ts'
import { text, UnexpectedRowError, type Row } from './staffService.ts'

export function seq(row: Row, key: string): number {
  const value = row[key]
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new UnexpectedRowError(key)
  return value as number
}

export function moment(row: Row, key: string): string {
  const value = text(row, key)
  if (timestampNanos(value) === null) throw new UnexpectedRowError(key)
  return value
}

export function optionalMoment(row: Row, key: string): string | null {
  return row[key] === null ? null : moment(row, key)
}

export function money(row: Row, key: string): bigint {
  const value = row[key]
  if (typeof value !== 'string' && typeof value !== 'number') throw new UnexpectedRowError(key)
  const parsed = parseMoneyToPaise(value)
  if (!parsed.ok) throw new UnexpectedRowError(key)
  return parsed.value
}

/** Payroll adjustments, and balances that went wrong, can be negative. */
export function signedMoney(row: Row, key: string): bigint {
  const plain = String(row[key])
  return plain.startsWith('-') ? -money({ [key]: plain.slice(1) }, key) : money(row, key)
}

export function oneOf<T extends string>(row: Row, key: string, allowed: readonly T[]): T {
  const value = row[key]
  if (!allowed.includes(value as T)) throw new UnexpectedRowError(key)
  return value as T
}
