import * as XLSX from 'xlsx'
import type { BusinessModel } from '../types/business.ts'
import type {
  ColumnMapping,
  ExistingSkuPolicy,
  ImportTargetField,
  ImportValidationSummary,
  InventoryItem,
  InventoryThresholds,
  ValidatedImportRow,
} from '../types/inventory.ts'
import { downloadFile } from './downloadFile.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from './formatCurrency.ts'
import { evaluateStockStatus } from './inventoryStatus.ts'
import {
  hasMaxDecimalPlaces,
  MAX_CURRENCY_VALUE,
  MAX_STOCK_VALUE,
} from './productValidation.ts'

export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024

export const REQUIRED_IMPORT_FIELDS: readonly {
  field: ImportTargetField
  label: string
}[] = [
  { field: 'sku', label: 'SKU Code' },
  { field: 'productName', label: 'Product Name' },
  { field: 'category', label: 'Category' },
  { field: 'currentStock', label: 'Current Stock Qty' },
  { field: 'unitCost', label: 'Unit Cost (₹)' },
  { field: 'sellingPrice', label: 'Selling Price (₹)' },
]

export const OPTIONAL_IMPORT_FIELDS: readonly {
  field: ImportTargetField
  label: string
}[] = [
  { field: 'unitLabel', label: 'Stock Unit Label (e.g. units, kg)' },
  { field: 'productClassification', label: 'Product classification (trading_product, raw_material, finished_good)' },
  { field: 'reorderThreshold', label: 'Reorder Threshold' },
  { field: 'unsoldDays', label: 'Days Unsold' },
]

/** Trading shops have one kind of product, so they are not asked for it. */
export const optionalImportFields = (businessModel: BusinessModel | undefined) =>
  businessModel === 'manufacturing'
    ? OPTIONAL_IMPORT_FIELDS
    : OPTIONAL_IMPORT_FIELDS.filter(({ field }) => field !== 'productClassification')

