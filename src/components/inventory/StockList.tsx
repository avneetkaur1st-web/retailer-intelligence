import { unitFor } from '../../utils/plural.ts'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import type {
  InventorySortOption,
  InventoryThresholds,
  ProductRecord,
  ReorderQueueItemRecord,
} from '../../types/inventory.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from '../../utils/formatCurrency.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
} from '../../utils/inventoryStatus.ts'
import { StockLevelBar } from './StockLevelBar.tsx'

export interface StockListProps {
  readonly items: readonly ProductRecord[]
  readonly thresholds: InventoryThresholds
  readonly activeReorders: ReadonlyMap<string, readonly ReorderQueueItemRecord[]>
  readonly selectedId: string | null
  readonly onSelect: (item: ProductRecord) => void
  readonly sortBy: InventorySortOption
  readonly onSort: (next: InventorySortOption) => void
}

const TAG_CLASSES =
  'inline-block rounded px-gutter-sm py-0.5 font-label text-label-sm text-chocolate'

function Tags({
  item,
  reorders,
}: {
  readonly item: ProductRecord
  readonly reorders: readonly ReorderQueueItemRecord[]
}) {
  const ordered = reorders.filter((entry) => entry.status === 'ordered').length
  const tags = [
    item.isSampleData ? 'Sample' : null,
    reorders.some((entry) => entry.status === 'queued') ? 'On the order list' : null,
    ordered > 0 ? `Ordered (${ordered})` : null,
  ].filter((tag) => tag !== null)
  if (tags.length === 0) return null
  return (
    <span className="mt-gutter-xs flex flex-wrap gap-gutter-xs">
      {tags.map((tag) => (
        <span key={tag} className={`${TAG_CLASSES} bg-accent-container`}>
          {tag}
        </span>
      ))}
    </span>
  )
}

function Level({
  item,
  thresholds,
  showText = false,
}: {
  readonly item: ProductRecord
  readonly thresholds: InventoryThresholds
  /** Phones have no column heading, so the bar is described in words. */
  readonly showText?: boolean
}) {
  if (!item.isActive) {
    return (
      <span className={`${TAG_CLASSES} bg-surface-container-highest`}>Archived</span>
    )
  }
  const status = evaluateStockStatus(item, thresholds)
  if (status === 'dead_stock') {
    return (
      <span className={`${TAG_CLASSES} bg-golden`}>{item.unsoldDays} days unsold</span>
    )
  }
  const reorderLevel = getEffectiveReorderThreshold(item, thresholds)
  return (
    <>
      <StockLevelBar
        currentStock={item.currentStock}
        reorderLevel={reorderLevel}
        status={status}
      />
      <span className={showText ? 'block pt-1 font-body text-body-sm text-on-surface-variant' : 'sr-only'}>
        {status === 'low_stock' ? 'Running low' : 'Healthy'}, reorder at {reorderLevel}
      </span>
    </>
  )
}

function SortHeader({
  children,
  direction,
  onSort,
}: {
  readonly children: ReactNode
  readonly direction: 'ascending' | 'descending' | 'none'
  readonly onSort: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSort}
      className="inline-flex items-center gap-1 rounded cursor-pointer hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {children}
      {direction === 'none' ? null : direction === 'ascending' ? (
        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
      ) : (
        <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
      )}
    </button>
  )
}

