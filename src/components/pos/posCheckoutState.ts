import type {
  CheckoutState,
  RecordSaleResult,
  SaleError,
  SaleFieldError,
  SaleRecord,
} from '../../types/sales.ts'

/**
 * Whether a fresh user-initiated submit is permitted in the current checkout
 * state. Never allows duplicate submission while busy or when an unresolved
 * or blocked checkout must be handled first.
 */
export function canSubmitForCheckout(
  state: CheckoutState,
  busy: boolean,
): boolean {
  if (busy) return false
  switch (state.phase) {
    case 'idle':
    case 'invalid':
    case 'rejected':
    case 'confirm_required':
    case 'succeeded':
      return true
    case 'unavailable':
    case 'waiting_for_tab':
    case 'submitting':
    case 'retry_wait':
    case 'needs_attention':
    case 'blocked':
    case 'reconcile':
      return false
  }
}

/**
 * Whether cart and customer edits should be locked so the user cannot drift
 * the cart while an in-flight, waiting, retrying, blocked, or reviewed
 * checkout is active. Note: reconcile with existingSale === null remains
 * editable so the owner can prepare a cart for continueWithCurrentCart.
 */
export function isCartEditingLocked(
  state: CheckoutState,
  busy: boolean,
): boolean {
  if (busy) return true
  switch (state.phase) {
    case 'waiting_for_tab':
    case 'submitting':
    case 'retry_wait':
    case 'needs_attention':
    case 'blocked':
      return true
    case 'reconcile':
      return state.existingSale !== null
    case 'unavailable':
    case 'idle':
    case 'invalid':
    case 'confirm_required':
    case 'rejected':
    case 'succeeded':
      return false
  }
}

/**
 * Short explanation shown inside the cart panel whenever cart editing is
 * locked outside an active submitting/waiting spinner.
 */
export function getCartLockNotice(state: CheckoutState): string | null {
  switch (state.phase) {
    case 'retry_wait':
      return 'Cart editing is paused while the exact saved payload is retried under the same checkout key.'
    case 'needs_attention':
      return 'Cart editing is paused until you retry or check the status of the pending checkout above.'
    case 'reconcile':
      return state.existingSale !== null
        ? 'Cart editing is paused until you acknowledge the earlier recorded sale above.'
        : null
    case 'blocked':
      return 'Your cart is preserved, but editing is paused while checkout is blocked.'
    default:
      return null
  }
}

export function getSubmitButtonLabel(
  state: CheckoutState,
  isCredit: boolean,
): string {
  switch (state.phase) {
    case 'unavailable':
      return 'Checkout Unavailable'
    case 'waiting_for_tab':
      return 'Waiting for Another Tab...'
    case 'retry_wait':
      return 'Retrying Saved Checkout...'
    case 'needs_attention':
      return 'Resolve Pending Checkout Above'
    case 'blocked':
      return 'Checkout Blocked'
    case 'reconcile':
      return state.existingSale !== null
        ? 'Acknowledge Earlier Sale Above'
        : 'Resolve Unresolved Checkout Above'
    case 'confirm_required':
      return 'Confirm & Complete Sale'
    default:
      return isCredit ? 'Record Credit (Khata) Sale' : 'Complete Sale'
  }
}

export type CheckoutFeedbackActionId =
  | 'stop_waiting'
  | 'retry_now'
  | 'retry'
  | 'check_status'
  | 'acknowledge_reconciliation'
  | 'send_current_cart'
  | 'start_new_sale'

export type CheckoutFeedbackDescriptor =
  | {
      readonly phase: 'unavailable'
      readonly title: 'Checkout Unavailable'
      readonly description: string
      readonly actions: readonly []
    }
  | {
      readonly phase: 'submitting'
      readonly title: string
      readonly description: string
      readonly actions: readonly []
    }
  | {
      readonly phase: 'waiting_for_tab'
      readonly title: 'Waiting for Another Tab'
      readonly description: string
      readonly actions: readonly ['stop_waiting']
    }
  | {
      readonly phase: 'confirm_required'
      readonly title: 'Confirm Before Proceeding'
      readonly description: string
      readonly guidance: string
      readonly actions: readonly []
    }
  | {
      readonly phase: 'invalid'
      readonly title: 'Check Sale Details'
      readonly summary: string
      readonly businessErrors: readonly SaleFieldError[]
      readonly actions: readonly []
    }
  | {
      readonly phase: 'retry_wait'
      readonly title: string
      readonly errorMessage: string
      readonly sameKeyNote: string
      readonly actions: readonly ['retry_now', 'check_status']
    }
  | {
      readonly phase: 'needs_attention'
      readonly title: 'Checkout Needs Attention'
      readonly message: string
      readonly extraNotice: string | null
      readonly preservationNote: string
      readonly actions: readonly ['retry', 'check_status']
    }
  | {
      readonly phase: 'rejected'
      readonly title: 'Sale Not Recorded'
      readonly errorMessage: string
      readonly extraNotice: string | null
      readonly preservationNote: string
      readonly actions: readonly []
    }
  | {
      readonly phase: 'blocked'
      readonly title: 'Checkout Blocked'
      readonly errorMessage: string
      readonly guidance: string
      readonly extraNotice: string | null
      readonly actions: readonly []
    }
  | {
      readonly phase: 'reconcile'
      readonly title: string
      readonly description: string
      readonly missingLookupNote: string | null
      readonly errorMessage: string | null
      readonly existingSale: SaleRecord | null
      readonly actions: readonly CheckoutFeedbackActionId[]
    }
  | {
      readonly phase: 'succeeded'
      readonly title: string
      readonly receipt: RecordSaleResult
      readonly refreshWarning: string | null
      readonly actions: readonly ['start_new_sale']
    }

