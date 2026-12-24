import { useEffect, useState } from 'react'
import { definePurchaseUnit, loadPurchaseUnits, type PurchaseUnit } from '../../services/stockReceiptService.ts'
import type { ProductRecord } from '../../types/inventory.ts'
import { Button } from '../ui/Button.tsx'
import { RECEIPT_INPUT_CLASSES, RECEIPT_LABEL_CLASSES } from './stockDisplay.ts'

const standardUnits = ['units', 'kg', 'g', 'L', 'mL', 'm', 'cm', 'mm']

export function ReceiptPurchaseFields({ product, cost, setCost, unitId, setUnitId, disabled }: {
  product: ProductRecord; cost: string; setCost: (v: string) => void
  unitId: string | null; setUnitId: (v: string | null) => void; disabled: boolean
}) {
  const [units, setUnits] = useState<PurchaseUnit[]>([])
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [label, setLabel] = useState('')
  const [factor, setFactor] = useState('')
  const [standard, setStandard] = useState('')
  useEffect(() => {
    let live = true
    void loadPurchaseUnits(product.id).then(result => {
      if (live) { setUnits(result.units); setError(result.error) }
    }).catch(() => { if (live) setError('Could not load purchase units.') })
    return () => { live = false }
  }, [product.id])
  const save = async () => {
    if (!/^\d+(?:\.\d{1,6})?$/.test(factor.trim()) || Number(factor) <= 0 || !label.trim()) {
      setError('Enter a label and positive conversion factor (up to six decimal places).')
      return
    }
    setSaving(true)
    try {
      const result = await definePurchaseUnit(product.id, label.trim(), standard || null, factor.trim())
      if (result.error) { setError(result.error); return }
      const loaded = await loadPurchaseUnits(product.id)
      setUnits(loaded.units); setError(loaded.error); setAdding(false)
    } catch { setError('Purchase unit save could not be confirmed.') } finally { setSaving(false) }
  }
  return <div className="flex flex-col items-stretch gap-gutter-md">
    <label className={RECEIPT_LABEL_CLASSES}>Purchase unit
      <select className={RECEIPT_INPUT_CLASSES} disabled={disabled} value={unitId ?? ''} onChange={e => setUnitId(e.target.value || null)}>
        <option value="">Stock unit ({product.unitLabel})</option>
        {units.map(u => <option key={u.id} value={u.id}>{u.label} (1 = {u.factor} {product.unitLabel})</option>)}
      </select>
    </label>
    <label className={RECEIPT_LABEL_CLASSES}>Purchase price (₹ per selected unit)
      <input className={RECEIPT_INPUT_CLASSES} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} disabled={disabled} placeholder="Required, 0 for free stock" />
    </label>
    <p className="font-body text-body-sm text-on-surface-variant">Stock stays in {product.unitLabel}. If the price is different, the product’s cost becomes the average of old and new stock.</p>
    <Button variant="secondary" size="sm" className="self-start" disabled={disabled || saving} onClick={() => setAdding(!adding)}>{adding ? 'Cancel purchase unit' : 'Add purchase unit'}</Button>
    {adding && <div className="flex flex-col items-stretch gap-gutter-md rounded-xl bg-peach p-gutter-md">
      <label className={RECEIPT_LABEL_CLASSES}>Name of the unit<input className={RECEIPT_INPUT_CLASSES} value={label} onChange={e => setLabel(e.target.value)} maxLength={32} /></label>
      <label className={RECEIPT_LABEL_CLASSES}>Kind of unit<select className={RECEIPT_INPUT_CLASSES} value={standard} onChange={e => {setStandard(e.target.value); if (e.target.value) setLabel(e.target.value)}}>
        <option value="">A pack of this product</option>
        {standardUnits.map(u => <option key={u} value={u}>Standard: {u}</option>)}
      </select></label>
      <label className={RECEIPT_LABEL_CLASSES}>{product.unitLabel} in one purchase unit<input className={RECEIPT_INPUT_CLASSES} inputMode="decimal" value={factor} onChange={e => setFactor(e.target.value)} /></label>
      <Button variant="secondary" size="sm" disabled={saving || disabled} onClick={() => void save()}>Save purchase unit</Button>
    </div>}
    {error && <p role="alert" className="font-body text-body-sm text-error">{error}</p>}
  </div>
}
