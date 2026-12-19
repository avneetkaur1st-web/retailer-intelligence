import { Loader2, Package, Plus, RefreshCw, SearchX } from 'lucide-react'
import type { PosCatalogProduct, PosCatalogStatus } from '../../hooks/usePosCatalog.ts'
import { formatPaiseInr, parseUnitPriceToPaise } from '../../utils/money.ts'
import { findLine, quantityText, type PosCart } from '../../utils/posCart.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { SearchInput } from '../ui/SearchInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface PosProductPickerProps {
  readonly status: PosCatalogStatus
  readonly message: string | null
  readonly totalProducts: number
  readonly filteredProducts: readonly PosCatalogProduct[]
  readonly searchQuery: string
  readonly cart: PosCart
  readonly disabled: boolean
  readonly onSearchChange: (value: string) => void
  readonly onAddProduct: (productId: string) => void
  readonly onReload: () => void
}

function formatCatalogPrice(rawPrice: number | string | null): string {
  if (rawPrice === null) return 'Price unavailable'
  const parsed = parseUnitPriceToPaise(rawPrice)
  if (!parsed.ok) return 'Price unavailable'
  return formatPaiseInr(parsed.value, { fixedDecimals: true })
}

export function PosProductPicker({
  status,
  message,
  totalProducts,
  filteredProducts,
  searchQuery,
  cart,
  disabled,
  onSearchChange,
  onAddProduct,
  onReload,
}: PosProductPickerProps) {
  const isInitialLoading = status === 'loading'
  const isRefreshing = status === 'refreshing'
  const hasProducts = totalProducts > 0

  return (
    <section
      aria-label="Product catalogue"
      className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm">
          <h2 className="font-title text-title-md text-on-surface">
            Product Catalogue
          </h2>
          {hasProducts ? (
            <Badge variant="neutral">
              {searchQuery.trim()
                ? `${filteredProducts.length} of ${totalProducts}`
                : `${totalProducts} active`}
            </Badge>
          ) : null}
        </div>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            />
          }
          disabled={isInitialLoading || isRefreshing || status === 'unavailable'}
          onClick={onReload}
        >
          {isRefreshing ? 'Refreshing...' : 'Refresh'}
        </Button>
      </div>

      <SearchInput
        value={searchQuery}
        onChange={onSearchChange}
        label="Search products"
        placeholder="Search by product name or SKU..."
        disabled={isInitialLoading || status === 'unavailable'}
        className="max-w-none w-full"
      />

      {status === 'stale' && message ? (
        <StatusBanner
          tone="warning"
          description={message}
          announce
          actions={
            <Button variant="secondary" size="sm" onClick={onReload}>
              Retry Refresh
            </Button>
          }
        />
      ) : null}

      {status === 'error' && message ? (
        <StatusBanner
          tone="error"
          title="Could Not Load Products"
          description={message}
          actions={
            <Button variant="secondary" size="sm" onClick={onReload}>
              Try Again
            </Button>
          }
        />
      ) : null}

      {status === 'unavailable' && message ? (
        <StatusBanner tone="warning" description={message} />
      ) : null}

      {isInitialLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading store products...
          </span>
        </div>
      ) : status === 'empty' ? (
        <div className="rounded bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
          <Package
            className="w-8 h-8 text-on-surface-variant"
            aria-hidden="true"
          />
          <p className="font-title text-title-md text-on-surface">
            No active products
          </p>
          <p className="font-body text-body-md text-on-surface-variant max-w-md">
            Add active products in Inventory Management to sell them at the POS.
          </p>
        </div>
      ) : hasProducts && filteredProducts.length === 0 ? (
        <div className="rounded bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
          <SearchX
            className="w-8 h-8 text-on-surface-variant"
            aria-hidden="true"
          />
          <p className="font-title text-title-md text-on-surface">
            No matching products
          </p>
          <p className="font-body text-body-md text-on-surface-variant">
            No active products match &ldquo;{searchQuery.trim()}&rdquo;.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onSearchChange('')}
          >
            Clear Search
          </Button>
        </div>
      ) : filteredProducts.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm max-h-[36rem] overflow-y-auto pr-gutter-xs">
          {filteredProducts.map((product) => {
            const cartLine = findLine(cart, product.id)
            const outOfStockHint =
              product.stockMilli !== null && product.stockMilli <= 0n
            const stockLabel =
              product.stockMilli === null
                ? 'Stock unknown'
                : `${quantityText(product.stockMilli)} ${product.unitLabel}`

            return (
              <div
                key={product.id}
                className="rounded bg-surface-container border border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm hover:border-outline transition-colors duration-state-change ease-state-change"
              >
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <p className="font-title text-title-md text-on-surface break-words">
                      {product.productName}
                    </p>
                    <p className="font-label text-label-sm text-on-surface-variant mt-0.5 break-words">
                      SKU: <span className="font-mono">{product.sku}</span>
                      {product.category ? ` • ${product.category}` : ''}
                    </p>
                  </div>

                  {cartLine ? (
                    <Badge variant="accent">
                      In cart: {cartLine.quantityInput || '?'}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                  <div className="flex flex-col min-w-0">
                    <span className="font-mono tabular-nums text-title-md text-on-surface">
                      {formatCatalogPrice(product.catalogPrice)}
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {' '}
                        / {product.unitLabel}
                      </span>
                    </span>
                    <span
                      className={`font-label text-label-sm ${
                        outOfStockHint
                          ? 'text-warning'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      {outOfStockHint ? `Out of stock (${stockLabel})` : stockLabel}
                    </span>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="w-4 h-4" />}
                    disabled={disabled}
                    aria-label={`Add ${product.productName} to cart`}
                    onClick={() => onAddProduct(product.id)}
                  >
                    Add
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </section>
  )
}