/** The products: a table on tablets and computers, a compact list on phones. */
export function StockList({
  items,
  thresholds,
  activeReorders,
  selectedId,
  onSelect,
  sortBy,
  onSort,
}: StockListProps) {
  const reordersOf = (item: ProductRecord) => activeReorders.get(item.id) ?? []
  const isLow = (item: ProductRecord) =>
    item.isActive && evaluateStockStatus(item, thresholds) === 'low_stock'
  const priceOf = (item: ProductRecord) =>
    item.posEligible === false ? 'Not sold' : formatInr(item.sellingPrice)

  const nameSort =
    sortBy === 'name-asc' ? 'ascending' : sortBy === 'name-desc' ? 'descending' : 'none'
  const stockSort =
    sortBy === 'stock-asc' ? 'ascending' : sortBy === 'stock-desc' ? 'descending' : 'none'
  const marginSort = sortBy === 'margin-desc' ? 'descending' : 'none'
  const headClass = 'py-gutter-xs px-gutter-sm font-normal'

  return (
    <>
      <ul className="sm:hidden border-y border-outline-variant divide-y divide-outline-variant">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-label={`View details for ${item.productName}`}
              aria-describedby={`stock-${item.id}`}
              onClick={() => onSelect(item)}
              className={`w-full px-gutter-md py-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                item.id === selectedId ? 'bg-surface-container-highest' : ''
              }`}
            >
              <span id={`stock-${item.id}`} className="flex flex-col gap-gutter-sm">
                <span className="flex items-start justify-between gap-gutter-md">
                  <span className="min-w-0">
                    <span className="block font-title text-title-md text-on-surface break-words">
                      {item.productName}
                    </span>
                    <span className="block font-body text-body-sm text-on-surface-variant break-words">
                      {item.category}
                    </span>
                    <Tags item={item} reorders={reordersOf(item)} />
                  </span>
                  <span className="shrink-0 text-right font-body text-body-sm text-on-surface-variant">
                    <span
                      className={`block font-headline text-headline-sm tabular-nums ${isLow(item) ? 'text-error' : 'text-on-surface'}`}
                    >
                      {item.currentStock}
                    </span>
                    {unitFor(item.currentStock, item.unitLabel)} left
                  </span>
                </span>
                <span className="block">
                  <Level item={item} thresholds={thresholds} showText />
                </span>
                <span className="flex flex-wrap gap-x-gutter-md font-body text-body-sm text-on-surface-variant tabular-nums">
                  <span>Costs {formatInr(item.unitCost)}</span>
                  <span>
                    {item.posEligible === false ? 'Not sold' : `Sells for ${priceOf(item)}`}
                  </span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block overflow-x-auto">
        <table className="w-full border-collapse text-left font-body text-body-md text-on-surface">
          <caption className="sr-only">Products in stock</caption>
          <thead>
            <tr className="font-body text-body-sm text-on-surface-variant">
              <th scope="col" aria-sort={nameSort} className={`${headClass} pl-gutter-lg!`}>
                <SortHeader
                  direction={nameSort}
                  onSort={() => onSort(sortBy === 'name-asc' ? 'name-desc' : 'name-asc')}
                >
                  Product
                </SortHeader>
              </th>
              <th scope="col" className={`${headClass} w-[34%]`}>
                Stock level, the notch is the reorder level
              </th>
              <th scope="col" aria-sort={stockSort} className={`${headClass} text-right`}>
                <SortHeader
                  direction={stockSort}
                  onSort={() => onSort(sortBy === 'stock-asc' ? 'stock-desc' : 'stock-asc')}
                >
                  Left
                </SortHeader>
              </th>
              <th scope="col" className={`${headClass} text-right`}>Costs</th>
              <th
                scope="col"
                className={`${headClass} text-right xl:pr-gutter-lg! 2xl:pr-gutter-sm!`}
              >
                Sells for
              </th>
              <th
                scope="col"
                aria-sort={marginSort}
                className={`${headClass} pr-gutter-lg! text-right xl:hidden 2xl:table-cell`}
              >
                <SortHeader
                  direction={marginSort}
                  onSort={() => onSort(sortBy === 'margin-desc' ? 'default' : 'margin-desc')}
                >
                  Margin
                </SortHeader>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant">
            {items.map((item) => {
              const isSelected = item.id === selectedId
              const margin = calculateProfitMarginPercent(item.unitCost, item.sellingPrice)
              return (
                <tr
                  key={item.id}
                  onClick={() => onSelect(item)}
                  className={`cursor-pointer transition-colors duration-state-change ${
                    isSelected ? 'bg-surface-container-highest' : 'hover:bg-surface-container-high'
                  }`}
                >
                  <td className="py-3 pl-gutter-lg pr-gutter-sm min-w-40">
                    <button
                      type="button"
                      aria-label={`View details for ${item.productName}`}
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={(event) => {
                        event.stopPropagation()
                        onSelect(item)
                      }}
                      className="text-left font-title text-title-sm break-words rounded cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {item.productName}
                    </button>
                    <span className="block text-body-sm text-on-surface-variant">
                      {item.category}
                    </span>
                    <Tags item={item} reorders={reordersOf(item)} />
                  </td>
                  <td className="py-3 px-gutter-sm">
                    <Level item={item} thresholds={thresholds} />
                  </td>
                  <td className="py-3 px-gutter-sm text-right whitespace-nowrap tabular-nums">
                    <span
                      className={`font-headline text-headline-sm ${isLow(item) ? 'text-error' : ''}`}
                    >
                      {item.currentStock}
                    </span>
                    <span className="block text-body-sm text-on-surface-variant">
                      {item.unitLabel}
                    </span>
                  </td>
                  <td className="py-3 px-gutter-sm text-right whitespace-nowrap tabular-nums">
                    {formatInr(item.unitCost)}
                  </td>
                  <td className="py-3 px-gutter-sm xl:pr-gutter-lg 2xl:pr-gutter-sm text-right whitespace-nowrap tabular-nums">
                    {priceOf(item)}
                  </td>
                  <td
                    className={`py-3 pl-gutter-sm pr-gutter-lg text-right whitespace-nowrap tabular-nums xl:hidden 2xl:table-cell ${
                      item.posEligible !== false && margin < 0 ? 'text-error' : ''
                    }`}
                  >
                    {item.posEligible === false ? 'Not sold' : formatMarginPercent(margin)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
