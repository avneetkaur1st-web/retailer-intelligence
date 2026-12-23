import { AlertCircle, CheckCircle2, CloudUpload, FileSpreadsheet } from 'lucide-react'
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
  OPTIONAL_IMPORT_FIELDS,
  REQUIRED_IMPORT_FIELDS,
  extractSheetHeadersAndRows,
  isSupportedSpreadsheetFile,
  readWorkbookFromCsvText,
  readWorkbookFromFile,
  suggestColumnMapping,
  validateImportedRows,
} from '../../utils/inventorySpreadsheet.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { SegmentedToggle, type SegmentedOption } from '../ui/SegmentedToggle.tsx'
import { SelectInput, type SelectOption } from '../ui/SelectInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

type ImportStep = 'upload' | 'map' | 'preview'

const POLICY_OPTIONS: readonly SegmentedOption<ExistingSkuPolicy>[] = [
  { value: 'skip', label: 'Skip Existing SKUs' },
  { value: 'overwrite', label: 'Update Existing SKUs' },
]

export interface InventoryImportModalProps {
  isOpen: boolean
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

export function InventoryImportModal({
  isOpen,
  existingItems,
  businessModel,
  onClose,
  onConfirmImport,
}: InventoryImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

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
    setMapping(suggestColumnMapping(extracted.headers))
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
    if (step !== 'preview') return null
    return validateImportedRows(
      headers,
      rawRows,
      mapping,
      existingItems,
      existingPolicy,
      businessModel,
    )
  }, [step, headers, rawRows, mapping, existingItems, existingPolicy, businessModel])

  const headerSelectOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: '', label: '— Not mapped —' },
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

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Import Inventory Spreadsheet"
      subtitle="Supports .csv, .xlsx, and .xls files (parsed locally in browser)"
      icon={<FileSpreadsheet className="w-5 h-5" />}
      size="xl"
      borderTone="highlighted"
      closeLabel="Close inventory import dialog"
      footer={
        <>
          {step === 'upload' ? (
            <>
              <Button variant="secondary" size="md" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={!workbook || headers.length === 0 || rawRows.length === 0 || isParsing}
                onClick={() => setStep('map')}
              >
                Next: Map Columns
              </Button>
            </>
          ) : step === 'map' ? (
            <>
              <Button
                variant="secondary"
                size="md"
                onClick={() => setStep('upload')}
              >
                Back
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={!canProceedToPreview}
                onClick={() => setStep('preview')}
              >
                Preview & Validate
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                size="md"
                disabled={isImporting}
                onClick={() => {
                  setImportError(null)
                  setStep('map')
                }}
              >
                Back to Mapping
              </Button>
              <Button
                variant="primary"
                size="md"
                isLoading={isImporting}
                loadingText="Importing to Supabase..."
                disabled={importableCount === 0 || exceedsBatchLimit}
                onClick={() => {
                  void handleConfirm()
                }}
              >
                Confirm Import ({importableCount})
              </Button>
            </>
          )}
        </>
      }
    >
      {/* 3-Step Indicator */}
      <ol
        aria-label="Import steps"
        className="grid grid-cols-3 gap-gutter-xs rounded bg-surface-container-low border border-outline-variant p-gutter-xs"
      >
        {(
          [
            { id: 'upload', label: '1. Select File' },
            { id: 'map', label: '2. Map Columns' },
            { id: 'preview', label: '3. Preview & Confirm' },
          ] as const
        ).map((item) => {
          const isCurrent = step === item.id
          return (
            <li
              key={item.id}
              aria-current={isCurrent ? 'step' : undefined}
              className={`px-gutter-sm py-gutter-xs rounded text-center font-label text-label-sm ${
                isCurrent
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant'
              }`}
            >
              {item.label}
            </li>
          )
        })}
      </ol>

      {parseError ? (
        <StatusBanner
          tone="error"
          icon={<AlertCircle className="w-4 h-4" />}
          description={parseError}
        />
      ) : null}

      {step === 'upload' ? (
        <div className="flex flex-col gap-gutter-md">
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
            className={`rounded-md border border-dashed p-gutter-xl text-center flex flex-col items-center gap-gutter-sm transition-colors duration-state-change ease-state-change ${
              isDragging
                ? 'border-accent bg-accent-container/20'
                : 'border-accent/60 bg-surface-container-low'
            }`}
          >
            <CloudUpload className="w-9 h-9 text-accent" aria-hidden="true" />
            <p className="font-body text-body-md text-on-surface">
              Drop your <span className="font-mono text-mono-md">.csv</span>,{' '}
              <span className="font-mono text-mono-md">.xlsx</span>, or{' '}
              <span className="font-mono text-mono-md">.xls</span> stock sheet here
            </p>
            <p className="font-label text-label-sm text-on-surface-variant">
              Max file size 25 MB • Supports Tally, Marg ERP, and custom headers
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              aria-label="Choose spreadsheet file"
              className="sr-only"
              onChange={(e) => {
                const selectedFile = e.target.files?.[0]
                if (selectedFile) {
                  void handleFile(selectedFile)
                }
              }}
            />

            <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
              <Button
                variant="secondary"
                size="sm"
                isLoading={isParsing}
                loadingText="Parsing..."
                onClick={() => fileInputRef.current?.click()}
              >
                Browse Spreadsheet
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleLoadSampleCsv}
              >
                Load Sample Tally CSV (Demo)
              </Button>
            </div>
          </div>

          {workbook && !parseError ? (
            <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <CheckCircle2
                    className="w-4 h-4 text-success shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-body text-body-md text-on-surface truncate">
                    {fileName}
                  </span>
                </div>
                <Badge variant="accent">
                  {rawRows.length} data {rawRows.length === 1 ? 'row' : 'rows'} •{' '}
                  {headers.length} columns
                </Badge>
              </div>

              {sheetNames.length > 1 ? (
                <SelectInput
                  label="Worksheet"
                  options={sheetSelectOptions}
                  value={selectedSheet}
                  onChange={handleSheetChange}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 'map' ? (
        <div className="flex flex-col gap-gutter-md">
          <p className="font-body text-body-md text-on-surface-variant">
            Match your spreadsheet columns from{' '}
            <span className="text-on-surface font-medium">{fileName}</span> to the
            inventory fields below.
          </p>

          {duplicateMappedHeaders.length > 0 ? (
            <StatusBanner
              tone="warning"
              description={`Each required field needs a distinct spreadsheet column. Duplicate mapping: ${duplicateMappedHeaders.join(', ')}.`}
            />
          ) : null}

          <div className="flex flex-col gap-gutter-sm">
            <span className="font-label text-label-sm text-accent uppercase">
              Required Fields
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              {REQUIRED_IMPORT_FIELDS.map(({ field, label }) => (
                <div
                  key={field}
                  className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs"
                >
                  <SelectInput
                    label={`${label} *`}
                    layout="stacked"
                    options={headerSelectOptions}
                    value={mapping[field]}
                    onChange={(val) => handleMappingChange(field, val)}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            <span className="font-label text-label-sm text-on-surface-variant uppercase">
              Optional Fields
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
              {OPTIONAL_IMPORT_FIELDS.map(({ field, label }) => (
                <div
                  key={field}
                  className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs"
                >
                  <SelectInput
                    label={label}
                    layout="stacked"
                    options={headerSelectOptions}
                    value={mapping[field]}
                    onChange={(val) => handleMappingChange(field, val)}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {step === 'preview' && validationSummary ? (
        <div className="flex flex-col gap-gutter-md">
          {importError ? (
            <StatusBanner
              tone="error"
              icon={<AlertCircle className="w-4 h-4 text-error" />}
              description={importError}
            />
          ) : null}

          {exceedsBatchLimit ? (
            <StatusBanner
              tone="warning"
              icon={<AlertCircle className="w-4 h-4 text-warning" />}
              description={`This file has ${importableCount} importable rows, which exceeds the ${MAX_IMPORT_BATCH_ROWS}-row limit per Supabase batch transaction. Split the file into batches of ${MAX_IMPORT_BATCH_ROWS} or fewer rows.`}
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-sm text-on-surface-variant">
              When an imported SKU already exists in inventory:
            </span>
            <SegmentedToggle
              options={POLICY_OPTIONS}
              value={existingPolicy}
              onChange={setExistingPolicy}
              ariaLabel="Existing SKU conflict policy"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm">
            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                New SKUs
              </span>
              <span className="font-headline text-headline-md text-success tabular-nums">
                {validationSummary.newCount}
              </span>
            </div>
            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Updates
              </span>
              <span className="font-headline text-headline-md text-accent tabular-nums">
                {validationSummary.updateCount}
              </span>
            </div>
            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Skipped Existing
              </span>
              <span className="font-headline text-headline-md text-warning tabular-nums">
                {validationSummary.skippedExistingCount}
              </span>
            </div>
            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Invalid / Dupes
              </span>
              <span className="font-headline text-headline-md text-error tabular-nums">
                {validationSummary.invalidCount}
              </span>
            </div>
          </div>

          <div className="w-full max-h-60 overflow-auto rounded-md bg-surface-container-low border border-outline-variant">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline-variant bg-surface-container">
                  <th className="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant whitespace-nowrap">
                    Row
                  </th>
                  <th className="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant whitespace-nowrap">
                    SKU & Product
                  </th>
                  <th className="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant whitespace-nowrap text-right">
                    Qty / Price
                  </th>
                  <th className="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant whitespace-nowrap">
                    Status & Notes
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {validationSummary.rows.map((row) => {
                  const statusBadge =
                    row.status === 'new' ? (
                      <Badge variant="success">New</Badge>
                    ) : row.status === 'update' ? (
                      <Badge variant="accent">Update</Badge>
                    ) : row.status === 'skip_existing' ? (
                      <Badge variant="warning">Skipped</Badge>
                    ) : (
                      <Badge variant="error">Invalid</Badge>
                    )

                  return (
                    <tr key={`${row.rowNumber}-${row.rawSku}`}>
                      <td className="px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface-variant tabular-nums align-top">
                        #{row.rowNumber}
                      </td>
                      <td className="px-gutter-sm py-gutter-xs align-top">
                        <span className="font-mono text-mono-md text-accent block">
                          {row.rawSku || '—'}
                        </span>
                        <span className="font-body text-body-md text-on-surface">
                          {row.rawProductName || 'Missing product name'}
                        </span>
                      </td>
                      <td className="px-gutter-sm py-gutter-xs text-right font-body text-body-md text-on-surface tabular-nums whitespace-nowrap align-top">
                        {row.item
                          ? `${row.item.currentStock} • ${formatInr(row.item.sellingPrice)}`
                          : '—'}
                      </td>
                      <td className="px-gutter-sm py-gutter-xs align-top">
                        <div className="flex flex-col gap-gutter-xs items-start">
                          {statusBadge}
                          {row.errors.length > 0 ? (
                            <span className="font-label text-label-sm text-error">
                              {row.errors.join(' • ')}
                            </span>
                          ) : null}
                          {row.warnings.length > 0 ? (
                            <span className="font-label text-label-sm text-warning">
                              {row.warnings.join(' • ')}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
