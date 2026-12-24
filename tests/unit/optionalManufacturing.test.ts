// Manufacturing is optional: what a trading shop does not see, and what a
// manufacturing shop keeps.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import * as XLSX from 'xlsx'
import { RETAILER_NAV_ITEMS, RETAILER_SHELL_CONFIG, retailerShellConfig } from '../../src/data/navigation.ts'
import type { CalculatedReport, ReportFigure, StaffReport } from '../../src/types/staffReports.ts'
import {
  extractSheetHeadersAndRows, OPTIONAL_IMPORT_FIELDS, optionalImportFields, readWorkbookFromCsvText,
  suggestColumnMapping, suggestColumnMappingFor, validateImportedRows,
} from '../../src/utils/inventorySpreadsheet.ts'
import { digestLines, monthPeriod } from '../../src/utils/staffReportCalc.ts'
import { describeReport, reportToCsv, reportToXlsx, visibleFigures } from '../../src/utils/staffReportExport.ts'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('retailer menu', () => {
  it('has Production only when manufacturing is on', () => {
    assert.equal(retailerShellConfig('manufacturing'), RETAILER_SHELL_CONFIG)
    for (const model of ['trading', undefined] as const) {
      const config = retailerShellConfig(model)
      const { navItems } = config
      assert.deepEqual(navItems, RETAILER_NAV_ITEMS.filter((item) => item.label !== 'Production'))
      assert.equal(navItems.length, RETAILER_NAV_ITEMS.length - 1)
      assert.deepEqual({ ...config, navItems: RETAILER_NAV_ITEMS }, RETAILER_SHELL_CONFIG)
    }
  })

  it('depends on the shop setting, never on the kind of business', () => {
    for (const path of [
      'src/components/layout/RetailerAppShell.tsx', 'src/data/navigation.ts', 'src/pages/ProductionPage.tsx',
      'src/pages/InventoryManagementPage.tsx', 'src/pages/StaffReportsPage.tsx',
      'src/components/inventory/InventoryImportModal.tsx', 'src/utils/inventorySpreadsheet.ts',
    ]) assert.ok(!/businessCategory|business_category/.test(read(path)), path)
  })
})

describe('import', () => {
  const load = (csv: string) => {
    const { workbook, sheetNames } = readWorkbookFromCsvText(csv)
    return extractSheetHeadersAndRows(workbook, sheetNames[0])
  }
  const HEAD = 'SKU,Product Name,Category,Current Stock,Unit Cost,Selling Price'

  it('asks for the kind of product only in a manufacturing shop', () => {
    assert.equal(optionalImportFields('manufacturing'), OPTIONAL_IMPORT_FIELDS)
    assert.deepEqual(
      optionalImportFields('trading').map((f) => f.field),
      OPTIONAL_IMPORT_FIELDS.map((f) => f.field).filter((f) => f !== 'productClassification'),
    )
  })

  it('suggests every other column exactly as before', () => {
    const { headers } = load(`${HEAD},Product Type,Unit\nA,Cable,Phones,5,10,20,Mobile,units`)
    const before = suggestColumnMapping(headers)
    assert.equal(before.productClassification, 'Product Type')
    assert.deepEqual(suggestColumnMappingFor(headers, 'manufacturing'), before)
    assert.deepEqual(suggestColumnMappingFor(headers, 'trading'), { ...before, productClassification: '' })
  })

  it('brings trading products in as ordinary products', () => {
    const { headers, rows } = load(`${HEAD},Product Type\nA,Cable,Phones,5,10,20,Mobile\nB,Charger,Phones,2,30,45,`)
    const summary = validateImportedRows(headers, rows, suggestColumnMappingFor(headers, 'trading'), [], 'skip', 'trading')
    assert.equal(summary.newCount, 2)
    assert.equal(summary.invalidCount, 0)
    // No kind is sent, so the database uses its default, trading_product.
    assert.ok(!JSON.stringify(summary).includes('"productClassification"'))
  })

  it('still reads and checks the kind of product in a manufacturing shop', () => {
    const { headers, rows } = load(`${HEAD},Product Type\nA,Flour,Raw,5,10,,raw_material\nB,Bread,Bakery,2,30,45,cake`)
    const summary = validateImportedRows(headers, rows, suggestColumnMappingFor(headers, 'manufacturing'), [], 'skip', 'manufacturing')
    assert.equal(summary.newCount, 1)
    assert.equal(summary.invalidCount, 1)
    assert.ok(JSON.stringify(summary).includes('"productClassification":"raw_material"'))
  })
})

describe('net profit report', () => {
  const money = (key: string, value: bigint): ReportFigure => ({ key, label: key, unit: 'money', value })
  const production = (value: bigint) =>
    ['materials', 'wastage', 'extra', 'total'].map((k) => money(`memo.production_${k}`, value))
  const report = (value: bigint): CalculatedReport => ({
    type: 'net_operating_profit', period: monthPeriod('2026-12-01')!, calculationVersion: 2,
    figures: [money('profit.net_operating', 43000n), money('memo.pending_claims', 0n), ...production(value)],
    tables: [], provisionalMonths: [], untrackedMonths: [],
  } as unknown as CalculatedReport)
  const view = (value: bigint) => ({
    report: report(value), reference: null, kind: 'live', label: 'Live', warnings: [],
    capturedAt: '2026-12-23T10:00:00Z', approximateAt: null,
  } as unknown as StaffReport)

  it('leaves out only the four production lines for a trading shop, without touching the report', () => {
    const calculated = report(0n)
    const lines = digestLines(calculated)
    assert.deepEqual(visibleFigures(calculated, false).map((f) => f.key), ['profit.net_operating', 'memo.pending_claims'])
    assert.equal(calculated.figures.length, 6)
    assert.deepEqual(digestLines(calculated), lines)
  })

  it('keeps them for a manufacturing shop, and never hides an amount', () => {
    assert.equal(visibleFigures(report(0n), true).length, 6)
    assert.equal(visibleFigures(report(5n), false).length, 6)
  })

  it('has the same lines and note in the files as on the screen', () => {
    const scope = (hasManufacturing: boolean) => new Map(describeReport(view(0n), hasManufacturing)).get('Scope')!
    assert.match(scope(true), /Production costs/)
    assert.ok(!scope(false).includes('Production'))
    assert.ok(reportToCsv(view(0n), true).includes('memo.production_total'))
    assert.ok(!/production/i.test(reportToCsv(view(0n), false)))
    assert.ok(reportToCsv(view(0n), false).includes('profit.net_operating (INR),430.00'))
    const sheet = (hasManufacturing: boolean) =>
      XLSX.utils.sheet_to_csv(XLSX.read(reportToXlsx(view(0n), hasManufacturing), { type: 'array' }).Sheets.Report)
    assert.ok(sheet(true).includes('memo.production_total') && !/production/i.test(sheet(false)))
  })
})

describe('words for a trading shop', () => {
  it('say that manufacturing is optional and what turning it on means', () => {
    const page = read('src/pages/ProductionPage.tsx')
    assert.match(page, /businessModel !== 'manufacturing'\) return <ManufacturingOff \/>/)
    assert.match(page, /Manufacturing is optional/)
    const enable = read('src/components/inventory/EnableManufacturing.tsx')
    assert.match(enable, /Enable manufacturing \(optional\)/)
    assert.match(enable, /no button to turn this off again/)
    assert.match(read('src/pages/InventoryManagementPage.tsx'), /businessModel === 'trading' \? \(\s*<EnableManufacturing/)
  })
})
