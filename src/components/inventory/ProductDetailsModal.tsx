import type { ProductRecord } from '../../types/inventory.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { ProductDetails, type ProductDetailsProps } from './ProductDetails.tsx'

export interface ProductDetailsModalProps
  extends Omit<ProductDetailsProps, 'item' | 'action'> {
  readonly item: ProductRecord | null
}

/** Product details in a dialog, for screens without room for the side panel. */
export function ProductDetailsModal({ item, ...props }: ProductDetailsModalProps) {
  return (
    <Modal
      isOpen={item !== null}
      onClose={props.onClose}
      title="Product details"
      size="lg"
      closeLabel="Close product details"
      footer={
        <Button variant="secondary" size="sm" onClick={props.onClose}>
          Close
        </Button>
      }
    >
      {item ? <ProductDetails key={item.id} item={item} {...props} /> : null}
    </Modal>
  )
}
