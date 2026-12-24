import type {
  CategoryInventoryBreakdown,
  DeadStockProductSummary,
  InventoryThresholds,
  ProductRecord,
} from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { getEffectiveReorderThreshold } from '../../utils/inventoryStatus.ts'
import { Panel, PANEL_LINK_CLASSES } from '../shared/Panel.tsx'
import { splitIntoColumns } from './stockDisplay.ts'
import { StockLevelBar } from './StockLevelBar.tsx'

export interface StockMoneyMapProps {
  readonly categories: readonly CategoryInventoryBreakdown[]
  readonly lowStockProducts: readonly ProductRecord[]
  readonly topDeadStock: readonly DeadStockProductSummary[]
  readonly deadStockCount: number
  readonly thresholds: InventoryThresholds
  readonly onOpenCategory: (category: string) => void
  readonly onOpenLowStock: () => void
  readonly onInspectProduct: (item: ProductRecord) => void
}

const BLOCK_COLOURS = ['bg-apricot', 'bg-golden', 'bg-pink', 'bg-surface-container-highest']
const LOW_STOCK_SHOWN = 6
const ROW_BUTTON =
  'min-w-0 text-left break-words rounded cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

interface Block {
  readonly category: CategoryInventoryBreakdown
  readonly colour: string
  readonly height: number
}

/** Categories as blocks: the more money in them, the taller the block. */
export function StockMoneyMap({
  categories,
  lowStockProducts,
  topDeadStock,
  deadStockCount,
  thresholds,
  onOpenCategory,
  onOpenLowStock,
  onInspectProduct,
}: StockMoneyMapProps) {
  const sorted = [...categories].sort((a, b) => b.totalCostValue - a.totalCostValue)
  const highest = Math.max(1, sorted[0]?.totalCostValue ?? 0)
  const blocks: readonly Block[] = sorted.map((category, index) => ({
    category,
    colour: BLOCK_COLOURS[index % BLOCK_COLOURS.length],
    height: Math.round(170 + 170 * (category.totalCostValue / highest)),
  }))
  const columns = splitIntoColumns(blocks, (block) => block.height).filter(
    (column) => column.length > 0,
  )

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)] items-start gap-gutter-md">
      <section aria-label="Where your stock money sits" className="min-w-0">
        <div className="pb-gutter-sm flex flex-wrap items-baseline justify-between gap-x-gutter-md">
          <h2 className="font-headline text-headline-sm font-extrabold text-on-surface">
            Where your stock money sits
          </h2>
          <p className="font-body text-body-sm text-on-surface-variant">
            Taller block, more money
          </p>
        </div>
        {columns.length === 0 ? (
          <p className="font-body text-body-md text-on-surface-variant">
            No active products yet.
          </p>
        ) : (
          <div
            className={`grid grid-cols-1 gap-gutter-sm ${columns.length > 1 ? 'sm:grid-cols-2' : ''}`}
          >
            {columns.map((column, index) => (
              <ul key={index} className="min-w-0 flex flex-col gap-gutter-sm">
                {column.map(({ category, colour, height }) => (
                  <li key={category.category}>
                    <button
                      type="button"
                      onClick={() => onOpenCategory(category.category)}
                      style={{ minHeight: height }}
                      className={`w-full rounded-xl ${colour} p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md text-left text-chocolate cursor-pointer hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chocolate`}
                    >
                      <span className="font-title text-title-lg font-extrabold break-words max-w-full">
                        {category.category}
                      </span>
                      <span className="block max-w-full">
                        <span
                          className={`block font-headline tabular-nums break-words ${formatInr(category.totalCostValue).length > 10 ? 'text-headline-lg-mobile' : 'text-headline-lg'}`}
                        >
                          {formatInr(category.totalCostValue)}
                        </span>
                        <span className="block font-label text-label-lg">
                          {[
                            `${category.skuCount} ${category.skuCount === 1 ? 'product' : 'products'}`,
                            category.lowStockCount > 0
                              ? `${category.lowStockCount} running low`
                              : null,
                            category.deadStockCount > 0
                              ? `${formatInr(category.deadStockCostValue)} not selling`
                              : null,
                          ]
                            .filter((part) => part !== null)
                            .join(', ')}
                        </span>
                        {category.potentialRetailValue > 0 ? (
                          <span className="block font-body text-body-md">
                            Would sell for {formatInr(category.potentialRetailValue)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        )}
      </section>

      <div className="min-w-0 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 items-start gap-gutter-md">
        <Panel
          title={
            lowStockProducts.length === 0
              ? 'Nothing is running low'
              : `${lowStockProducts.length} running low`
          }
          action={
            lowStockProducts.length > LOW_STOCK_SHOWN ? (
              <button
                type="button"
                onClick={onOpenLowStock}
                className={`${PANEL_LINK_CLASSES} cursor-pointer`}
              >
                See all
              </button>
            ) : undefined
          }
        >
          {lowStockProducts.length === 0 ? (
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              Products that are still selling are above their reorder level.
            </p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {lowStockProducts.slice(0, LOW_STOCK_SHOWN).map((item) => (
                <li key={item.id} className="py-3 last:pb-0 flex flex-col gap-gutter-sm">
                  <div className="flex items-start justify-between gap-gutter-md font-body text-body-md text-on-surface">
                    <button
                      type="button"
                      onClick={() => onInspectProduct(item)}
                      className={ROW_BUTTON}
                    >
                      {item.productName}
                    </button>
                    <span className="shrink-0 font-label text-label-lg tabular-nums">
                      {item.currentStock} left
                    </span>
                  </div>
                  <StockLevelBar
                    currentStock={item.currentStock}
                    reorderLevel={getEffectiveReorderThreshold(item, thresholds)}
                    status="low_stock"
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Not selling"
          description={
            deadStockCount > topDeadStock.length
              ? `The ${topDeadStock.length} with the most money, of ${deadStockCount}.`
              : undefined
          }
        >
          {topDeadStock.length === 0 ? (
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              No product has gone {thresholds.deadStockMinDaysUnsold} days without a sale.
            </p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {topDeadStock.map(({ product, lockedCostValue }) => (
                <li
                  key={product.id}
                  className="py-3 last:pb-0 flex items-start justify-between gap-gutter-md font-body text-body-md text-on-surface"
                >
                  <button
                    type="button"
                    onClick={() => onInspectProduct(product)}
                    className={ROW_BUTTON}
                  >
                    {product.productName}
                  </button>
                  <span className="shrink-0 font-label text-label-lg tabular-nums">
                    {formatInr(lockedCostValue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}
