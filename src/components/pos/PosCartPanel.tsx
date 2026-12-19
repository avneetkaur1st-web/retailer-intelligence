import {
  Banknote,
  BookOpen,
  CreditCard,
  Minus,
  Plus,
  ShoppingCart,
  Smartphone,
  Trash2,
} from 'lucide-react'
import { useId, type FormEvent } from 'react'
import type { PosCatalogProduct } from '../../hooks/usePosCatalog.ts'
import type {
  CheckoutState,
  PaymentMethod,
  SaleField,
  SaleFieldError,
} from '../../types/sales.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import type { CartEstimate, PosCart } from '../../utils/posCart.ts'
import {
  MAX_CUSTOMER_NAME_LENGTH,
  MAX_NOTE_LENGTH,
} from '../../utils/saleValidation.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { getSubmitButtonLabel } from './posCheckoutState.ts'

export interface PosCartPanelProps {
  readonly cart: PosCart
  readonly cartEstimate: CartEstimate
  readonly productsById: ReadonlyMap<string, PosCatalogProduct>
  readonly paymentMethod: PaymentMethod
  readonly customerName: string
  readonly customerPhone: string
  readonly note: string
  readonly cartNotice: string | null
  readonly cartLockNotice?: string | null
  readonly cartLocked?: boolean
  readonly checkoutState: CheckoutState
  readonly checkoutBusy: boolean
  readonly canSubmit: boolean
  readonly onIncreaseQuantity: (productId: string) => void
  readonly onDecreaseQuantity: (productId: string) => void
  readonly onSetQuantity: (productId: string, quantityInput: string) => void
  readonly onRemoveProduct: (productId: string) => void
  readonly onClearCart: () => void
  readonly onPaymentMethodChange: (method: PaymentMethod) => void
  readonly onCustomerNameChange: (value: string) => void
  readonly onCustomerPhoneChange: (value: string) => void
  readonly onNoteChange: (value: string) => void
  readonly onSubmit: () => void
}

interface PaymentOption {
  readonly value: PaymentMethod
  readonly label: string
  readonly Icon: typeof Banknote
}

const PAYMENT_OPTIONS: readonly PaymentOption[] = [
  { value: 'cash', label: 'Cash', Icon: Banknote },
  { value: 'upi', label: 'UPI', Icon: Smartphone },
  { value: 'card', label: 'Card', Icon: CreditCard },
  { value: 'credit', label: 'Credit (Khata)', Icon: BookOpen },
]

const INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

const LINE_ESTIMATE_MESSAGES = {
  quantity_invalid: 'Enter a valid quantity (up to 3 decimals).',
  price_unavailable: 'Catalogue price unavailable.',
  price_invalid: 'Catalogue price cannot be estimated.',
  amount_too_large: 'Estimated line amount exceeds maximum sale limit.',
} as const

function renderEstimateAmount(estimate: CartEstimate): string {
  if (estimate.estimatedTotal !== null) {
    return formatPaiseInr(estimate.estimatedTotal, { fixedDecimals: true })
  }
  switch (estimate.problem) {
    case 'empty':
      return formatPaiseInr(0n, { fixedDecimals: true })
    case 'total_too_large':
      return 'Exceeds limit'
    case 'line_problem':
      return 'Unavailable'
    default:
      return 'Unavailable'
  }
}

function firstFieldError(
  errors: readonly SaleFieldError[],
  field: SaleField,
  line?: number,
): SaleFieldError | undefined {
  return errors.find(
    (error) =>
      error.field === field && (line === undefined || error.line === line),
  )
}

