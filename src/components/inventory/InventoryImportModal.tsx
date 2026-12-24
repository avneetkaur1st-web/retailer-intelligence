import { Check } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkBook } from 'xlsx'
import { SAMPLE_TALLY_IMPORT_CSV } from '../../data/inventoryData.ts'
import {
  MAX_IMPORT_BATCH_ROWS,
  type BatchImportItemPayload,
} from '../../services/inventoryService.ts'
import type {
  ColumnMapping,
  ExistingSkuPolicy,
  ImportCommitResult,
  ImportTargetField,
  InventoryItem,
} from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import {
  MAX_IMPORT_FILE_BYTES,
  optionalImportFields,
  REQUIRED_IMPORT_FIELDS,
  extractSheetHeadersAndRows,
  isSupportedSpreadsheetFile,
  readWorkbookFromCsvText,
  readWorkbookFromFile,
  suggestColumnMappingFor,
  validateImportedRows,
} from '../../utils/inventorySpreadsheet.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { Panel } from '../shared/Panel.tsx'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { SelectInput, type SelectOption } from '../ui/SelectInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

type ImportStep = 'upload' | 'map' | 'preview'

const POLICY_OPTIONS: readonly {
  readonly value: ExistingSkuPolicy
  readonly label: string
  readonly note: string
}[] = [
  { value: 'skip', label: 'Skip it', note: 'Keep what your shop has now' },
  { value: 'overwrite', label: 'Update it', note: 'Use the numbers from the sheet' },
]

const STEPS: readonly { readonly id: ImportStep; readonly label: string }[] = [
  { id: 'upload', label: 'Choose the file' },
  { id: 'map', label: 'Match the columns' },
  { id: 'preview', label: 'Check and import' },
]

const ROW_STATUS = {
  new: { label: 'New', variant: 'success' },
  update: { label: 'Update', variant: 'accent' },
  skip_existing: { label: 'Skipped', variant: 'neutral' },
  invalid: { label: 'Needs fixing', variant: 'error' },
} as const

export interface InventoryImportProps {
  existingItems: readonly InventoryItem[]
  businessModel?: 'trading' | 'manufacturing'
  onClose: () => void
  onConfirmImport: (
    itemsToCommit: readonly BatchImportItemPayload[],
    existingPolicy: ExistingSkuPolicy,
    clientSummary: ImportCommitResult,
    requestKey: string,
  ) => Promise<{ result: ImportCommitResult | null; error: string | null }>
}

