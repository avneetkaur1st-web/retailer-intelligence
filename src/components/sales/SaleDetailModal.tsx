import type { SaleDetailView } from '../../hooks/useSalesHistory.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { SaleBill } from './SaleBill.tsx'

export interface SaleDetailModalProps {
  readonly detail: SaleDetailView
  readonly onRetry: (saleId: string) => void
  readonly onClose: () => void
}

/** The bill in a dialog, for screens without room for the side panel. */
export function SaleDetailModal({
  detail,
  onRetry,
  onClose,
}: SaleDetailModalProps) {
  return (
    <Modal
      isOpen={detail.status !== 'closed'}
      onClose={onClose}
      title="Bill details"
      size="lg"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <SaleBill detail={detail} onRetry={onRetry} />
    </Modal>
  )
}
