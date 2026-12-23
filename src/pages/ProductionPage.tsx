import { Factory, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CorrectProductionDialog, ProductionDetailsDialog, ReverseProductionDialog } from '../components/production/ProductionDetailDialogs.tsx'
import { RecipeDialog } from '../components/production/RecipeDialog.tsx'
import { RecordProductionDialog } from '../components/production/RecordProductionDialog.tsx'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { SegmentedToggle } from '../components/ui/SegmentedToggle.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useProductionOverview } from '../hooks/useProduction.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { ProductionRun, Recipe } from '../types/production.ts'
import { formatPaiseInr } from '../utils/money.ts'
import { currentRecipes, formatQuantity, productionCosts, productionStatus } from '../utils/production.ts'
import { formatIndiaTime } from '../utils/reportReference.ts'

type View = 'recipes' | 'history'
type OpenDialog =
  | { readonly kind: 'recipe'; readonly recipe: Recipe | null }
  | { readonly kind: 'record'; readonly productId: string }
  | { readonly kind: 'details' | 'correct' | 'reverse'; readonly runId: string }

const VIEWS = [
  { value: 'recipes', label: 'Recipes' },
  { value: 'history', label: 'History' },
] as const

export function ProductionPage() {
  const { business } = useBusiness()
  if (!business) return null
  if (business.businessModel !== 'manufacturing') return <ManufacturingOff />
  return <ProductionContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function ManufacturingOff() {
  return (
    <EmptyPanel icon={<Factory className="w-8 h-8" />} title="Production is for manufacturing shops">
      <p>This shop is set up for trading. To make products from raw materials, choose “Enable manufacturing” at the bottom of the Inventory page.</p>
      <Link to="/inventory" className={getButtonClasses({ variant: 'secondary', size: 'sm' })}>Go to Inventory</Link>
    </EmptyPanel>
  )
}

function ProductionContent({ client, businessId, storeName }: { client: StaffClient | null; businessId: string; storeName: string }) {
  const { value: overview, ...loading } = useProductionOverview(client, businessId)
  const [view, setView] = useState<View>('recipes')
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const products = overview?.products ?? []
  const byId = new Map(products.map((p) => [p.id, p]))
  const nameOf = (id: string) => byId.get(id)?.productName ?? 'Unknown product'
  const recipes = currentRecipes(overview?.recipes ?? []).sort((a, b) => nameOf(a.productId).localeCompare(nameOf(b.productId)))
  const isActiveGood = (id: string) => {
    const product = byId.get(id)
    return product !== undefined && product.isActive && product.productClassification === 'finished_good'
  }
  const usable = recipes.filter((r) => isActiveGood(r.productId))
  const withRecipe = new Set(recipes.map((r) => r.productId))
  const withoutRecipe = products.filter((p) => isActiveGood(p.id) && !withRecipe.has(p.id))
  const runs = overview?.runs ?? []
  const selected = dialog && 'runId' in dialog ? (runs.find((r) => r.id === dialog.runId) ?? null) : null

  const open = (next: OpenDialog) => {
    setMessage(null)
    setDialog(next)
  }
  const formProps = {
    client,
    onClose: () => setDialog(selected ? { kind: 'details', runId: selected.id } : null),
    onStale: loading.reload,
    onSaved: (text: string) => {
      setDialog(null)
      setMessage(text)
      loading.reload()
    },
  }

  const text = (value: string) => <span className="font-body text-body-md text-on-surface">{value}</span>
  const amount = (value: string) => <span className="font-mono tabular-nums text-body-md text-on-surface whitespace-nowrap">{value}</span>
  const recipeColumns: readonly DataTableColumn<Recipe>[] = [
    { key: 'product', header: 'Finished good', renderCell: (r) => text(nameOf(r.productId)) },
    { key: 'version', header: 'Version', renderCell: (r) => amount(String(r.version)) },
    { key: 'output', header: 'Makes', align: 'right', renderCell: (r) => amount(`${formatQuantity(r.outputMilli)} ${r.unit}`) },
    {
      key: 'materials',
      header: 'Materials',
      renderCell: (r) => (
        <span className="block max-w-96 font-body text-body-sm text-on-surface-variant">
          {r.materials.map((m) => `${nameOf(m.productId)} ${formatQuantity(m.enteredMilli)} ${m.enteredUnit}`).join(', ')}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      renderCell: (r) =>
        isActiveGood(r.productId) ? (
          <div className="flex flex-wrap justify-end gap-gutter-sm">
            <Button variant="secondary" size="sm" aria-label={`Change recipe for ${nameOf(r.productId)}`} onClick={() => open({ kind: 'recipe', recipe: r })}>Change</Button>
            <Button size="sm" aria-label={`Record production of ${nameOf(r.productId)}`} onClick={() => open({ kind: 'record', productId: r.productId })}>Record</Button>
          </div>
        ) : (
          <Badge variant="neutral">Product not active</Badge>
        ),
    },
  ]
  const runColumns: readonly DataTableColumn<ProductionRun>[] = [
    { key: 'date', header: 'Date', renderCell: (r) => <span className="font-body text-body-sm text-on-surface whitespace-nowrap">{formatIndiaTime(r.createdAt)}</span> },
    { key: 'product', header: 'Product', renderCell: (r) => text(nameOf(r.productId)) },
    { key: 'quantity', header: 'Quantity', align: 'right', renderCell: (r) => amount(`${formatQuantity(r.quantityMilli)} ${r.unit}`) },
    { key: 'cost', header: 'Total cost', align: 'right', renderCell: (r) => amount(formatPaiseInr(productionCosts(r).totalPaise, { fixedDecimals: true })) },
    {
      key: 'status',
      header: 'Status',
      renderCell: (r) => {
        const { label, tone } = productionStatus(r)
        return <Badge variant={tone}>{label}</Badge>
      },
    },
    {
      key: 'actions',
      header: 'Details',
      align: 'right',
      renderCell: (r) => (
        <Button variant="secondary" size="sm" aria-label={`View production of ${nameOf(r.productId)}, ${formatIndiaTime(r.createdAt)}`} onClick={() => open({ kind: 'details', runId: r.id })}>View</Button>
      ),
    },
  ]

  return (
    <>
      <StaffPageFrame
        title={`${storeName} production`}
        message={message}
        noun="production"
        hasLoaded={overview !== null}
        {...loading}
        toolbar={<SegmentedToggle ariaLabel="Production view" options={VIEWS} value={view} onChange={setView} className="self-start" />}
        actions={
          <>
            <Button variant="secondary" size="sm" leftIcon={<Plus className="w-4 h-4" />} disabled={withoutRecipe.length === 0} onClick={() => open({ kind: 'recipe', recipe: null })}>Add Recipe</Button>
            <Button size="sm" leftIcon={<Factory className="w-4 h-4" />} disabled={usable.length === 0} onClick={() => open({ kind: 'record', productId: '' })}>Record Production</Button>
          </>
        }
      >
        {view === 'recipes' ? (
          <DataTable
            caption="Current recipes" columns={recipeColumns} rows={recipes} getRowKey={(r) => r.id}
            emptyState={
              <p className="font-body text-body-md text-on-surface-variant text-center">
                {withoutRecipe.length === 0
                  ? 'Add a finished good and its raw materials on the Inventory page first.'
                  : 'No recipes yet. Add one to say which materials a finished good needs.'}
              </p>
            }
          />
        ) : (
          <DataTable
            caption="Production history" columns={runColumns} rows={runs} getRowKey={(r) => r.id}
            emptyState={<p className="font-body text-body-md text-on-surface-variant text-center">No production has been recorded yet.</p>}
          />
        )}
      </StaffPageFrame>

      {dialog?.kind === 'recipe' ? <RecipeDialog {...formProps} products={products} recipe={dialog.recipe} finishedGoods={withoutRecipe} /> : null}
      {dialog?.kind === 'record' ? <RecordProductionDialog {...formProps} products={products} recipes={usable} initialProductId={dialog.productId} /> : null}
      {selected && dialog?.kind === 'details' ? (
        <ProductionDetailsDialog
          client={client} businessId={businessId} run={selected} nameOf={nameOf} onClose={() => setDialog(null)}
          onCorrect={() => open({ kind: 'correct', runId: selected.id })} onReverse={() => open({ kind: 'reverse', runId: selected.id })}
        />
      ) : null}
      {selected && dialog?.kind === 'correct' ? <CorrectProductionDialog {...formProps} businessId={businessId} run={selected} nameOf={nameOf} /> : null}
      {selected && dialog?.kind === 'reverse' ? <ReverseProductionDialog {...formProps} run={selected} nameOf={nameOf} /> : null}
    </>
  )
}