function blockedGuidance(error: SaleError): string {
  switch (error.kind) {
    case 'session':
      return 'Sign in again to refresh your session. Your cart and checkout reference are preserved.'
    case 'access':
      return 'Checkout cannot safely continue without store owner permission. Your cart is preserved.'
    case 'not_deployed':
      return 'POS checkout cannot safely continue because the server checkout service is not available right now.'
    default:
      return 'Checkout cannot safely continue right now. Your cart has been preserved.'
  }
}

export function getCheckoutFeedbackDescriptor(
  state: CheckoutState,
  notice: string | null,
  hasCartItems: boolean,
): CheckoutFeedbackDescriptor | null {
  switch (state.phase) {
    case 'idle':
      return null

    case 'unavailable':
      return {
        phase: 'unavailable',
        title: 'Checkout Unavailable',
        description:
          state.reason === 'no_business'
            ? 'Select an active store before recording POS sales.'
            : state.reason === 'not_configured'
              ? 'POS checkout is unavailable because the database connection is not configured.'
              : 'This browser does not support Web Locks, storage, or SHA-256 verification required for safe POS checkout.',
        actions: [],
      }

    case 'submitting':
      return {
        phase: 'submitting',
        title: `Recording Sale (Attempt ${state.attempt})`,
        description:
          'Sending your verified sale to the server. Cart edits and duplicate submissions are disabled until this attempt finishes.',
        actions: [],
      }

    case 'waiting_for_tab':
      return {
        phase: 'waiting_for_tab',
        title: 'Waiting for Another Tab',
        description:
          notice ??
          'Another browser tab is currently using checkout for this store.',
        actions: ['stop_waiting'],
      }

    case 'confirm_required':
      return {
        phase: 'confirm_required',
        title: 'Confirm Before Proceeding',
        description:
          notice ??
          'Another tab finished using checkout while this tab waited, so nothing was sent automatically from this tab.',
        guidance:
          'Review the cart below and click Confirm & Complete Sale to submit deliberately.',
        actions: [],
      }

    case 'invalid': {
      const summary =
        state.errors.length === 1
          ? state.errors[0].message
          : `Please fix ${state.errors.length} highlighted fields before completing this sale.`
      return {
        phase: 'invalid',
        title: 'Check Sale Details',
        summary,
        businessErrors:
          state.errors.length > 1
            ? state.errors.filter((err) => err.field === 'business')
            : [],
        actions: [],
      }
    }

    case 'retry_wait':
      return {
        phase: 'retry_wait',
        title: `Retrying Same Checkout (Attempt ${state.attempt})`,
        errorMessage: state.lastError.message,
        sameKeyNote:
          'Retrying automatically with the same checkout key and exact saved payload so a duplicate sale cannot be created.',
        actions: ['retry_now', 'check_status'],
      }

    case 'needs_attention': {
      const message =
        state.lastError?.message ??
        notice ??
        'The result of the last checkout attempt could not be confirmed.'
      return {
        phase: 'needs_attention',
        title: 'Checkout Needs Attention',
        message,
        extraNotice:
          state.lastError && notice && notice !== state.lastError.message
            ? notice
            : null,
        preservationNote:
          'Your cart and checkout key are preserved. Retry the saved attempt or check its status before starting a new sale.',
        actions: ['retry', 'check_status'],
      }
    }

    case 'rejected':
      return {
        phase: 'rejected',
        title: 'Sale Not Recorded',
        errorMessage: state.error.message,
        extraNotice: notice,
        preservationNote:
          'Your cart has been preserved so you can adjust items and try again.',
        actions: [],
      }

    case 'blocked':
      return {
        phase: 'blocked',
        title: 'Checkout Blocked',
        errorMessage: state.error.message,
        guidance: blockedGuidance(state.error),
        extraNotice: notice,
        actions: [],
      }

    case 'reconcile': {
      const existing = state.existingSale
      if (existing !== null) {
        return {
          phase: 'reconcile',
          title: `Earlier Sale Recorded (${existing.invoiceNumber})`,
          description:
            notice ??
            'An earlier checkout was recorded under this checkout reference. Review it before starting a new checkout.',
          missingLookupNote: null,
          errorMessage: state.error ? state.error.message : null,
          existingSale: existing,
          actions: ['acknowledge_reconciliation'],
        }
      }
      return {
        phase: 'reconcile',
        title: 'Unresolved Checkout Requires Review',
        description:
          notice ??
          'An earlier checkout reference is still open without a confirmed outcome.',
        missingLookupNote:
          'A missing lookup result does not prove the sale did not happen. Check status before starting a new sale.',
        errorMessage: state.error ? state.error.message : null,
        existingSale: null,
        actions: hasCartItems
          ? ['check_status', 'send_current_cart']
          : ['check_status'],
      }
    }

    case 'succeeded':
      return {
        phase: 'succeeded',
        title: `Sale Recorded — ${state.receipt.invoiceNumber}`,
        receipt: state.receipt,
        refreshWarning: state.refreshWarning,
        actions: ['start_new_sale'],
      }
  }
}
