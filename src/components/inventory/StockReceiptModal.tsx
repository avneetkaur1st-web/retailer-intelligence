import { useRef, useState } from 'react'
import type { ProductRecord } from '../../types/inventory.ts'
import { recordStockReceipt } from '../../services/stockReceiptService.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { validateReceiveReorderInputs } from '../../utils/productValidation.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { ReceiptPurchaseFields } from './ReceiptPurchaseFields.tsx'
import { validPurchaseCost } from '../../utils/productValidation.ts'

export function StockReceiptModal({ product, onClose, onSaved }: {
  product: ProductRecord; onClose: () => void; onSaved: () => Promise<void>
}) {
  const [quantity, setQuantity] = useState('')
  const [cost, setCost] = useState('')
  const [unitId, setUnitId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const pending = useRef(false)
  const [keys] = useState(createRequestKeys)
  const submit = async () => {
    if (pending.current || saved) return
    const validation = validateReceiveReorderInputs({ receivedQuantity: quantity, note })
    if (validation.error !== null || !validPurchaseCost(cost)) {
      setError(validation.error ?? 'Enter a valid purchase price (zero is allowed).'); return
    }
    const details = { productId: product.id, quantity: validation.receivedQuantity, note: validation.note,
      purchaseUnitId: unitId, purchaseUnitCost: Number(cost) }
    pending.current = true; setBusy(true); setError(null)
    try {
      const result = await recordStockReceipt({ ...details, requestKey: keys.keyFor(details) })
      if (!result.result) { setError(result.error); return }
      keys.clear()
      setSaved(`${result.result.replayed ? 'Already recorded' : 'Received'}: ${result.result.quantity} ${product.unitLabel}.`)
      await onSaved()
    } catch { setError('Could not refresh inventory. Check the movement history before submitting again.') }
    finally { pending.current = false; setBusy(false) }
  }
  return <Modal isOpen onClose={() => { if (!busy) onClose() }} title="Receive stock" subtitle={product.productName}>
    <div className="grid gap-3">
      <label>Received quantity<input className="w-full border border-outline-variant rounded p-2" inputMode="decimal" value={quantity} onChange={e => setQuantity(e.target.value)} disabled={busy || Boolean(saved)} /></label>
      <ReceiptPurchaseFields product={product} cost={cost} setCost={setCost} unitId={unitId} setUnitId={setUnitId} disabled={busy || Boolean(saved)} />
      <label>Delivery note<input className="w-full border border-outline-variant rounded p-2" value={note} onChange={e => setNote(e.target.value)} maxLength={300} disabled={busy || Boolean(saved)} /></label>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <Button disabled={busy || Boolean(saved)} onClick={() => void submit()}>{busy ? 'Saving…' : 'Record receipt'}</Button>
    </div>
  </Modal>
}
