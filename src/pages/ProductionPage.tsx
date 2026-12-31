import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CorrectProductionDialog, ProductionDetailsDialog, ReverseProductionDialog } from '../components/production/ProductionDetailDialogs.tsx'
import { RecipeDialog } from '../components/production/RecipeDialog.tsx'
import { RecordProductionDialog } from '../components/production/RecordProductionDialog.tsx'
import { TextTabs } from '../components/shared/TextTabs.tsx'
import { LoadedContent } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useProductionOverview } from '../hooks/useProduction.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { Recipe } from '../types/production.ts'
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

const EMPTY_CLASSES = 'rounded-xl bg-surface-container p-gutter-lg font-body text-body-md text-on-surface-variant'
const RUN_COLUMNS = 'md:grid-cols-[minmax(0,1fr)_7rem_8rem_8rem_4rem] gap-x-gutter-md'

export function ProductionPage() {
  const { business } = useBusiness()
  if (!business) return null
  if (business.businessModel !== 'manufacturing') return <ManufacturingOff />
  return <ProductionContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function ManufacturingOff() {
  return (
    <section className="rounded-xl bg-surface-container p-gutter-lg sm:p-gutter-xl flex flex-col items-start gap-gutter-md">
      <div className="max-w-xl flex flex-col gap-gutter-sm font-body text-body-md text-on-surface-variant">
        <h2 className="font-headline text-headline-lg-mobile text-on-surface">Manufacturing is optional</h2>
        <p>
          Your shop is set up for buying and selling, so you do not need this page. Inventory, purchases, POS, sales and
          reports all work without it.
        </p>
        <p>
          If you start making products from raw materials, the owner can turn it on later with “Enable manufacturing
          (optional)” at the bottom of the Inventory page.
        </p>
      </div>
      <Link to="/inventory" className={getButtonClasses({ variant: 'secondary' })}>Go to Inventory</Link>
    </section>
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

  return (
    <div className="min-w-0 flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2 className="sr-only">{storeName} production</h2>
          {overview ? (
            <p className="pb-gutter-sm font-body text-body-md text-on-surface-variant tabular-nums">
              <span className="font-label text-label-lg text-on-surface">{recipes.length} {recipes.length === 1 ? 'recipe' : 'recipes'}</span>
              , {runs.length} {runs.length === 1 ? 'production' : 'productions'} recorded
            </p>
          ) : null}
          <TextTabs ariaLabel="Production view" options={VIEWS} value={view} onChange={setView} />
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Button variant="secondary" className="px-gutter-md!" disabled={loading.isLoading} onClick={loading.reload}>{loading.isLoading ? 'Refreshing…' : 'Refresh'}</Button>
          <Button writeAction variant="secondary" className="px-gutter-md!" disabled={withoutRecipe.length === 0} onClick={() => open({ kind: 'recipe', recipe: null })}>Add recipe</Button>
          <Button writeAction className="px-gutter-md!" disabled={usable.length === 0} onClick={() => open({ kind: 'record', productId: '' })}>Record production</Button>
        </div>
      </div>
      {message ? <StatusBanner tone="success" description={message} announce /> : null}

      <LoadedContent noun="production" hasLoaded={overview !== null} {...loading}>
        {view === 'recipes' ? (
          recipes.length === 0 ? (
            <p className={EMPTY_CLASSES}>
              {withoutRecipe.length === 0
                ? 'Add a finished good and its raw materials on the Inventory page first.'
                : 'No recipes yet. Add one to say which materials a finished good needs.'}
            </p>
          ) : (
            <ul aria-label="Current recipes" className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-md">
              {recipes.map((r) => (
                <li key={r.id} className="min-w-0 rounded-xl bg-surface-container overflow-hidden grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                  <div className="min-w-0 bg-apricot text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md">
                    <div>
                      <h3 className="font-title text-title-lg font-extrabold break-words">{nameOf(r.productId)}</h3>
                      <p className="font-body text-body-sm">Version {r.version}</p>
                    </div>
                    <p className="font-label text-label-lg break-words">
                      Makes
                      <span className="block font-headline text-headline-lg-mobile tabular-nums">{formatQuantity(r.outputMilli)} {r.unit}</span>
                    </p>
                  </div>
                  <div className="min-w-0 p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md">
                    <div>
                      <h4 className="pb-gutter-xs border-b border-outline-variant font-body text-body-sm text-on-surface-variant">Needs</h4>
                      <ul className="divide-y divide-outline-variant">
                        {r.materials.map((m) => (
                          <li key={m.productId} className="py-gutter-sm flex items-start justify-between gap-gutter-md font-body text-body-md text-on-surface">
                            <span className="min-w-0 break-words">{nameOf(m.productId)}</span>
                            <span className="shrink-0 font-label text-label-lg tabular-nums">{formatQuantity(m.enteredMilli)} {m.enteredUnit}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {isActiveGood(r.productId) ? (
                      <div className="flex flex-wrap gap-gutter-sm">
                        <Button writeAction variant="dark" size="sm" aria-label={`Record production of ${nameOf(r.productId)}`} onClick={() => open({ kind: 'record', productId: r.productId })}>Record</Button>
                        <Button writeAction variant="secondary" size="sm" aria-label={`Change recipe for ${nameOf(r.productId)}`} onClick={() => open({ kind: 'recipe', recipe: r })}>Change recipe</Button>
                      </div>
                    ) : (
                      <Badge variant="neutral">Product not active</Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : runs.length === 0 ? (
          <p className={EMPTY_CLASSES}>No production has been recorded yet.</p>
        ) : (
          <section aria-label="Production history" className="rounded-xl bg-surface-container px-gutter-md sm:px-gutter-lg">
            <div aria-hidden="true" className={`hidden md:grid ${RUN_COLUMNS} py-gutter-sm border-b border-outline-variant font-body text-body-sm text-on-surface-variant`}>
              <span>Product</span>
              <span className="text-right">Made</span>
              <span className="text-right">Total cost</span>
              <span>Status</span>
            </div>
            <ul className="divide-y divide-outline-variant">
              {runs.map((r) => {
                const status = productionStatus(r)
                return (
                  <li key={r.id} className={`py-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-y-gutter-sm ${RUN_COLUMNS}`}>
                    <div className="min-w-0">
                      <p className="font-title text-title-sm text-on-surface break-words">{nameOf(r.productId)}</p>
                      <p className="font-body text-body-sm text-on-surface-variant">{formatIndiaTime(r.createdAt)}</p>
                    </div>
                    <p className="text-right font-title text-title-md font-extrabold text-on-surface tabular-nums">{formatQuantity(r.quantityMilli)} {r.unit}</p>
                    <p className="md:text-right font-body text-body-md text-on-surface tabular-nums">
                      <span className="md:sr-only">Cost </span>{formatPaiseInr(productionCosts(r).totalPaise, { fixedDecimals: true })}
                    </p>
                    <div className="justify-self-end md:justify-self-start"><Badge variant={status.tone}>{status.label}</Badge></div>
                    <Button variant="secondary" size="sm" className="justify-self-start md:justify-self-end" aria-label={`View production of ${nameOf(r.productId)}, ${formatIndiaTime(r.createdAt)}`} onClick={() => open({ kind: 'details', runId: r.id })}>View</Button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </LoadedContent>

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
    </div>
  )
}
