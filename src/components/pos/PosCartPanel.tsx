import { singularUnit } from '../../utils/plural.ts'
import {
  Banknote,
  BookOpen,
  CreditCard,
  Minus,
  Plus,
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
import {
  cartLineProblem,
  hasCartLineProblem,
  type CartEstimate,
  type PosCart,
} from '../../utils/posCart.ts'
import {
  MAX_CUSTOMER_NAME_LENGTH,
  MAX_NOTE_LENGTH,
} from '../../utils/saleValidation.ts'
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
  { value: 'credit', label: 'Khata', Icon: BookOpen },
]

const INPUT_CLASSES =
  'w-full h-11 rounded bg-transparent border border-cream/45 px-gutter-md text-body-md text-cream placeholder:text-cream/70 focus:outline-none focus:border-golden focus:ring-1 focus:ring-golden transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

// Buttons on the chocolate panel. Their focus ring is golden so it can be seen.
const PANEL_BUTTON_CLASSES =
  'inline-flex items-center justify-center rounded cursor-pointer transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-golden disabled:opacity-50 disabled:cursor-not-allowed'

const ERROR_TEXT_CLASSES = 'font-label text-label-sm text-error-container'

const LINE_ESTIMATE_MESSAGES = {
  quantity_invalid: 'Enter a valid quantity (up to 3 decimals).',
  price_unavailable: 'Catalogue price unavailable.',
  price_invalid: 'Catalogue price cannot be estimated.',
  amount_too_large: 'Estimated line amount exceeds maximum sale limit.',
} as const

