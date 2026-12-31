import { useState } from 'react'
import { upgradeBusinessToManufacturing } from '../../services/stockReceiptService.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface EnableManufacturingProps {
  readonly businessId: string
  /** Loads the shop again, so that Production appears in the menu. */
  readonly onEnabled: () => Promise<unknown>
}

/** For trading shops only: an optional extra that the owner turns on by hand. */
export function EnableManufacturing({ businessId, onEnabled }: EnableManufacturingProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    if (isSaving) return
    setIsOpen(false)
    setError(null)
  }

  const enable = async () => {
    if (isSaving) return
    setIsSaving(true)
    setError(null)
    try {
      const result = await upgradeBusinessToManufacturing(businessId)
      if (result.error) setError(result.error)
      else await onEnabled()
    } catch {
      setError('Business upgrade could not be confirmed.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <section
      aria-label="Optional manufacturing"
      className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-outline-variant pt-gutter-md"
    >
      <p className="min-w-0 max-w-2xl font-body text-body-md text-on-surface-variant">
        <span className="block font-label text-label-lg text-on-surface">Do you also make products?</span>
        Manufacturing is optional. If you only buy and sell, you do not need it.
      </p>
      <Button writeAction variant="secondary" size="sm" onClick={() => setIsOpen(true)}>
        Enable manufacturing (optional)
      </Button>

      <Modal
        isOpen={isOpen}
        onClose={close}
        title="Enable manufacturing?"
        size="md"
        closeLabel="Close manufacturing confirmation"
        footer={
          <>
            <Button variant="secondary" disabled={isSaving} onClick={close}>
              Cancel
            </Button>
            <Button isLoading={isSaving} loadingText="Enabling…" onClick={() => void enable()}>
              Enable manufacturing
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md font-body text-body-md text-on-surface">
          <p>Only do this if your shop makes products from raw materials. It is optional.</p>
          <div>
            <h3 className="font-label text-label-lg">What changes</h3>
            <ul className="list-disc pl-gutter-lg">
              <li>Production appears in the menu, with recipes and production records.</li>
              <li>You can add raw materials and finished goods, by hand or by import.</li>
              <li>The net profit report also shows production costs, for information.</li>
            </ul>
          </div>
          <div>
            <h3 className="font-label text-label-lg">What stays the same</h3>
            <p>Your products, stock, prices and bills do not change. You can still buy and sell ordinary products.</p>
          </div>
          <div>
            <h3 className="font-label text-label-lg">Before you continue</h3>
            <p>
              The app has no button to turn this off again. Once your shop has a raw material or finished good, it may
              not be possible to go back to trading only.
            </p>
          </div>
          {error ? <StatusBanner tone="error" description={error} /> : null}
        </div>
      </Modal>
    </section>
  )
}