const FIELD_HEADER_ALIASES: Record<ImportTargetField, readonly string[]> = {
  sku: ['sku', 'skucode', 'itemcode', 'productcode', 'code'],
  productName: ['productname', 'itemname', 'product', 'name', 'particulars', 'description'],
  category: ['category', 'group', 'itemgroup', 'department', 'dept'],
  currentStock: ['currentstock', 'stock', 'stockqty', 'qty', 'quantity', 'closingqty', 'balance'],
  unitCost: ['unitcost', 'cost', 'costprice', 'purchaserate', 'buyprice', 'landingcost'],
  sellingPrice: ['sellingprice', 'price', 'mrp', 'saleprice', 'retailprice', 'rate'],
  unitLabel: ['unit', 'unitlabel', 'uom', 'packunit'],
  productClassification: ['productclassification', 'producttype'],
  reorderThreshold: ['reorderthreshold', 'reorder', 'reorderlevel', 'minstock', 'minqty'],
  unsoldDays: ['unsolddays', 'daysunsold', 'agingdays', 'ageingdays', 'idleDays', 'idle'],
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function isSupportedSpreadsheetFile(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  return lower.endsWith('.csv') || lower.endsWith('.xlsx') || lower.endsWith('.xls')
}

export async function readWorkbookFromFile(file: File): Promise<{
  workbook: XLSX.WorkBook
  sheetNames: string[]
}> {
  const buffer = await file.arrayBuffer()
  if (file.name.toLowerCase().endsWith('.csv')) {
    try {
      return readWorkbookFromCsvText(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
    } catch {
      // Not UTF-8: let the reader below detect the encoding.
    }
  }
  // raw: CSV cells stay text, so a SKU such as 00123 or 10-12 is not changed.
  const workbook = XLSX.read(buffer, { type: 'array', raw: true })
  return {
    workbook,
    sheetNames: [...workbook.SheetNames],
  }
}

export function readWorkbookFromCsvText(csvText: string): {
  workbook: XLSX.WorkBook
  sheetNames: string[]
} {
  const workbook = XLSX.read(csvText, { type: 'string', raw: true })
  return {
    workbook,
    sheetNames: [...workbook.SheetNames],
  }
}

export function extractSheetHeadersAndRows(
  workbook: XLSX.WorkBook,
  sheetName: string,
): { headers: string[]; rows: string[][] } {
  const sheet = workbook.Sheets[sheetName]
  if (!sheet) {
    return { headers: [], rows: [] }
  }

  const rawMatrix = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(
    sheet,
    { header: 1, defval: '' },
  )

  const nonEmptyRows = rawMatrix
    .map((row) => row.map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some((cell) => cell !== ''))

  if (nonEmptyRows.length === 0) {
    return { headers: [], rows: [] }
  }

  const rawHeaderRow = nonEmptyRows[0]
  const seenHeaderCounts = new Map<string, number>()

  const headers = rawHeaderRow.map((cell, index) => {
    const base = cell || `Column ${index + 1}`
    const count = seenHeaderCounts.get(base) ?? 0
    seenHeaderCounts.set(base, count + 1)
    return count === 0 ? base : `${base} (${count + 1})`
  })

  const dataRows = nonEmptyRows.slice(1)
  return { headers, rows: dataRows }
}

export function suggestColumnMapping(headers: readonly string[]): ColumnMapping {
  const usedHeaders = new Set<string>()
  const mapping: ColumnMapping = {
    sku: '',
    productName: '',
    category: '',
    currentStock: '',
    unitCost: '',
    sellingPrice: '',
    unitLabel: '',
    productClassification: '',
    reorderThreshold: '',
    unsoldDays: '',
  }

  const allFields = [...REQUIRED_IMPORT_FIELDS, ...OPTIONAL_IMPORT_FIELDS]
  const assignMatches = (matches: (header: string, alias: string) => boolean) => {
    for (const { field } of allFields) {
      if (mapping[field]) continue
      for (const alias of FIELD_HEADER_ALIASES[field]) {
        const match = headers.find(
          (header) =>
            !usedHeaders.has(header) && matches(normalizeHeaderKey(header), alias),
        )
        if (match) {
          mapping[field] = match
          usedHeaders.add(match)
          break
        }
      }
    }
  }
  // Exact names first, so "HSN Code" is not taken as the SKU when "SKU" exists.
  assignMatches((header, alias) => header === alias)
  assignMatches((header, alias) => header.includes(alias))

  return mapping
}

/**
 * The suggested columns for this kind of shop. In a trading shop every product
 * is an ordinary one, so a column such as "Product Type" is not used.
 */
export function suggestColumnMappingFor(
  headers: readonly string[],
  businessModel: BusinessModel | undefined,
): ColumnMapping {
  const mapping = suggestColumnMapping(headers)
  return businessModel === 'manufacturing' ? mapping : { ...mapping, productClassification: '' }
}

function parseNumericCell(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^INR/i, '').trim()
  if (!cleaned) return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

export function validateImportedRows(
  headers: readonly string[],
  rows: readonly string[][],
  mapping: ColumnMapping,
  existingItems: readonly InventoryItem[],
  existingPolicy: ExistingSkuPolicy,
  businessModel: 'trading' | 'manufacturing' = 'trading',
): ImportValidationSummary {
  const headerIndex = new Map<string, number>()
  headers.forEach((h, idx) => headerIndex.set(h, idx))

  const getCell = (row: readonly string[], field: ImportTargetField): string => {
    const colName = mapping[field]
    if (!colName) return ''
    const idx = headerIndex.get(colName)
    if (idx === undefined) return ''
    return (row[idx] ?? '').trim()
  }

  const existingSkuMap = new Map<string, InventoryItem>()
  for (const item of existingItems) {
    existingSkuMap.set(item.sku.trim().toUpperCase(), item)
  }

  const seenFileSkus = new Map<string, number>()
  const validatedRows: ValidatedImportRow[] = []

  let newCount = 0
  let updateCount = 0
  let skippedExistingCount = 0
  let invalidCount = 0
  let warningCount = 0

  rows.forEach((row, index) => {
    const rowNumber = index + 2 // +1 for 1-based, +1 for header row
    const errors: string[] = []
    const warnings: string[] = []

    const rawSku = getCell(row, 'sku')
    const rawProductName = getCell(row, 'productName')
    const rawCategory = getCell(row, 'category')
    const rawStock = getCell(row, 'currentStock')
    const rawUnitCost = getCell(row, 'unitCost')
    const rawSellingPrice = getCell(row, 'sellingPrice')
    const rawClassification = getCell(row, 'productClassification')
    const classification = rawClassification || existingSkuMap.get(rawSku.toUpperCase())?.productClassification || 'trading_product'
    if (!['trading_product','raw_material','finished_good'].includes(classification)) errors.push('Invalid product classification')
    if (businessModel === 'trading' && classification !== 'trading_product') errors.push('Manufacturing product classification requires a manufacturing business')
    const rawUnitLabel = getCell(row, 'unitLabel')
    const rawReorder = getCell(row, 'reorderThreshold')
    const rawUnsold = getCell(row, 'unsoldDays')

    if (!rawSku) errors.push('Missing SKU')
    else if (rawSku.length > 64) errors.push('SKU must be 64 chars or fewer')

    if (!rawProductName) errors.push('Missing Product Name')
    else if (rawProductName.length > 200) {
      errors.push('Product Name must be 200 chars or fewer')
    }

    if (!rawCategory) errors.push('Missing Category')
    else if (rawCategory.length > 80) {
      errors.push('Category must be 80 chars or fewer')
    }

    if (rawUnitLabel.length > 32) {
      errors.push('Unit Label must be 32 chars or fewer')
    }

    const parsedStock = parseNumericCell(rawStock)
    if (
      parsedStock === null ||
      parsedStock < 0 ||
      parsedStock > MAX_STOCK_VALUE ||
      !hasMaxDecimalPlaces(parsedStock, 3)
    ) {
      errors.push('Invalid Stock Qty (must be ≥ 0, max 3 decimals)')
    }

    const parsedCost = parseNumericCell(rawUnitCost)
    if (
      parsedCost === null ||
      parsedCost < 0 ||
      parsedCost > MAX_CURRENCY_VALUE ||
      !hasMaxDecimalPlaces(parsedCost, 2)
    ) {
      errors.push('Invalid Unit Cost (must be ≥ 0, max 2 decimals)')
    }

    const parsedPrice = classification === 'raw_material' && !rawSellingPrice ? 0 : parseNumericCell(rawSellingPrice)
    if (
      parsedPrice === null ||
      parsedPrice < 0 ||
      parsedPrice > MAX_CURRENCY_VALUE ||
      !hasMaxDecimalPlaces(parsedPrice, 2)
    ) {
      errors.push('Invalid Selling Price (must be ≥ 0, max 2 decimals)')
    }

    let parsedReorder: number | undefined
    if (mapping.reorderThreshold && rawReorder !== '') {
      const val = parseNumericCell(rawReorder)
      if (
        val === null ||
        !Number.isInteger(val) ||
        val < 0 ||
        val > 100000
      ) {
        errors.push('Invalid Reorder Threshold (whole number 0–100000)')
      } else {
        parsedReorder = val
      }
    }

    const hasExplicitUnsoldDays = Boolean(mapping.unsoldDays && rawUnsold !== '')
    let parsedUnsold = 0
    if (hasExplicitUnsoldDays) {
      const val = parseNumericCell(rawUnsold)
      if (
        val === null ||
        !Number.isInteger(val) ||
        val < 0 ||
        val > 36500
      ) {
        errors.push('Invalid Days Unsold (whole number 0–36500)')
      } else {
        parsedUnsold = val
      }
    }

    const normalizedSku = rawSku.toUpperCase()
    const existing = existingSkuMap.get(normalizedSku)
    if (normalizedSku) {
      const firstRow = seenFileSkus.get(normalizedSku)
      if (firstRow !== undefined) {
        errors.push(`Duplicate SKU in file (first seen at row ${firstRow})`)
      } else {
        seenFileSkus.set(normalizedSku, rowNumber)
      }
    }

    if (
      parsedCost !== null &&
      parsedPrice !== null &&
      parsedCost > 0 &&
      parsedPrice < parsedCost && classification !== 'raw_material'
    ) {
      warnings.push('Selling price is below unit cost (negative margin)')
    }

    if (existing && existingPolicy === 'overwrite' && rawClassification && rawClassification !== (existing.productClassification ?? 'trading_product')) {
      errors.push('Import cannot reclassify an existing SKU.')
    }
    if (existing && existingPolicy === 'overwrite' && rawUnitLabel && rawUnitLabel !== existing.unitLabel) {
      errors.push('Stock unit differs from the existing SKU. Use the authoritative stock unit; imports cannot reinterpret it.')
    }
    if (errors.length > 0) {
      invalidCount += 1
      if (warnings.length > 0) warningCount += 1
      validatedRows.push({
        rowNumber,
        status: 'invalid',
        rawSku,
        rawProductName,
        errors,
        warnings,
      })
      return
    }

    const item: InventoryItem = {
      sku: rawSku.toUpperCase(),
      ...(rawClassification ? { productClassification: classification as InventoryItem['productClassification'] } : {}),
      productName: rawProductName,
      category: rawCategory,
      currentStock: parsedStock ?? 0,
      unitLabel: rawUnitLabel || existing?.unitLabel || 'units',
      unitCost: parsedCost ?? 0,
      sellingPrice: parsedPrice ?? 0,
      reorderThreshold: parsedReorder,
      unsoldDays: parsedUnsold,
    }

    if (existing) {
      if (existingPolicy === 'skip') {
        skippedExistingCount += 1
        validatedRows.push({
          rowNumber,
          status: 'skip_existing',
          rawSku,
          rawProductName,
          hasExplicitUnsoldDays,
          item,
          errors: [],
          warnings: ['SKU already in inventory — will be skipped'],
        })
        warningCount += 1
        return
      }

      updateCount += 1
      if (warnings.length > 0) warningCount += 1
      validatedRows.push({
        rowNumber,
        status: 'update',
        rawSku,
        rawProductName,
        hasExplicitUnsoldDays,
        item: {
          ...existing,
          ...item,
          reorderThreshold: item.reorderThreshold ?? existing.reorderThreshold,
          recoveryTip: existing.recoveryTip,
        },
        errors: [],
        warnings,
      })
      return
    }

    newCount += 1
    if (warnings.length > 0) warningCount += 1
    validatedRows.push({
      rowNumber,
      status: 'new',
      rawSku,
      rawProductName,
      hasExplicitUnsoldDays,
      item,
      errors: [],
      warnings,
    })
  })

  return {
    newCount,
    updateCount,
    skippedExistingCount,
    invalidCount,
    warningCount,
    rows: validatedRows,
  }
}

/** The CSV text of the inventory report; starts with a BOM so Excel shows ₹ and Hindi correctly. */
export function inventoryToCsv(
  items: readonly (InventoryItem & { readonly isActive?: boolean; readonly posEligible?: boolean })[],
  thresholds: InventoryThresholds,
): string {
  const exportRows = items.map((item) => {
    const status = evaluateStockStatus(item, thresholds)
    const isSold = item.posEligible !== false
    const statusLabel =
      item.isActive === false
        ? 'Archived'
        : status === 'dead_stock'
          ? `Dead Stock (${item.unsoldDays}d)`
          : status === 'low_stock'
            ? 'Low Stock'
            : 'Healthy'
    const margin = calculateProfitMarginPercent(item.unitCost, item.sellingPrice)

    return {
      SKU: item.sku,
      'Product Name': item.productName,
      Category: item.category,
      'Current Stock': `${item.currentStock} ${item.unitLabel}`,
      'Unit Cost': formatInr(item.unitCost),
      'Selling Price': isSold ? formatInr(item.sellingPrice) : 'N/A',
      'Profit Margin': isSold ? formatMarginPercent(margin) : 'N/A',
      'Stock Status': statusLabel,
      'Stock Value (Cost)': formatInr(item.currentStock * item.unitCost),
    }
  })

  const worksheet = XLSX.utils.json_to_sheet(exportRows)
  return `\uFEFF${XLSX.utils.sheet_to_csv(worksheet)}`
}

export function exportInventoryToCsv(
  items: readonly InventoryItem[],
  thresholds: InventoryThresholds,
  filename = 'retailer-intelligence-inventory.csv',
): void {
  downloadFile(filename, inventoryToCsv(items, thresholds), 'text/csv;charset=utf-8;')
}
