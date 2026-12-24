// Recipes, production, corrections and reversals (migrations 016 to 018).
// Every query is limited to the owner's business; row-level security applies as
// well. Saves go through the database functions only.

import type {
  CorrectionPayload,
  MaterialUse,
  ProductionDetails,
  ProductionPayload,
  ProductionRun,
  Recipe,
  RecipePayload,
} from '../types/production.ts'
import type { StaffError, StaffErrorKind, StaffResult } from '../types/staff.ts'
import { formatQuantityMilli, paiseToDecimalString } from '../utils/money.ts'
import { detailsMatch, parseScaled } from '../utils/production.ts'
import { mapStaffError } from '../utils/staffErrors.ts'
import { isOutcomeUnknown, UNCONFIRMED_SAVE_MESSAGE } from './inventoryService.ts'
import { money, moment, seq } from './staffRows.ts'
import { NOT_CONFIGURED, optionalText, readAll, text, UnexpectedRowError, type Row, type StaffClient } from './staffService.ts'

const LOAD_FAILED = 'Production records could not be loaded. Check your connection and try again.'

const MESSAGES: Partial<Record<StaffErrorKind, string>> = {
  access_denied: 'You do not have access to these production records.',
  already_submitted:
    'An earlier attempt from this form was already saved with different details. Close it and check the production history.',
  busy: 'Another change to these products is being saved right now. Wait a moment and try again.',
  not_installed: 'Production is not set up in the database yet.',
  unconfirmed: UNCONFIRMED_SAVE_MESSAGE,
  validation: 'Some details were not accepted. Check the form and try again.',
}

/** Refusals that can mean the recipe, stock or history on screen is out of date. */
const OUT_OF_DATE_HINTS: ReadonlySet<unknown> = new Set([
  'already_reversed', 'cost_changed', 'finished_goods_used', 'insufficient_materials', 'nothing_to_correct', 'recipe_outdated',
])

export function mapProductionError(error: unknown, status: number, action: 'read' | 'write'): StaffError {
  const { code, hint, message } = (error && typeof error === 'object' ? error : {}) as Record<string, unknown>
  if (action === 'write' && isOutcomeUnknown(error)) return { kind: 'unconfirmed', message: UNCONFIRMED_SAVE_MESSAGE }
  const { kind, message: general } = mapStaffError(error, status, action)
  // The production functions write these sentences for the owner: they name the
  // material and say what to do next. No other server text is shown.
  if (kind === 'validation' && (code === '22023' || code === '22003') && typeof message === 'string' && message !== '') {
    return { kind: OUT_OF_DATE_HINTS.has(hint) ? 'state_conflict' : 'validation', message }
  }
  if (action === 'read' && kind === 'unknown') return { kind, message: LOAD_FAILED }
  return { kind, message: MESSAGES[kind] ?? general }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function scaled(row: Row, key: string, scale: number): bigint {
  const value = parseScaled(row[key], scale)
  if (value === null) throw new UnexpectedRowError(key)
  return value
}
const quantity = (row: Row, key: string) => scaled(row, key, 3)
const cost = (row: Row, key: string) => scaled(row, key, 5)

function reader(client: StaffClient, businessId: string) {
  return async <T>(table: string, columns: string, order: readonly string[], map: (row: Row) => T, runId?: string): Promise<StaffResult<T[]>> => {
    const result = await readAll(
      (from, to) => {
        let query = client.from(table).select(`business_id, ${columns}`).eq('business_id', businessId)
        if (runId !== undefined) query = query.eq('production_run_id', runId)
        for (const column of order) query = query.order(column, { ascending: true })
        return query.range(from, to)
      },
      (row) => {
        if (row.business_id !== businessId) throw new UnexpectedRowError('business_id')
        return map(row)
      },
    )
    if (result.ok) return result
    const { kind } = result.error
    return { ok: false, error: { kind, message: kind === 'unknown' ? LOAD_FAILED : (MESSAGES[kind] ?? result.error.message) } }
  }
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = groups.get(keyOf(row))
    if (group) group.push(row)
    else groups.set(keyOf(row), [row])
  }
  return groups
}

const unreadable = { ok: false, error: { kind: 'unknown', message: LOAD_FAILED } } as const

