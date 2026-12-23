import { useEffect, useState } from 'react'
import { definePurchaseUnit, loadPurchaseUnits, type PurchaseUnit } from '../../services/stockReceiptService.ts'
import type { ProductRecord } from '../../types/inventory.ts'
import { Button } from '../ui/Button.tsx'

const inputClass = 'w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-on-surface'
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
  return <div className="grid gap-2">
    <label>Purchase unit
      <select className={inputClass} disabled={disabled} value={unitId ?? ''} onChange={e => setUnitId(e.target.value || null)}>
        <option value="">Stock unit ({product.unitLabel})</option>
        {units.map(u => <option key={u.id} value={u.id}>{u.label} (1 = {u.factor} {product.unitLabel})</option>)}
      </select>
    </label>
    <label>Purchase price (₹ per selected unit)
      <input className={inputClass} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} disabled={disabled} placeholder="Required, 0 for free stock" />
    </label>
    <p className="text-xs text-on-surface-variant">Stock remains in {product.unitLabel}. Weighted-average cost updates when receipt cost changes.</p>
    <Button variant="secondary" size="sm" disabled={disabled || saving} onClick={() => setAdding(!adding)}>{adding ? 'Cancel conversion' : 'Add purchase unit'}</Button>
    {adding && <div className="grid gap-2 border border-outline-variant p-3 rounded">
      <label>Purchase label<input className={inputClass} value={label} onChange={e => setLabel(e.target.value)} maxLength={32} /></label>
      <label>Conversion kind<select className={inputClass} value={standard} onChange={e => {setStandard(e.target.value); if (e.target.value) setLabel(e.target.value)}}>
        <option value="">SKU-specific package</option>
        {standardUnits.map(u => <option key={u} value={u}>Standard: {u}</option>)}
      </select></label>
      <label>Stock units per purchase unit<input className={inputClass} inputMode="decimal" value={factor} onChange={e => setFactor(e.target.value)} /></label>
      <Button variant="secondary" size="sm" disabled={saving || disabled} onClick={() => void save()}>Save immutable conversion</Button>
    </div>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
  </div>
}
