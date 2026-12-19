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
  increaseQuantity,
  removeProduct,
  setQuantity,
  type CartFailure,
  type CartUpdate,
  type PosCart,
} from '../utils/posCart.ts'
import { MAX_SALE_LINES, isUuid } from '../utils/saleValidation.ts'

const CART_FAILURE_MESSAGES: Record<CartFailure, string> = {
  invalid_product: 'This product could not be added to the cart.',
  invalid_quantity: 'Enter a valid quantity (up to 3 decimal places).',
  quantity_not_positive: 'Quantity must be greater than 0. Use Remove to delete a line.',
  quantity_too_large: 'Quantity exceeds the maximum allowed per line.',
  cart_full: `A single sale can have at most ${MAX_SALE_LINES} items.`,
  not_in_cart: 'That item is no longer in the cart.',
}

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
  const [cart, setCart] = useState<PosCart>(EMPTY_CART)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [note, setNote] = useState('')
  const [cartNotice, setCartNotice] = useState<string | null>(null)

  // Reset transient cart/form inputs when the active store changes.
  if (activeBusinessId !== businessId) {
    setActiveBusinessId(businessId)
    setSearchQuery('')
    setCart(clearCart())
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

  const handleSubmitSale = () => {
    if (!canSubmit) return
    void checkout.submit(draft)
  }

  return (
    <div className="flex flex-col gap-gutter-lg">
      <div className="pos-print-hidden print:hidden flex flex-col gap-gutter-xs">
        <p className="font-label text-label-sm uppercase tracking-wider text-accent">
          POINT OF SALE
        </p>
        <h2 className="font-headline text-headline-sm text-on-surface">
          {business ? `${business.storeName} — Counter Checkout` : 'POS Checkout'}
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Search active products, adjust quantities, choose a payment method, and record sales safely.
        </p>
      </div>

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
          void checkout.continueWithCurrentCart(draft)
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

      <div className="pos-print-hidden print:hidden grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        <div className="lg:col-span-7 min-w-0">
          <PosProductPicker
            status={catalog.status}
            message={catalog.message}
            totalProducts={catalog.products.length}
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

        <div className="lg:col-span-5 min-w-0">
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