/** Every saved version of every recipe. */
export async function fetchRecipes(client: StaffClient | null, businessId: string): Promise<StaffResult<Recipe[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const read = reader(client, businessId)
  // Recipes first: the materials of a recipe are saved together with it, so
  // they are always there when they are read afterwards.
  const recipes = await read(
    'product_recipes', 'id, product_id, version, output_quantity, stock_unit_label, created_at', ['created_at', 'id'],
    (row) => ({
      id: text(row, 'id'),
      productId: text(row, 'product_id'),
      version: seq(row, 'version'),
      outputMilli: quantity(row, 'output_quantity'),
      unit: text(row, 'stock_unit_label'),
      createdAt: moment(row, 'created_at'),
    }),
  )
  if (!recipes.ok) return recipes
  const materials = await read(
    'product_recipe_materials',
    'recipe_id, product_id, line_number, entered_quantity, entered_unit_label, stock_quantity, stock_unit_label',
    ['recipe_id', 'line_number'],
    (row) => ({
      recipeId: text(row, 'recipe_id'),
      line: {
        productId: text(row, 'product_id'),
        enteredMilli: quantity(row, 'entered_quantity'),
        enteredUnit: text(row, 'entered_unit_label'),
        stockMicro: scaled(row, 'stock_quantity', 6),
        stockUnit: text(row, 'stock_unit_label'),
      },
    }),
  )
  if (!materials.ok) return materials
  const lines = groupBy(materials.value, (m) => m.recipeId)
  const value = recipes.value.map((recipe) => ({ ...recipe, materials: (lines.get(recipe.id) ?? []).map((m) => m.line) }))
  return value.some((recipe) => recipe.materials.length === 0) ? unreadable : { ok: true, value }
}

/** Every production with its corrections and reversal, newest first. */
export async function fetchProductionRuns(client: StaffClient | null, businessId: string): Promise<StaffResult<ProductionRun[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const read = reader(client, businessId)
  const [runs, corrections, reversals] = await Promise.all([
    read(
      'production_runs',
      'id, product_id, recipe_version, quantity, stock_unit_label, materials_cost, wastage_cost, extra_cost, note, created_at',
      ['created_at', 'id'],
      (row) => ({
        id: text(row, 'id'),
        productId: text(row, 'product_id'),
        recipeVersion: seq(row, 'recipe_version'),
        quantityMilli: quantity(row, 'quantity'),
        unit: text(row, 'stock_unit_label'),
        recordedMaterialsCost: cost(row, 'materials_cost'),
        wastageCost: cost(row, 'wastage_cost'),
        extraCost: cost(row, 'extra_cost'),
        note: optionalText(row, 'note'),
        createdAt: moment(row, 'created_at'),
      }),
    ),
    read(
      'production_corrections',
      'id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, created_at',
      ['production_run_id', 'correction_number'],
      (row) => ({
        runId: text(row, 'production_run_id'),
        correction: {
          id: text(row, 'id'),
          number: seq(row, 'correction_number'),
          reason: text(row, 'reason'),
          materialsBefore: cost(row, 'materials_cost_before'),
          materialsAfter: cost(row, 'materials_cost_after'),
          createdAt: moment(row, 'created_at'),
        },
      }),
    ),
    read('production_reversals', 'id, production_run_id, reason, created_at', ['created_at', 'id'], (row) => ({
      runId: text(row, 'production_run_id'),
      reversal: { reason: text(row, 'reason'), createdAt: moment(row, 'created_at') },
    })),
  ])
  if (!runs.ok) return runs
  if (!corrections.ok) return corrections
  if (!reversals.ok) return reversals
  const corrected = groupBy(corrections.value, (c) => c.runId)
  const reversed = new Map(reversals.value.map((r) => [r.runId, r.reversal]))
  return {
    ok: true,
    value: runs.value
      .map((run) => ({
        ...run,
        corrections: (corrected.get(run.id) ?? []).map((c) => c.correction),
        reversal: reversed.get(run.id) ?? null,
      }))
      .reverse(),
  }
}

