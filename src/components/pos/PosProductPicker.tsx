import { singularUnit, unitFor } from '../../utils/plural.ts'
import { Loader2, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { PosCatalogProduct, PosCatalogStatus } from '../../hooks/usePosCatalog.ts'
import { formatPaiseInr, parseUnitPriceToPaise } from '../../utils/money.ts'
import { findLine, quantityText, type PosCart } from '../../utils/posCart.ts'
import { Button } from '../ui/Button.tsx'
import { SearchInput } from '../ui/SearchInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { filterByCategory, listCategories } from './posCategories.ts'

export interface PosProductPickerProps {
  readonly status: PosCatalogStatus
  readonly message: string | null
  readonly products: readonly PosCatalogProduct[]
  /** `products` narrowed by the search text. */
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
  return formatPaiseInr(parsed.value)
}

export function PosProductPicker({
  status,
  message,
  products,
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
  const totalProducts = products.length
  const hasProducts = totalProducts > 0

  const [chosenCategory, setChosenCategory] = useState<string | null>(null)
  const categories = useMemo(() => listCategories(products), [products])
  // A category that has left the catalogue falls back to everything.
  const category =
    chosenCategory !== null && categories.includes(chosenCategory)
      ? chosenCategory
      : null
  const visibleProducts = useMemo(
    () => filterByCategory(filteredProducts, category),
    [filteredProducts, category],
  )
  const isNarrowed = searchQuery.trim() !== '' || category !== null

  const showEverything = () => {
    onSearchChange('')
    setChosenCategory(null)
  }

  return (
    <section aria-label="Product catalogue" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-center gap-gutter-sm sm:gap-gutter-md">
        <div className="mr-auto min-w-0">
          <h2 className="font-headline text-headline-md text-on-surface">
            Products
          </h2>
          {hasProducts ? (
            <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
              {isNarrowed
                ? `${visibleProducts.length} of ${totalProducts}`
                : `${totalProducts} active`}
            </p>
          ) : null}
        </div>

        <SearchInput
          value={searchQuery}
          onChange={onSearchChange}
          label="Search products"
          placeholder="Type a name or SKU"
          disabled={isInitialLoading || status === 'unavailable'}
          className="order-last sm:order-none basis-full sm:basis-64 max-w-none sm:max-w-md"
        />

        <Button
          variant="secondary"
          size="md"
          className="px-gutter-md!"
          leftIcon={
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
            />
          }
          disabled={isInitialLoading || isRefreshing || status === 'unavailable'}
          onClick={onReload}
        >
          {isRefreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {categories.length > 1 ? (
        <div
          role="group"
          aria-label="Product category"
          className="flex gap-gutter-sm overflow-x-auto p-0.5 -m-0.5"
        >
          {[null, ...categories].map((option) => (
            <button
              key={option ?? ''}
              type="button"
              aria-pressed={option === category}
              onClick={() => setChosenCategory(option)}
              className={`min-h-10 shrink-0 rounded px-gutter-md font-label text-label-lg cursor-pointer transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                option === category
                  ? 'bg-chocolate text-cream'
                  : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
              }`}
            >
              {option ?? 'Everything'}
            </button>
          ))}
        </div>
      ) : null}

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
          className="rounded-lg bg-surface-container p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading store products…
          </span>
        </div>
      ) : status === 'empty' ? (
        <div className="rounded-lg bg-surface-container p-gutter-xl flex flex-col gap-gutter-xs">
          <p className="font-title text-title-lg text-on-surface">
            No active products
          </p>
          <p className="font-body text-body-md text-on-surface-variant">
            Add active products in Inventory Management to sell them at the POS.
          </p>
        </div>
      ) : hasProducts && visibleProducts.length === 0 ? (
        <div className="rounded-lg bg-surface-container p-gutter-xl flex flex-col items-start gap-gutter-xs">
          <p className="font-title text-title-lg text-on-surface">
            No matching products
          </p>
          <p className="font-body text-body-md text-on-surface-variant break-words max-w-full">
            {searchQuery.trim()
              ? `No active products match “${searchQuery.trim()}”${category !== null ? ` in ${category}` : ''}.`
              : `No active products in ${category}.`}
          </p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-gutter-sm"
            onClick={showEverything}
          >
            Clear Search
          </Button>
        </div>
      ) : visibleProducts.length > 0 ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-gutter-sm sm:gap-3 max-lg:max-h-[36rem] max-lg:overflow-y-auto max-lg:p-0.5 max-lg:-m-0.5">
          {visibleProducts.map((product) => {
            const cartLine = findLine(cart, product.id)
            const outOfStockHint =
              product.stockMilli !== null && product.stockMilli <= 0n
            const stockLabel =
              product.stockMilli === null
                ? 'Stock unknown'
                : outOfStockHint
                  ? `Out of stock (${quantityText(product.stockMilli)} ${unitFor(Number(product.stockMilli) / 1000, product.unitLabel)})`
                  : `${quantityText(product.stockMilli)} ${unitFor(Number(product.stockMilli) / 1000, product.unitLabel)} left`
            const cartQuantity = cartLine
              ? cartLine.quantityInput || '?'
              : null

            return (
              <li
                key={product.id}
                className={`min-w-0 min-h-36 rounded-lg p-gutter-md flex flex-col justify-between gap-gutter-md transition-colors duration-state-change ${
                  cartLine ? 'bg-golden' : 'bg-surface-container'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-title text-title-md text-on-surface break-words">
                    {product.productName}
                  </p>
                  <p
                    className={`font-body text-body-sm tabular-nums ${
                      outOfStockHint
                        ? 'font-bold text-on-error-container'
                        : cartLine
                          ? 'text-on-surface'
                          : 'text-on-surface-variant'
                    }`}
                  >
                    {stockLabel}
                  </p>
                  <p
                    className={`font-mono text-mono-sm break-all ${cartLine ? 'text-on-surface' : 'text-on-surface-variant'}`}
                  >
                    {product.sku}
                  </p>
                </div>

                <div className="flex items-end justify-between gap-gutter-sm">
                  <p className="min-w-0 text-on-surface">
                    <span className="block font-headline text-headline-sm sm:text-[26px] font-extrabold tabular-nums break-words">
                      {formatCatalogPrice(product.catalogPrice)}
                    </span>
                    <span
                      className={`font-body text-body-sm ${cartLine ? 'text-on-surface' : 'text-on-surface-variant'}`}
                    >
                      per {singularUnit(product.unitLabel)}
                    </span>
                  </p>

                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={
                      cartQuantity === null
                        ? `Add ${product.productName} to cart`
                        : `Add ${product.productName} to cart, ${cartQuantity} in cart`
                    }
                    onClick={() => onAddProduct(product.id)}
                    className={`min-h-11 min-w-11 shrink-0 rounded px-gutter-sm inline-flex items-center justify-center font-label text-label-lg font-bold tabular-nums cursor-pointer transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                      cartQuantity === null
                        ? 'bg-peach text-chocolate hover:bg-apricot'
                        : 'bg-chocolate text-cream hover:bg-chocolate/85'
                    }`}
                  >
                    {cartQuantity === null ? (
                      <Plus className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      `× ${cartQuantity}`
                    )}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
