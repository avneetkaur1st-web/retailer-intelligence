import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { PosCartPanel } from '../components/pos/PosCartPanel.tsx'
import { PosCheckoutFeedback } from '../components/pos/PosCheckoutFeedback.tsx'
import { PosProductPicker } from '../components/pos/PosProductPicker.tsx'
import {
  canSubmitForCheckout,
  getCartLockNotice,
  isCartEditingLocked,
} from '../components/pos/posCheckoutState.ts'
import { createPosReceiptDetailController } from '../components/pos/posReceipt.ts'
import { useAuth } from '../hooks/useAuth.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { createBrowserCheckoutDeps, useCheckout } from '../hooks/useCheckout.ts'
import {
  asPosCatalogClient,
  usePosCatalog,
  type PosCatalogProduct,
} from '../hooks/usePosCatalog.ts'
import { supabase } from '../lib/supabase.ts'
import { asSalesClient } from '../services/salesService.ts'
import type { PaymentMethod } from '../types/sales.ts'
import {
  EMPTY_CART,
  addProduct,
  buildSaleDraft,
  clearCart,
  decreaseQuantity,
  estimateCart,
  hasCartLineProblem,
  increaseQuantity,
  removeProduct,
  restoreCart,
  setQuantity,
  type CartFailure,
  type CartUpdate,
  type PosCart,
} from '../utils/posCart.ts'
import { MAX_SALE_LINES, isUuid } from '../utils/saleValidation.ts'
import { readSessionState, removeSessionState, writeSessionState } from '../utils/sessionState.ts'

const CART_FAILURE_MESSAGES: Record<CartFailure, string> = {
  invalid_product: 'This product could not be added to the cart.',
  invalid_quantity: 'Enter a valid quantity (up to 3 decimal places).',
  quantity_not_positive: 'Quantity must be greater than 0. Use Remove to delete a line.',
  quantity_too_large: 'Quantity exceeds the maximum allowed per line.',
  cart_full: `A single sale can have at most ${MAX_SALE_LINES} items.`,
  not_in_cart: 'That item is no longer in the cart.',
}

// Only product ids and quantities are kept across a refresh: never the
// customer's name, phone, note or payment details.
const CART_STATE_NAME = 'pos-cart'

/** While a sale is being sent or reconciled, no saved copy of the cart is kept. */
const UNSAVED_CART_PHASES: ReadonlySet<string> = new Set([
  'waiting_for_tab',
  'submitting',
  'retry_wait',
  'needs_attention',
  'reconcile',
])