/** Material use and wastage of one production, as they are after its corrections. */
export async function fetchProductionDetails(
  client: StaffClient | null,
  businessId: string,
  run: ProductionRun,
): Promise<StaffResult<ProductionDetails>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const read = reader(client, businessId)
  const [materials, wastage, changes] = await Promise.all([
    read(
      'production_run_materials', 'production_run_id, product_id, line_number, expected_quantity, actual_quantity, stock_unit_label, unit_cost',
      ['line_number'],
      (row) => ({
        productId: text(row, 'product_id'),
        expectedMilli: quantity(row, 'expected_quantity'),
        actualMilli: quantity(row, 'actual_quantity'),
        unit: text(row, 'stock_unit_label'),
        unitCostPaise: money(row, 'unit_cost'),
      }),
      run.id,
    ),
    read(
      'production_run_wastage', 'production_run_id, product_id, quantity, stock_unit_label, line_cost, reason', ['product_id'],
      (row) => ({
        productId: text(row, 'product_id'),
        quantityMilli: quantity(row, 'quantity'),
        unit: text(row, 'stock_unit_label'),
        cost: cost(row, 'line_cost'),
        reason: text(row, 'reason'),
      }),
      run.id,
    ),
    read(
      'production_correction_materials', 'production_correction_id, production_run_id, product_id, quantity_before, quantity_after',
      ['production_correction_id', 'product_id'],
      (row) => ({ productId: text(row, 'product_id'), changeMilli: quantity(row, 'quantity_after') - quantity(row, 'quantity_before') }),
      run.id,
    ),
  ])
  if (!materials.ok) return materials
  if (!wastage.ok) return wastage
  if (!changes.ok) return changes
  const value: ProductionDetails = {
    materials: materials.value.map((m) => ({
      ...m,
      actualMilli: changes.value.reduce((sum, c) => (c.productId === m.productId ? sum + c.changeMilli : sum), m.actualMilli),
    })),
    wastage: wastage.value,
  }
  if (materials.value.length === 0 || !detailsMatch(run, value)) {
    return { ok: false, error: { kind: 'state_conflict', message: 'This production changed while it was loading. Close it, refresh the list and open it again.' } }
  }
  return { ok: true, value }
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

async function save<T>(
  client: StaffClient | null,
  name: string,
  args: Row,
  map: (row: Row) => T,
): Promise<StaffResult<T>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  try {
    const { data, error, status } = await client.rpc(name, args)
    if (error) return { ok: false, error: mapProductionError(error, status, 'write') }
    return { ok: true, value: map((data ?? {}) as Row) }
  } catch (error: unknown) {
    // Also for an answer that cannot be read: it may have been saved.
    return { ok: false, error: mapProductionError(error, 0, 'write') }
  }
}

const uses = (items: readonly MaterialUse[]) =>
  items.map((m) => ({ product_id: m.productId, quantity: formatQuantityMilli(m.quantityMilli) }))

/**
 * Saves a new version. The same content as the current version changes nothing
 * (`unchanged`), so sending a request again is safe without a request key.
 */
export function saveRecipe(client: StaffClient | null, recipe: RecipePayload) {
  return save(client, 'save_product_recipe', {
    p_product_id: recipe.productId,
    p_output_quantity: formatQuantityMilli(recipe.outputMilli),
    p_materials: recipe.materials.map((m) => ({
      product_id: m.productId,
      quantity: formatQuantityMilli(m.quantityMilli),
      ...(m.unit === null ? {} : { unit: m.unit }),
    })),
  }, (row) => ({ version: seq(row, 'version'), unchanged: row.replayed === true }))
}

export function recordProduction(client: StaffClient | null, idempotencyKey: string, production: ProductionPayload) {
  return save(client, 'record_production_v2', {
    p_idempotency_key: idempotencyKey,
    p_recipe_id: production.recipeId,
    p_quantity: formatQuantityMilli(production.quantityMilli),
    p_actual_materials: uses(production.actual),
    p_wastage: production.wastage.length === 0
      ? null
      : production.wastage.map((w) => ({ product_id: w.productId, quantity: formatQuantityMilli(w.quantityMilli), reason: w.reason })),
    p_extra_cost: paiseToDecimalString(production.extraCostPaise),
    p_note: production.note,
  }, (row) => ({ runId: text(row, 'production_run_id'), totalCost: cost(row, 'total_cost') }))
}

export function correctProduction(client: StaffClient | null, idempotencyKey: string, correction: CorrectionPayload) {
  return save(client, 'correct_production', {
    p_idempotency_key: idempotencyKey,
    p_production_run_id: correction.runId,
    p_actual_materials: uses(correction.actual),
    p_reason: correction.reason,
  }, (row) => ({ number: seq(row, 'correction_number'), totalCost: cost(row, 'total_cost_after') }))
}

export function reverseProduction(client: StaffClient | null, idempotencyKey: string, runId: string, reason: string) {
  return save(client, 'reverse_production', {
    p_idempotency_key: idempotencyKey,
    p_production_run_id: runId,
    p_reason: reason,
  }, (row) => ({ reversalId: text(row, 'production_reversal_id') }))
}