function renderEstimateAmount(estimate: CartEstimate): string {
  if (estimate.estimatedTotal !== null) {
    return formatPaiseInr(estimate.estimatedTotal)
  }
  switch (estimate.problem) {
    case 'empty':
      return formatPaiseInr(0n)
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
  const hasStockProblem = hasCartLineProblem(cart, (id) => productsById.get(id))
  const controlsDisabled = checkoutBusy || cartLocked
  const hasBadQuantity = cartEstimate.lines.some((line) => line.problem === 'quantity_invalid')
  const estimatedDisplay = renderEstimateAmount(cartEstimate)
  const submitButtonLabel = getSubmitButtonLabel(checkoutState, isCredit)

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit()
  }

  const itemCount = `${cart.lines.length} ${cart.lines.length === 1 ? 'item' : 'items'}`

  return (
    <section
      aria-label="Current sale cart"
      className="rounded-xl bg-chocolate text-cream p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex items-center justify-between gap-gutter-sm">
        <h2 className="font-headline text-headline-md">New bill</h2>
        {cart.lines.length > 0 ? (
          <button
            type="button"
            disabled={controlsDisabled}
            onClick={onClearCart}
            className={`${PANEL_BUTTON_CLASSES} min-h-10 px-gutter-sm font-label text-label-lg hover:bg-cream/12`}
          >
            Clear
          </button>
        ) : null}
      </div>

      {cartNotice ? (
        <StatusBanner tone="warning" description={cartNotice} announce className="bg-warning-container!" />
      ) : null}

      {cartLockNotice ? (
        <StatusBanner tone="info" description={cartLockNotice} announce />
      ) : null}

      {generalLinesError ? (
        <StatusBanner tone="error" description={generalLinesError.message} className="bg-error-container!" />
      ) : null}

      {cart.lines.length === 0 ? (
        <div className="border-y border-cream/25 py-gutter-lg flex flex-col gap-gutter-xs">
          <p className="font-title text-title-md">Nothing on this bill yet</p>
          <p className="font-body text-body-md text-cream/80">
            Choose a product to add it.
          </p>
        </div>
      ) : (
        <ul
          aria-label="Items on this bill"
          className="divide-y divide-cream/25 border-y border-cream/25"
        >
          {cart.lines.map((line, index) => {
            const product = productsById.get(line.productId)
            const estimate = cartEstimate.lines[index]
            const lineError = firstFieldError(
              validationErrors,
              'lines',
              index + 1,
            )
            const name = product?.productName ?? 'product'
            const stockProblem = cartLineProblem(line.quantityInput, product)

            return (
              <li key={line.productId} className="py-3 flex flex-col gap-gutter-sm">
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <p className="font-label text-label-lg break-words">
                      {product?.productName ?? 'Product'}
                    </p>
                    <p className="font-body text-body-sm text-cream/80 tabular-nums">
                      {product
                        ? estimate?.catalogUnitPricePaise !== null &&
                          estimate?.catalogUnitPricePaise !== undefined
                          ? `${formatPaiseInr(estimate.catalogUnitPricePaise)} per ${singularUnit(product.unitLabel)}`
                          : `Sold per ${singularUnit(product.unitLabel)}`
                        : 'Not in active catalogue'}
                    </p>
                  </div>
                  <p className="shrink-0 font-title text-title-lg font-extrabold tabular-nums">
                    {estimate?.estimatedTotal !== null &&
                    estimate?.estimatedTotal !== undefined
                      ? formatPaiseInr(estimate.estimatedTotal)
                      : '—'}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="inline-flex items-center rounded bg-cream/12">
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      aria-label={`Decrease quantity for ${name}`}
                      onClick={() => onDecreaseQuantity(line.productId)}
                      className={`${PANEL_BUTTON_CLASSES} w-10 h-10 hover:bg-cream/12`}
                    >
                      <Minus className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={line.quantityInput}
                      disabled={controlsDisabled}
                      aria-label={`Quantity for ${name}`}
                      onChange={(e) =>
                        onSetQuantity(line.productId, e.target.value)
                      }
                      className="w-16 h-10 rounded bg-transparent text-center font-title text-title-md tabular-nums focus:outline-none focus:ring-2 focus:ring-golden disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      aria-label={`Increase quantity for ${name}`}
                      onClick={() => onIncreaseQuantity(line.productId)}
                      className={`${PANEL_BUTTON_CLASSES} w-10 h-10 hover:bg-cream/12`}
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    aria-label={`Remove ${name} from cart`}
                    onClick={() => onRemoveProduct(line.productId)}
                    className={`${PANEL_BUTTON_CLASSES} w-10 h-10 hover:bg-cream/12`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {lineError ? (
                  <p className={ERROR_TEXT_CLASSES} role="alert">
                    {lineError.message}
                  </p>
                ) : stockProblem ? (
                  <p className="font-label text-label-sm text-golden" role="alert">
                    {stockProblem}
                  </p>
                ) : estimate?.problem ? (
                  <p className="font-label text-label-sm text-golden">
                    {LINE_ESTIMATE_MESSAGES[estimate.problem]}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      <form onSubmit={handleFormSubmit} className="flex flex-col gap-gutter-md" noValidate>
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-gutter-md">
            <div>
              <p className="font-title text-title-md">
                {isCredit ? 'To add to khata' : 'To collect'}
              </p>
              <p className="font-body text-body-sm text-cream/80">{itemCount}</p>
            </div>
            <p
              className={`ml-auto font-headline font-extrabold tabular-nums leading-tight ${
                estimatedDisplay.length > 9 ? 'text-headline-md' : 'text-[44px]'
              }`}
            >
              <span className="block text-right font-body text-body-sm font-normal text-cream/80">Estimated total </span>
              {estimatedDisplay}
            </p>
          </div>
          <p className="font-body text-body-sm text-cream/80">
            Estimated from catalogue prices. The server confirms the final total at checkout.
          </p>
        </div>

        <fieldset disabled={controlsDisabled} className="flex flex-col gap-gutter-sm">
          <legend className="sr-only">Payment Method</legend>
          <div
            role="group"
            aria-label="Payment method"
            className="grid grid-cols-2 gap-gutter-sm"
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
                  className={`${PANEL_BUTTON_CLASSES} min-h-13 justify-start! gap-gutter-sm px-gutter-md font-label text-label-lg font-bold ${
                    selected
                      ? 'bg-golden text-chocolate focus-visible:ring-offset-2 focus-visible:ring-offset-chocolate'
                      : 'bg-cream/12 hover:bg-cream/20'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
          {isCredit ? (
            <p className="font-body text-body-sm text-golden">
              Khata records this sale as unpaid. Customer name is required.
            </p>
          ) : null}
          {paymentError ? (
            <p className={ERROR_TEXT_CLASSES} role="alert">
              {paymentError.message}
            </p>
          ) : null}
        </fieldset>

        <div className="flex flex-col gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={customerNameId}
              className="font-label text-label-md flex items-center justify-between gap-gutter-sm"
            >
              <span>Customer Name</span>
              <span
                className={`font-body text-body-sm ${
                  isCredit ? 'text-golden' : 'text-cream/80'
                }`}
              >
                {isCredit ? 'Required for khata' : 'Optional'}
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
                isCredit ? 'Enter customer name' : 'Walk-in customer'
              }
              onChange={(e) => onCustomerNameChange(e.target.value)}
              className={`${INPUT_CLASSES} ${
                customerNameError ? 'border-error-container! ring-1 ring-error-container' : ''
              }`}
            />
            {customerNameError ? (
              <p className={ERROR_TEXT_CLASSES} role="alert">
                {customerNameError.message}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 min-[440px]:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor={customerPhoneId}
                className="font-label text-label-md flex items-center justify-between gap-gutter-sm"
              >
                <span>Phone</span>
                <span className="font-body text-body-sm text-cream/80">Optional</span>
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
                  customerPhoneError ? 'border-error-container! ring-1 ring-error-container' : ''
                }`}
              />
              {customerPhoneError ? (
                <p className={ERROR_TEXT_CLASSES} role="alert">
                  {customerPhoneError.message}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor={noteId}
                className="font-label text-label-md flex items-center justify-between gap-gutter-sm"
              >
                <span>Note</span>
                <span className="font-body text-body-sm text-cream/80">Optional</span>
              </label>
              <input
                id={noteId}
                type="text"
                value={note}
                maxLength={MAX_NOTE_LENGTH}
                aria-invalid={Boolean(noteError)}
                disabled={controlsDisabled}
                placeholder={paymentMethod === 'upi' ? 'UPI reference' : 'Bill note'}
                onChange={(e) => onNoteChange(e.target.value)}
                className={`${INPUT_CLASSES} ${
                  noteError ? 'border-error-container! ring-1 ring-error-container' : ''
                }`}
              />
              {noteError ? (
                <p className={ERROR_TEXT_CLASSES} role="alert">
                  {noteError.message}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <Button writeAction
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          className="min-h-16! whitespace-normal! rounded-md! bg-pink! text-title-lg! font-bold! text-chocolate! enabled:hover:bg-peach! focus-visible:ring-golden! focus-visible:ring-offset-2 focus-visible:ring-offset-chocolate"
          isLoading={checkoutState.phase === 'submitting' || checkoutBusy}
          loadingText="Recording sale…"
          disabled={!canSubmit || cart.lines.length === 0 || hasStockProblem || hasBadQuantity}
        >
          {submitButtonLabel}
          {canSubmit && cartEstimate.estimatedTotal !== null
            ? `, ${estimatedDisplay}`
            : ''}
        </Button>
      </form>
    </section>
  )
}
