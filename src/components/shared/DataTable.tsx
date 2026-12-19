import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { ReactNode } from 'react'

export type ColumnSortDirection = 'ascending' | 'descending' | 'none'

export interface DataTableColumn<T> {
  key: string
  header: string
  align?: 'left' | 'right'
  sortDirection?: ColumnSortDirection
  onSort?: () => void
  headerClassName?: string
  cellClassName?: string
  renderCell: (row: T) => ReactNode
}

export interface DataTableProps<T> {
  columns: readonly DataTableColumn<T>[]
  rows: readonly T[]
  getRowKey: (row: T) => string
  caption?: string
  emptyState?: ReactNode
  className?: string
}

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  caption,
  emptyState,
  className = '',
}: DataTableProps<T>) {
  if (rows.length === 0 && emptyState) {
    return (
      <div
        className={`w-full rounded-md bg-surface-container border border-outline-variant p-gutter-xl ${className}`.trim()}
      >
        {emptyState}
      </div>
    )
  }

  return (
    <div
      className={`w-full overflow-x-auto rounded-md bg-surface-container border border-outline-variant ${className}`.trim()}
    >
      <table className="w-full text-left border-collapse">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="border-b border-outline-variant bg-surface-container-low">
            {columns.map((col) => {
              const isRight = col.align === 'right'
              const sortAttr = col.onSort ? col.sortDirection ?? 'none' : undefined

              return (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={sortAttr}
                  className={`px-3 py-gutter-sm text-on-surface-variant font-label text-label-sm whitespace-nowrap ${
                    isRight ? 'text-right' : 'text-left'
                  } ${col.headerClassName ?? ''}`.trim()}
                >
                  {col.onSort ? (
                    <button
                      type="button"
                      onClick={col.onSort}
                      className={`inline-flex items-center gap-gutter-xs hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer ${
                        isRight ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>{col.header}</span>
                      {col.sortDirection === 'ascending' ? (
                        <ArrowUp className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                      ) : col.sortDirection === 'descending' ? (
                        <ArrowDown className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <span>{col.header}</span>
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant">
          {rows.map((row) => (
            <tr
              key={getRowKey(row)}
              className="hover:bg-surface-container-high/60 transition-colors duration-state-change ease-state-change"
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-3 py-gutter-md ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.cellClassName ?? ''}`.trim()}
                >
                  {col.renderCell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