const EMPTY_MAPPING: ColumnMapping = {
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

/** Bring in stock from a sheet, in three steps. Shown in place of the stock page. */
export function InventoryImport({
  existingItems,
  businessModel,
  onClose,
  onConfirmImport,
}: InventoryImportProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const [step, setStep] = useState<ImportStep>('upload')
  const [isDragging, setIsDragging] = useState(false)
  const [isParsing, setIsParsing] = useState(false)
  const [parseError, setParseError] = useState<string | null>(null)

  const [fileName, setFileName] = useState<string>('')
  const [workbook, setWorkbook] = useState<WorkBook | null>(null)
  const [sheetNames, setSheetNames] = useState<string[]>([])
  const [selectedSheet, setSelectedSheet] = useState<string>('')
  const [headers, setHeaders] = useState<string[]>([])
  const [rawRows, setRawRows] = useState<string[][]>([])
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING)
  const [existingPolicy, setExistingPolicy] = useState<ExistingSkuPolicy>('skip')
  const [isImporting, setIsImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [requestKeys] = useState(() => createRequestKeys())
  const isImportingRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Each step starts at the top, also for keyboards and screen readers.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
    headingRef.current?.scrollIntoView({ block: 'nearest' })
  }, [step])

  const resetState = () => {
    setStep('upload')
    setIsDragging(false)
    setIsParsing(false)
    setParseError(null)
    setFileName('')
    setWorkbook(null)
    setSheetNames([])
    setSelectedSheet('')
    setHeaders([])
    setRawRows([])
    setMapping(EMPTY_MAPPING)
    setExistingPolicy('skip')
    setIsImporting(false)
    setImportError(null)
    requestKeys.clear()
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleClose = () => {
    if (isImportingRef.current) return
    resetState()
    onClose()
  }

  const loadSheetData = (wb: WorkBook, sheet: string) => {
    const extracted = extractSheetHeadersAndRows(wb, sheet)
    if (extracted.headers.length === 0 || extracted.rows.length === 0) {
      setHeaders([])
      setRawRows([])
      setMapping(EMPTY_MAPPING)
      setParseError(
        `Worksheet "${sheet}" has no header and data rows. Select a sheet with at least 1 header row and 1 product row.`,
      )
      return false
    }

    setHeaders(extracted.headers)
    setRawRows(extracted.rows)
    setMapping(suggestColumnMappingFor(extracted.headers, businessModel))
    setParseError(null)
    return true
  }

  const handleFile = async (file: File) => {
    setParseError(null)

    if (!isSupportedSpreadsheetFile(file.name)) {
      setParseError(
        `Unsupported file "${file.name}". Please upload a .csv, .xlsx, or .xls spreadsheet.`,
      )
      return
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setParseError('File exceeds the 25 MB limit. Please upload a smaller sheet.')
      return
    }

    setIsParsing(true)
    try {
      const result = await readWorkbookFromFile(file)
      if (result.sheetNames.length === 0) {
        setParseError('No worksheets found inside this spreadsheet.')
        return
      }
      const firstSheet = result.sheetNames[0]
      setFileName(file.name)
      setWorkbook(result.workbook)
      setSheetNames(result.sheetNames)
      setSelectedSheet(firstSheet)
      loadSheetData(result.workbook, firstSheet)
    } catch {
      setParseError(
        `Could not read "${file.name}". Confirm it is a valid CSV, XLSX, or XLS file.`,
      )
    } finally {
      setIsParsing(false)
    }
  }

  const handleLoadSampleCsv = () => {
    setParseError(null)
    const result = readWorkbookFromCsvText(SAMPLE_TALLY_IMPORT_CSV)
    const firstSheet = result.sheetNames[0]
    setFileName('sample-tally-export-demo.csv')
    setWorkbook(result.workbook)
    setSheetNames(result.sheetNames)
    setSelectedSheet(firstSheet)
    loadSheetData(result.workbook, firstSheet)
  }

  const handleSheetChange = (nextSheet: string) => {
    setSelectedSheet(nextSheet)
    if (workbook) {
      loadSheetData(workbook, nextSheet)
    }
  }

  const handleMappingChange = (field: ImportTargetField, headerName: string) => {
    setMapping((prev) => ({
      ...prev,
      [field]: headerName,
    }))
  }

  const missingRequiredFields = useMemo(
    () => REQUIRED_IMPORT_FIELDS.filter(({ field }) => !mapping[field]),
    [mapping],
  )

  const duplicateMappedHeaders = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { field } of REQUIRED_IMPORT_FIELDS) {
      const col = mapping[field]
      if (col) {
        counts.set(col, (counts.get(col) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([col]) => col)
  }, [mapping])

  const canProceedToPreview =
    missingRequiredFields.length === 0 && duplicateMappedHeaders.length === 0

  const validationSummary = useMemo(() => {
    if (step === 'upload' || !canProceedToPreview) return null
    return validateImportedRows(
      headers,
      rawRows,
      mapping,
      existingItems,
      existingPolicy,
      businessModel,
    )
  }, [step, canProceedToPreview, headers, rawRows, mapping, existingItems, existingPolicy, businessModel])

  const headerSelectOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: '', label: 'Not in my sheet' },
      ...headers.map((h) => ({ value: h, label: h })),
    ],
    [headers],
  )

  const sheetSelectOptions: SelectOption<string>[] = useMemo(
    () => sheetNames.map((name) => ({ value: name, label: name })),
    [sheetNames],
  )

  const importableCount = validationSummary
    ? validationSummary.newCount + validationSummary.updateCount
    : 0
  const exceedsBatchLimit = importableCount > MAX_IMPORT_BATCH_ROWS

  const handleConfirm = async () => {
    if (
      !validationSummary ||
      importableCount === 0 ||
      exceedsBatchLimit ||
      isImportingRef.current
    ) {
      return
    }

    const itemsToCommit: BatchImportItemPayload[] = []
    for (const row of validationSummary.rows) {
      if (!row.item) continue
      if (row.status === 'new' || row.status === 'update') {
        itemsToCommit.push({
          ...row.item,
          hasExplicitUnsoldDays: row.hasExplicitUnsoldDays,
        })
      }
    }

    if (itemsToCommit.length === 0) return

    isImportingRef.current = true
    setIsImporting(true)
    setImportError(null)

    try {
      const response = await onConfirmImport(
        itemsToCommit,
        existingPolicy,
        {
          addedCount: validationSummary.newCount,
          updatedCount: validationSummary.updateCount,
          skippedCount: validationSummary.skippedExistingCount,
          invalidCount: validationSummary.invalidCount,
        },
        requestKeys.keyFor([itemsToCommit, existingPolicy]),
      )

      if (!isMountedRef.current) return
      if (response.error) {
        setImportError(response.error)
        return
      }

      resetState()
    } finally {
      isImportingRef.current = false
      if (isMountedRef.current) {
        setIsImporting(false)
      }
    }
  }

  const stepIndex = STEPS.findIndex((item) => item.id === step)
  const firstRowValue = (header: string) => {
    const index = headers.indexOf(header)
    return index === -1 ? '' : (rawRows[0]?.[index] ?? '')
  }

  const mappingRow = (
    { field, label }: { readonly field: ImportTargetField; readonly label: string },
    isRequired: boolean,
  ) => (
    <li
      key={field}
      className="py-3 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] items-center gap-x-gutter-md gap-y-gutter-xs"
    >
      <span className="min-w-0 font-title text-title-sm text-on-surface break-words">
        {label}
        {isRequired ? null : (
          <span className="block font-body text-body-sm font-normal text-on-surface-variant">
            Optional
          </span>
        )}
      </span>
      <SelectInput
        label={`Column for ${label}`}
        hideLabel
        options={headerSelectOptions}
        value={mapping[field]}
        aria-invalid={isRequired && !mapping[field] ? true : undefined}
        onChange={(val) => handleMappingChange(field, val)}
      />
      <span className="min-w-0 font-body text-body-md text-on-surface-variant break-words">
        {mapping[field] ? (
          <>
            <span className="sm:sr-only">First row: </span>
            {firstRowValue(mapping[field]) || 'Empty'}
          </>
        ) : isRequired ? (
          <span className="text-error">Choose a column</span>
        ) : null}
      </span>
    </li>
  )

  const summary = validationSummary
  const side = (
    <div className="min-w-0 flex flex-col gap-gutter-md">
      <section
        aria-label="Import summary"
        className="rounded-xl bg-pink text-chocolate p-gutter-md sm:p-gutter-lg"
      >
        {summary ? (
          <>
            <p className="font-headline text-[56px] leading-none font-extrabold tabular-nums break-words">
              {importableCount.toLocaleString('en-IN')}
            </p>
            <p className="pt-gutter-xs font-label text-label-lg">
              {importableCount === 1 ? 'product' : 'products'} ready to come in
            </p>
            <dl className="mt-gutter-md pt-gutter-sm border-t border-chocolate/35 grid grid-cols-2 gap-gutter-sm font-body text-body-md">
              {[
                ['New', summary.newCount],
                ['Updates', summary.updateCount],
                ['Already here, skipped', summary.skippedExistingCount],
                ['Need fixing, left out', summary.invalidCount],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd className="font-title text-title-lg font-extrabold tabular-nums">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p className="font-label text-label-lg">
            Match every required column to its own column in your sheet to see how
            many products are ready.
          </p>
        )}
      </section>

      <fieldset
        disabled={isImporting}
        className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg"
      >
        <legend className="float-left w-full pb-gutter-sm font-title text-title-lg font-extrabold text-on-surface">
          If a product is already here
        </legend>
        <div className="clear-both flex flex-col gap-gutter-sm">
          {POLICY_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={`rounded-lg px-gutter-md py-gutter-sm text-chocolate cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-chocolate ${
                existingPolicy === option.value ? 'bg-golden' : 'bg-peach'
              }`}
            >
              <input
                type="radio"
                name="existing-sku-policy"
                value={option.value}
                checked={existingPolicy === option.value}
                onChange={() => setExistingPolicy(option.value)}
                className="sr-only"
              />
              <span className="block font-label text-label-lg font-bold">{option.label}</span>
              <span className="block font-body text-body-md">{option.note}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {step === 'map' ? (
        <>
          <Button
            size="lg"
            fullWidth
            disabled={!canProceedToPreview}
            onClick={() => setStep('preview')}
          >
            Check before importing
          </Button>
          <Button variant="secondary" fullWidth onClick={() => setStep('upload')}>
            Back to the file
          </Button>
        </>
      ) : (
        <>
          {importError ? <StatusBanner tone="error" description={importError} /> : null}
          <Button
            size="lg"
            fullWidth
            isLoading={isImporting}
            loadingText="Importing…"
            disabled={importableCount === 0 || exceedsBatchLimit}
            onClick={() => {
              void handleConfirm()
            }}
          >
            Import {importableCount} {importableCount === 1 ? 'product' : 'products'}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            disabled={isImporting}
            onClick={() => {
              setImportError(null)
              setStep('map')
            }}
          >
            Back to the columns
          </Button>
        </>
      )}
    </div>
  )

  return (
    <section aria-label="Import stock" className="min-w-0 flex flex-col gap-gutter-md">
      <header className="flex items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="scroll-mt-24 font-headline text-headline-lg-mobile text-on-surface focus:outline-none"
          >
            Import stock
          </h2>
          <p className="font-body text-body-md text-on-surface-variant break-words">
            {fileName
              ? `${fileName}${selectedSheet ? `, ${selectedSheet}` : ''}`
              : 'From an Excel or CSV sheet. The file is read on this device.'}
          </p>
        </div>
        <Button variant="secondary" disabled={isImporting} onClick={handleClose}>
          Cancel
        </Button>
      </header>

      <ol aria-label="Import steps" className="grid grid-cols-3 gap-gutter-xs sm:gap-gutter-sm">
        {STEPS.map((item, index) => {
          const isDone = index < stepIndex
          const isCurrent = index === stepIndex
          return (
            <li
              key={item.id}
              aria-current={isCurrent ? 'step' : undefined}
              className={`min-w-0 rounded-xl px-gutter-sm py-gutter-sm sm:px-gutter-lg sm:py-3 flex flex-col sm:flex-row sm:items-center gap-x-gutter-md text-chocolate ${
                isDone ? 'bg-pink' : isCurrent ? 'bg-golden' : 'bg-surface-container'
              }`}
            >
              <span className="h-7 flex items-center font-headline text-title-lg font-extrabold tabular-nums">
                {isDone ? <Check className="w-5 h-5" strokeWidth={3} aria-label="Done" /> : index + 1}
              </span>
              <span className="font-label text-label-sm sm:text-label-lg">{item.label}</span>
            </li>
          )
        })}
      </ol>

      {parseError ? <StatusBanner tone="error" description={parseError} /> : null}

      {step === 'upload' ? (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)] items-start gap-gutter-md">
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setIsDragging(true)
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setIsDragging(false)
              const droppedFile = e.dataTransfer.files[0]
              if (droppedFile) {
                void handleFile(droppedFile)
              }
            }}
            className={`rounded-xl border-2 border-dashed p-gutter-lg sm:p-gutter-xl flex flex-col items-start gap-gutter-md transition-colors duration-state-change ease-state-change ${
              isDragging
                ? 'border-chocolate bg-accent-container'
                : 'border-outline bg-surface-container'
            }`}
          >
            <div>
              <h3 className="font-headline text-headline-sm font-extrabold text-on-surface">
                Drop your stock sheet here
              </h3>
              <p className="pt-gutter-xs font-body text-body-md text-on-surface-variant">
                CSV, XLSX or XLS, up to 25 MB. Sheets from Tally and Marg work, and
                so do your own column names.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              aria-label="Choose spreadsheet file"
              tabIndex={-1}
              className="sr-only"
              onChange={(e) => {
                const selectedFile = e.target.files?.[0]
                if (selectedFile) {
                  void handleFile(selectedFile)
                }
              }}
            />
            <div className="flex flex-wrap gap-gutter-sm">
              <Button
                variant={workbook ? 'secondary' : 'primary'}
                isLoading={isParsing}
                loadingText="Reading…"
                onClick={() => fileInputRef.current?.click()}
              >
                {workbook ? 'Choose another file' : 'Choose a file'}
              </Button>
              <Button variant="secondary" onClick={handleLoadSampleCsv}>
                Try a sample sheet
              </Button>
            </div>
          </div>

          <Panel title={workbook ? 'Your file' : 'What the sheet needs'}>
            {workbook ? (
              <div className="pt-gutter-md flex flex-col gap-gutter-md">
                <p className="font-body text-body-md text-on-surface break-words">
                  {fileName}
                  {parseError ? null : (
                    <span className="block text-on-surface-variant tabular-nums">
                      {rawRows.length} {rawRows.length === 1 ? 'row' : 'rows'},{' '}
                      {headers.length} columns
                    </span>
                  )}
                </p>
                {sheetNames.length > 1 ? (
                  <SelectInput
                    label="Worksheet"
                    layout="stacked"
                    options={sheetSelectOptions}
                    value={selectedSheet}
                    onChange={handleSheetChange}
                  />
                ) : null}
                <Button
                  size="lg"
                  fullWidth
                  disabled={headers.length === 0 || rawRows.length === 0 || isParsing}
                  onClick={() => setStep('map')}
                >
                  Match the columns
                </Button>
              </div>
            ) : (
              <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
                One heading row, then one row for each product, with a column for:{' '}
                {REQUIRED_IMPORT_FIELDS.map(({ label }) => label).join(', ')}.
              </p>
            )}
          </Panel>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)] items-start gap-gutter-md">
          {step === 'map' ? (
            <Panel title="Which column is which?">
              {duplicateMappedHeaders.length > 0 ? (
                <StatusBanner
                  tone="warning"
                  className="mt-gutter-md"
                  description={`Each required field needs its own column. Used more than once: ${duplicateMappedHeaders.join(', ')}.`}
                />
              ) : null}
              <div
                aria-hidden="true"
                className="hidden sm:grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] gap-x-gutter-md py-gutter-sm font-body text-body-sm text-on-surface-variant"
              >
                <span>In your shop</span>
                <span>Column in your sheet</span>
                <span>First row reads</span>
              </div>
              <ul className="sm:border-t border-outline-variant divide-y divide-outline-variant">
                {REQUIRED_IMPORT_FIELDS.map((item) => mappingRow(item, true))}
                {optionalImportFields(businessModel).map((item) => mappingRow(item, false))}
              </ul>
            </Panel>
          ) : (
            <Panel title="Check the rows">
              {exceedsBatchLimit ? (
                <StatusBanner
                  tone="warning"
                  className="mt-gutter-md"
                  description={`${importableCount} products are too many for one import. Split the sheet into parts of ${MAX_IMPORT_BATCH_ROWS} or fewer.`}
                />
              ) : null}
              <ul
                aria-label="Rows in the sheet"
                tabIndex={0}
                className="divide-y divide-outline-variant max-h-[36rem] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {summary?.rows.map((row) => {
                  const status = ROW_STATUS[row.status]
                  return (
                    <li
                      key={`${row.rowNumber}-${row.rawSku}`}
                      className="py-3 pr-gutter-xs grid grid-cols-[minmax(0,1fr)_auto] gap-x-gutter-md gap-y-gutter-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-title text-title-sm text-on-surface break-words">
                          {row.rawProductName || 'No product name'}
                        </p>
                        <p className="font-body text-body-sm text-on-surface-variant break-words">
                          Row {row.rowNumber},{' '}
                          <span className="font-mono">{row.rawSku || 'no SKU'}</span>
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-gutter-xs">
                        <Badge variant={status.variant}>{status.label}</Badge>
                        {row.item ? (
                          <span className="font-body text-body-sm text-on-surface tabular-nums whitespace-nowrap">
                            {row.item.currentStock}, {formatInr(row.item.sellingPrice)}
                          </span>
                        ) : null}
                      </div>
                      {row.errors.length > 0 ? (
                        <p className="col-span-2 font-body text-body-sm text-error break-words">
                          {row.errors.join(', ')}
                        </p>
                      ) : null}
                      {row.warnings.length > 0 ? (
                        <p className="col-span-2 font-body text-body-sm text-warning break-words">
                          {row.warnings.join(', ')}
                        </p>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </Panel>
          )}
          {side}
        </div>
      )}
    </section>
  )
}