export function PosCartPanel({
  cart,
  cartEstimate,
  productsById,
  paymentMethod,
  customerName,
  customerPhone,
  note,
  cartNotice,
  cartLockNotice = null,
  cartLocked = false,
  checkoutState,
  checkoutBusy,
  canSubmit,
  onIncreaseQuantity,
  onDecreaseQuantity,
  onSetQuantity,
  onRemoveProduct,
  onClearCart,
  onPaymentMethodChange,
  onCustomerNameChange,
  onCustomerPhoneChange,
  onNoteChange,
  onSubmit,
}: PosCartPanelProps) {
  const customerNameId = useId()
  const customerPhoneId = useId()
  const noteId = useId()

  const validationErrors: readonly SaleFieldError[] =
    checkoutState.phase === 'invalid' ? checkoutState.errors : []

  const paymentError = firstFieldError(validationErrors, 'paymentMethod')
  const customerNameError = firstFieldError(validationErrors, 'customerName')
  const customerPhoneError = firstFieldError(validationErrors, 'customerPhone')
  const noteError = firstFieldError(validationErrors, 'note')
  const generalLinesError = validationErrors.find(
    (err) => err.field === 'lines' && err.line === undefined,
  )

  const isCredit = paymentMethod === 'credit'
  const controlsDisabled = checkoutBusy || cartLocked
  const estimatedDisplay = renderEstimateAmount(cartEstimate)
  const submitButtonLabel = getSubmitButtonLabel(checkoutState, isCredit)

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit()
  }

  return (
    <section
      aria-label="Current sale cart"
      className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm">
          <ShoppingCart className="w-5 h-5 text-accent" aria-hidden="true" />
          <h2 className="font-title text-title-md text-on-surface">
            Current Sale
          </h2>
          <Badge variant="numeric">
            {cart.lines.length} {cart.lines.length === 1 ? 'item' : 'items'}
          </Badge>
        </div>

        {cart.lines.length > 0 ? (
          <Button
            variant="danger-outline"
            size="sm"
            disabled={controlsDisabled}
            onClick={onClearCart}
          >
            Clear Cart
          </Button>
        ) : null}
      </div>

      {cartNotice ? (
        <StatusBanner tone="warning" description={cartNotice} announce />
      ) : null}

      {cartLockNotice ? (
        <StatusBanner tone="info" description={cartLockNotice} announce />
      ) : null}

      {generalLinesError ? (
        <StatusBanner tone="error" description={generalLinesError.message} />
      ) : null}

      {cart.lines.length === 0 ? (
        <div className="rounded bg-surface-container border border-outline-variant p-gutter-lg text-center flex flex-col items-center gap-gutter-xs">
          <p className="font-title text-title-md text-on-surface">
            Cart is empty
          </p>
          <p className="font-body text-body-sm text-on-surface-variant">
            Select products from the catalogue to build a sale.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-gutter-sm max-h-[22rem] overflow-y-auto pr-gutter-xs">
          {cart.lines.map((line, index) => {
            const product = productsById.get(line.productId)
            const estimate = cartEstimate.lines[index]
            const lineError = firstFieldError(
              validationErrors,
              'lines',
              index + 1,
            )

            return (
              <li
                key={line.productId}
                className={`rounded bg-surface-container border p-gutter-sm sm:p-gutter-md flex flex-col gap-gutter-sm ${
                  lineError ? 'border-error' : 'border-outline-variant'
                }`}
              >
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <p className="font-title text-title-md text-on-surface break-words">
                      {product?.productName ?? 'Product'}
                    </p>
                    <p className="font-label text-label-sm text-on-surface-variant">
                      {product ? (
                        <>
                          SKU: <span className="font-mono">{product.sku}</span>
                          {estimate?.catalogUnitPricePaise !== null &&
                          estimate?.catalogUnitPricePaise !== undefined
                            ? ` • ${formatPaiseInr(estimate.catalogUnitPricePaise, { fixedDecimals: true })} / ${product.unitLabel}`
                            : ''}
                        </>
                      ) : (
                        'Not in active catalogue'
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-gutter-sm shrink-0">
                    <span className="font-mono tabular-nums text-title-md text-on-surface">
                      {estimate?.estimatedTotal !== null &&
                      estimate?.estimatedTotal !== undefined
                        ? formatPaiseInr(estimate.estimatedTotal, {
                            fixedDecimals: true,
                          })
                        : '—'}
                    </span>
                    <Button
                      variant="icon"
                      disabled={controlsDisabled}
                      aria-label={`Remove ${product?.productName ?? 'product'} from cart`}
                      onClick={() => onRemoveProduct(line.productId)}
                    >
                      <Trash2 className="w-4 h-4 text-error" />
                    </Button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-xs">
                    <Button
                      variant="icon"
                      disabled={controlsDisabled}
                      aria-label={`Decrease quantity for ${product?.productName ?? 'product'}`}
                      onClick={() => onDecreaseQuantity(line.productId)}
                    >
                      <Minus className="w-4 h-4" />
                    </Button>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={line.quantityInput}
                      disabled={controlsDisabled}
                      aria-label={`Quantity for ${product?.productName ?? 'product'}`}
                      onChange={(e) =>
                        onSetQuantity(line.productId, e.target.value)
                      }
                      className="w-20 h-9 text-center rounded bg-surface-container-low border border-outline-variant px-gutter-xs font-mono tabular-nums text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-50"
                    />
                    <Button
                      variant="icon"
                      disabled={controlsDisabled}
                      aria-label={`Increase quantity for ${product?.productName ?? 'product'}`}
                      onClick={() => onIncreaseQuantity(line.productId)}
                    >
                      <Plus className="w-4 h-4" />
                    </Button>
                    {product ? (
                      <span className="font-label text-label-sm text-on-surface-variant ml-1">
                        {product.unitLabel}
                      </span>
                    ) : null}
                  </div>
                </div>

                {lineError ? (
                  <p className="font-label text-label-sm text-error" role="alert">
                    {lineError.message}
                  </p>
                ) : estimate?.problem ? (
                  <p className="font-label text-label-sm text-warning">
                    {LINE_ESTIMATE_MESSAGES[estimate.problem]}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      <form onSubmit={handleFormSubmit} className="flex flex-col gap-gutter-md" noValidate>
        <fieldset disabled={controlsDisabled} className="flex flex-col gap-gutter-xs">
          <legend className="font-label text-label-md text-on-surface mb-1">
            Payment Method
          </legend>
          <div
            role="group"
            aria-label="Payment method"
            className="grid grid-cols-2 gap-gutter-xs"
          >
            {PAYMENT_OPTIONS.map(({ value, label, Icon }) => {
              const selected = paymentMethod === value
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  disabled={controlsDisabled}
                  onClick={() => onPaymentMethodChange(value)}
                  className={`flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded border font-label text-label-md transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    selected
                      ? 'bg-primary-container border-primary text-on-primary-container'
                      : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-outline'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
          {isCredit ? (
            <p className="font-body text-body-sm text-warning">
              Credit (Khata) records this sale as unpaid. Customer name is required.
            </p>
          ) : null}
          {paymentError ? (
            <p className="font-label text-label-sm text-error" role="alert">
              {paymentError.message}
            </p>
          ) : null}
        </fieldset>

        <div className="flex flex-col gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={customerNameId}
              className="font-label text-label-md text-on-surface flex items-center justify-between gap-gutter-sm"
            >
              <span>Customer Name</span>
              <span
                className={`font-label text-label-sm ${
                  isCredit ? 'text-warning' : 'text-on-surface-variant'
                }`}
              >
                {isCredit ? 'Required for Credit' : 'Optional'}
              </span>
            </label>
            <input
              id={customerNameId}
              type="text"
              value={customerName}
              maxLength={MAX_CUSTOMER_NAME_LENGTH}
              required={isCredit}
              aria-required={isCredit}
              aria-invalid={Boolean(customerNameError)}
              disabled={controlsDisabled}
              placeholder={
                isCredit ? 'Enter customer name (required)' : 'Walk-in customer'
              }
              onChange={(e) => onCustomerNameChange(e.target.value)}
              className={`${INPUT_CLASSES} ${
                customerNameError ? 'border-error focus:border-error focus:ring-error' : ''
              }`}
            />
            {customerNameError ? (
              <p className="font-label text-label-sm text-error" role="alert">
                {customerNameError.message}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor={customerPhoneId}
                className="font-label text-label-md text-on-surface"
              >
                Phone <span className="text-label-sm text-on-surface-variant">(Optional)</span>
              </label>
              <input
                id={customerPhoneId}
                type="tel"
                inputMode="tel"
                value={customerPhone}
                aria-invalid={Boolean(customerPhoneError)}
                disabled={controlsDisabled}
                placeholder="+91 98765 43210"
                onChange={(e) => onCustomerPhoneChange(e.target.value)}
                className={`${INPUT_CLASSES} ${
                  customerPhoneError ? 'border-error focus:border-error focus:ring-error' : ''
                }`}
              />
              {customerPhoneError ? (
                <p className="font-label text-label-sm text-error" role="alert">
                  {customerPhoneError.message}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor={noteId}
                className="font-label text-label-md text-on-surface"
              >
                Note <span className="text-label-sm text-on-surface-variant">(Optional)</span>
              </label>
              <input
                id={noteId}
                type="text"
                value={note}
                maxLength={MAX_NOTE_LENGTH}
                aria-invalid={Boolean(noteError)}
                disabled={controlsDisabled}
                placeholder="Bill note or remark"
                onChange={(e) => onNoteChange(e.target.value)}
                className={`${INPUT_CLASSES} ${
                  noteError ? 'border-error focus:border-error focus:ring-error' : ''
                }`}
              />
              {noteError ? (
                <p className="font-label text-label-sm text-error" role="alert">
                  {noteError.message}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="rounded bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface-variant">
              Estimated Subtotal
            </span>
            <span className="font-mono tabular-nums text-body-md text-on-surface">
              {estimatedDisplay}
            </span>
          </div>
          <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
            <span className="font-title text-title-md text-on-surface">
              Estimated Total
            </span>
            <span className="font-mono tabular-nums text-headline-md text-accent font-semibold">
              {estimatedDisplay}
            </span>
          </div>
          <p className="font-body text-body-sm text-on-surface-variant mt-1">
            Estimates use catalogue prices only. Final totals are calculated and confirmed by the server at checkout.
          </p>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={checkoutState.phase === 'submitting' || checkoutBusy}
          loadingText="Recording sale..."
          disabled={!canSubmit || cart.lines.length === 0}
        >
          {submitButtonLabel}
        </Button>
      </form>
    </section>
  )
}