export function PosCheckoutPage() {
  const { user } = useAuth()
  const { business } = useBusiness()

  const ownerUserId = user?.id ?? null
  const businessId = business?.id ?? null
  const normalizedBusinessId =
    typeof businessId === 'string' && isUuid(businessId)
      ? businessId.toLowerCase()
      : null

  const [catalogDeps] = useState(() => ({
    client: asPosCatalogClient(supabase),
  }))
  const [salesClient] = useState(() => asSalesClient(supabase))
  const [checkoutDeps] = useState(() =>
    createBrowserCheckoutDeps(salesClient),
  )
  const [receiptDetailController] = useState(() =>
    createPosReceiptDetailController({ client: salesClient }),
  )

  const catalog = usePosCatalog(businessId, catalogDeps)
  const checkout = useCheckout({ ownerUserId, businessId }, checkoutDeps)
  const receiptDetail = useSyncExternalStore(
    receiptDetailController.subscribe,
    receiptDetailController.getSnapshot,
    receiptDetailController.getSnapshot,
  )

  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(
    businessId,
  )
  const [handledSucceededSaleId, setHandledSucceededSaleId] = useState<
    string | null
  >(null)

  const [searchQuery, setSearchQuery] = useState('')
  const cartOwner = ownerUserId && businessId ? `${ownerUserId}:${businessId}` : ''
  const [cart, setCart] = useState<PosCart>(() =>
    cartOwner ? restoreCart(readSessionState(CART_STATE_NAME, cartOwner)) : EMPTY_CART,
  )
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [note, setNote] = useState('')
  const [cartNotice, setCartNotice] = useState<string | null>(null)

  // Reset transient cart/form inputs when the active store changes.
  if (activeBusinessId !== businessId) {
    setActiveBusinessId(businessId)
    setSearchQuery('')
    setCart(cartOwner ? restoreCart(readSessionState(CART_STATE_NAME, cartOwner)) : clearCart())
    setPaymentMethod('cash')
    setCustomerName('')
    setCustomerPhone('')
    setNote('')
    setCartNotice(null)
  }

  // Only treat a succeeded checkout as belonging to the current business once
  // the scoped hooks have synced to the active businessId.
  const isCurrentBusinessSynced =
    normalizedBusinessId !== null && catalog.businessId === normalizedBusinessId

  const activeSucceededSaleId =
    isCurrentBusinessSynced &&
    activeBusinessId === businessId &&
    checkout.state.phase === 'succeeded'
      ? checkout.state.receipt.saleId
      : null

  // Clear the cart and customer inputs only after confirmed checkout success.
  if (
    activeSucceededSaleId !== null &&
    handledSucceededSaleId !== activeSucceededSaleId
  ) {
    setHandledSucceededSaleId(activeSucceededSaleId)
    setCart(clearCart())
    setPaymentMethod('cash')
    setCustomerName('')
    setCustomerPhone('')
    setNote('')
    setCartNotice(null)
  }

  const checkoutPhase = checkout.state.phase
  useEffect(() => {
    if (!cartOwner || activeBusinessId !== businessId) return
    if (cart.lines.length === 0 || UNSAVED_CART_PHASES.has(checkoutPhase)) {
      removeSessionState(CART_STATE_NAME)
      return
    }
    writeSessionState(CART_STATE_NAME, cartOwner, cart)
  }, [cartOwner, activeBusinessId, businessId, cart, checkoutPhase])

  const reloadCatalog = catalog.reload
  useEffect(() => {
    if (activeSucceededSaleId !== null) {
      void reloadCatalog()
    }
  }, [activeSucceededSaleId, reloadCatalog])

  useEffect(() => {
    receiptDetailController.setTarget(
      normalizedBusinessId,
      activeSucceededSaleId,
    )
  }, [receiptDetailController, normalizedBusinessId, activeSucceededSaleId])

  const filteredProducts = useMemo(
    () => catalog.search(searchQuery),
    [catalog, searchQuery],
  )

  const productsById = useMemo(() => {
    const map = new Map<string, PosCatalogProduct>()
    for (const product of catalog.products) {
      map.set(product.id, product)
    }
    return map
  }, [catalog.products])

  const cartEstimate = useMemo(
    () => estimateCart(cart, catalog.priceOf),
    [cart, catalog.priceOf],
  )

  const draft = useMemo(
    () =>
      buildSaleDraft(cart, {
        paymentMethod,
        customerName,
        customerPhone,
        note,
      }),
    [cart, paymentMethod, customerName, customerPhone, note],
  )

  const canSubmit = canSubmitForCheckout(checkout.state, checkout.busy)
  const cartLocked = isCartEditingLocked(checkout.state, checkout.busy)
  const cartLockNotice = getCartLockNotice(checkout.state)

  const refreshValidationIfInvalid = (
    nextCart: PosCart,
    nextPaymentMethod: PaymentMethod,
    nextCustomerName: string,
    nextCustomerPhone: string,
    nextNote: string,
  ) => {
    if (checkout.state.phase !== 'invalid') return
    checkout.prepare(
      buildSaleDraft(nextCart, {
        paymentMethod: nextPaymentMethod,
        customerName: nextCustomerName,
        customerPhone: nextCustomerPhone,
        note: nextNote,
      }),
    )
  }

  const applyCartUpdate = (update: CartUpdate) => {
    if (!update.ok) {
      setCartNotice(CART_FAILURE_MESSAGES[update.reason])
      return
    }
    setCartNotice(null)
    setCart(update.cart)
    refreshValidationIfInvalid(
      update.cart,
      paymentMethod,
      customerName,
      customerPhone,
      note,
    )
  }

  const handleAddProduct = (productId: string) => {
    if (cartLocked) return
    applyCartUpdate(addProduct(cart, productId))
  }

  const handleIncreaseQuantity = (productId: string) => {
    if (cartLocked) return
    applyCartUpdate(increaseQuantity(cart, productId))
  }

  const handleDecreaseQuantity = (productId: string) => {
    if (cartLocked) return
    applyCartUpdate(decreaseQuantity(cart, productId))
  }

  const handleSetQuantity = (productId: string, quantityInput: string) => {
    if (cartLocked) return
    applyCartUpdate(setQuantity(cart, productId, quantityInput))
  }

  const handleRemoveProduct = (productId: string) => {
    if (cartLocked) return
    applyCartUpdate(removeProduct(cart, productId))
  }

  const handleClearCart = () => {
    if (cartLocked) return
    const empty = clearCart()
    setCartNotice(null)
    setCart(empty)
    refreshValidationIfInvalid(
      empty,
      paymentMethod,
      customerName,
      customerPhone,
      note,
    )
  }

  const handlePaymentMethodChange = (method: PaymentMethod) => {
    if (cartLocked) return
    setPaymentMethod(method)
    refreshValidationIfInvalid(cart, method, customerName, customerPhone, note)
  }

  const handleCustomerNameChange = (value: string) => {
    if (cartLocked) return
    setCustomerName(value)
    refreshValidationIfInvalid(cart, paymentMethod, value, customerPhone, note)
  }

  const handleCustomerPhoneChange = (value: string) => {
    if (cartLocked) return
    setCustomerPhone(value)
    refreshValidationIfInvalid(cart, paymentMethod, customerName, value, note)
  }

  const handleNoteChange = (value: string) => {
    if (cartLocked) return
    setNote(value)
    refreshValidationIfInvalid(
      cart,
      paymentMethod,
      customerName,
      customerPhone,
      value,
    )
  }

  const cartHasProblem = hasCartLineProblem(cart, (id) => productsById.get(id))

  const handleSubmitSale = () => {
    if (!canSubmit || cartHasProblem) return
    void checkout.submit(draft)
  }

  return (
    <div className="flex flex-col gap-gutter-lg">
      <PosCheckoutFeedback
        state={checkout.state}
        notice={checkout.notice}
        busy={checkout.busy}
        hasCartItems={cart.lines.length > 0}
        business={business}
        receiptDetail={receiptDetail}
        onRetry={() => {
          void checkout.retry()
        }}
        onCheckStatus={() => {
          void checkout.checkStatus()
        }}
        onContinueAfterReconciliation={() => {
          void checkout.continueAfterReconciliation()
        }}
        onContinueWithCurrentCart={() => {
          if (!cartHasProblem) void checkout.continueWithCurrentCart(draft)
        }}
        onRetryReceiptDetail={() => {
          void receiptDetailController.reload()
        }}
        onDismissReceipt={() => {
          checkout.dismissReceipt()
        }}
        onCancelWaiting={() => {
          checkout.cancelWaiting()
        }}
      />

      <div className="pos-print-hidden print:hidden grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_26rem] gap-gutter-lg items-start">
        <div className="min-w-0">
          <PosProductPicker
            status={catalog.status}
            message={catalog.message}
            products={catalog.products}
            filteredProducts={filteredProducts}
            searchQuery={searchQuery}
            cart={cart}
            disabled={cartLocked}
            onSearchChange={setSearchQuery}
            onAddProduct={handleAddProduct}
            onReload={() => {
              void catalog.reload()
            }}
          />
        </div>

        <div className="min-w-0 lg:sticky lg:top-22 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto rounded-xl">
          <PosCartPanel
            cart={cart}
            cartEstimate={cartEstimate}
            productsById={productsById}
            paymentMethod={paymentMethod}
            customerName={customerName}
            customerPhone={customerPhone}
            note={note}
            cartNotice={cartNotice}
            cartLockNotice={cartLockNotice}
            cartLocked={cartLocked}
            checkoutState={checkout.state}
            checkoutBusy={checkout.busy}
            canSubmit={canSubmit}
            onIncreaseQuantity={handleIncreaseQuantity}
            onDecreaseQuantity={handleDecreaseQuantity}
            onSetQuantity={handleSetQuantity}
            onRemoveProduct={handleRemoveProduct}
            onClearCart={handleClearCart}
            onPaymentMethodChange={handlePaymentMethodChange}
            onCustomerNameChange={handleCustomerNameChange}
            onCustomerPhoneChange={handleCustomerPhoneChange}
            onNoteChange={handleNoteChange}
            onSubmit={handleSubmitSale}
          />
        </div>
      </div>
    </div>
  )
}
