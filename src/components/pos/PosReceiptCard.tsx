import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Printer,
  RefreshCw,
} from 'lucide-react'
import type { BusinessRecord } from '../../types/business.ts'
import type { RecordSaleResult } from '../../types/sales.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { quantityText } from '../../utils/posCart.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import {
  computeReceiptFinancials,
  extractReceiptBusinessInfo,
  type PosReceiptDetailState,
} from './posReceipt.ts'

export interface PosReceiptCardProps {
  readonly receipt: RecordSaleResult
  readonly refreshWarning: string | null
  readonly business: BusinessRecord | null
  readonly detailState: PosReceiptDetailState
  readonly onRetryDetail: () => void
  readonly onDismissReceipt: () => void
}

const PAYMENT_METHOD_LABELS = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'Credit (Khata)',
} as const

function formatReceiptTimestamp(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function PosReceiptCard({
  receipt,
  refreshWarning,
  business,
  detailState,
  onRetryDetail,
  onDismissReceipt,
}: PosReceiptCardProps) {
  const sale = detailState.status === 'loaded' ? detailState.sale : null
  const items = detailState.status === 'loaded' ? detailState.items : []
  const invoiceNumber = sale ? sale.invoiceNumber : receipt.invoiceNumber
  const createdAt = sale ? sale.createdAt : receipt.createdAt
  const paymentMethod = sale ? sale.paymentMethod : receipt.paymentMethod
  const paymentStatus = sale ? sale.paymentStatus : receipt.paymentStatus
  const lineCount = sale ? sale.lineCount : receipt.lineCount

  const financials = computeReceiptFinancials(receipt, sale)
  const businessInfo = extractReceiptBusinessInfo(business)

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print()
    }
  }

  return (
    <section
      aria-label={`Invoice ${invoiceNumber}`}
      className="flex flex-col gap-gutter-md"
    >
      <div className="pos-receipt-printable rounded-md bg-surface-container-low border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div className="pos-print-hidden print:hidden flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline-variant">
          <div className="flex items-center gap-gutter-sm text-success">
            <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="font-title text-title-md text-on-surface">
              {receipt.replayed
                ? 'Sale Confirmed (Already Recorded Earlier)'
                : 'Sale Confirmed'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Printer className="w-4 h-4" />}
              onClick={handlePrint}
            >
              Print Receipt
            </Button>
            <Button variant="primary" size="sm" onClick={onDismissReceipt}>
              Start New Sale
            </Button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-md pb-gutter-md border-b border-outline-variant">
          <div className="flex flex-col gap-gutter-xs min-w-0">
            <p className="font-label text-label-sm uppercase tracking-wider text-accent">
              RETAIL INVOICE
            </p>
            <h3 className="font-headline text-headline-md text-on-surface font-mono tracking-tight">
              {invoiceNumber}
            </h3>
            <p className="font-body text-body-sm text-on-surface-variant">
              Date &amp; Time: {formatReceiptTimestamp(createdAt)}
            </p>
          </div>

          <div className="flex flex-col sm:items-end gap-gutter-xs min-w-0">
            {businessInfo ? (
              <>
                <p className="font-title text-title-md text-on-surface sm:text-right break-words">
                  {businessInfo.storeName}
                </p>
                {businessInfo.legalName ? (
                  <p className="font-body text-body-sm text-on-surface-variant sm:text-right break-words">
                    {businessInfo.legalName}
                  </p>
                ) : null}
                {businessInfo.location ? (
                  <p className="font-body text-body-sm text-on-surface-variant sm:text-right">
                    {businessInfo.location}
                  </p>
                ) : null}
                {businessInfo.contactPhone || businessInfo.contactEmail ? (
                  <p className="font-body text-body-sm text-on-surface-variant sm:text-right break-words">
                    {[businessInfo.contactPhone, businessInfo.contactEmail]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm sm:p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              Payment Details
            </span>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-title text-title-md text-on-surface">
                {PAYMENT_METHOD_LABELS[paymentMethod]}
              </span>
              <Badge
                variant={
                  financials.isUnpaid || financials.isCredit
                    ? 'warning'
                    : 'success'
                }
              >
                {financials.isUnpaid ? 'Unpaid (Credit / Khata)' : 'Paid'}
              </Badge>
            </div>
            {financials.isCredit || financials.isUnpaid ? (
              <p className="font-body text-body-sm text-warning">
                Credit (Khata) sale — payment pending from customer.
              </p>
            ) : (
              <p className="font-body text-body-sm text-on-surface-variant">
                Settled in full at counter.
              </p>
            )}
          </div>

          <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm sm:p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              Customer &amp; Notes
            </span>
            {sale ? (
              sale.customerName || sale.customerPhone || sale.note ? (
                <div className="flex flex-col gap-0.5 text-body-sm text-on-surface">
                  {sale.customerName ? (
                    <p className="font-medium break-words">
                      {sale.customerName}
                    </p>
                  ) : null}
                  {sale.customerPhone ? (
                    <p className="font-mono text-on-surface-variant">
                      {sale.customerPhone}
                    </p>
                  ) : null}
                  {sale.note ? (
                    <p className="text-on-surface-variant break-words">
                      Note: {sale.note}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="font-body text-body-sm text-on-surface-variant">
                  Walk-in customer
                </p>
              )
            ) : (
              <p className="font-body text-body-sm text-on-surface-variant">
                {detailState.status === 'loading'
                  ? 'Loading customer details...'
                  : `${lineCount} ${lineCount === 1 ? 'item' : 'items'} recorded`}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between gap-gutter-sm">
            <h4 className="font-title text-title-md text-on-surface">
              Itemized Breakdown
            </h4>
            <span className="font-label text-label-sm text-on-surface-variant">
              {lineCount} {lineCount === 1 ? 'line' : 'lines'}
            </span>
          </div>

          {detailState.status === 'loading' || detailState.status === 'idle' ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded bg-surface-container border border-outline-variant p-gutter-md flex items-center gap-gutter-sm text-on-surface-variant"
            >
              <Loader2
                className="w-4 h-4 animate-spin text-accent shrink-0"
                aria-hidden="true"
              />
              <span className="font-body text-body-sm">
                Loading authoritative invoice line items...
              </span>
            </div>
          ) : detailState.status === 'error' ? (
            <div className="pos-print-hidden print:hidden">
              <StatusBanner
                tone="warning"
                icon={<AlertTriangle className="w-5 h-5" />}
                title="Line Items Unavailable"
                description={`${detailState.errorMessage} Your sale (${invoiceNumber}) is confirmed above.`}
                actions={
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={onRetryDetail}
                  >
                    Retry Invoice Details
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-outline-variant">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-container border-b border-outline-variant font-label text-label-sm text-on-surface-variant">
                    <th scope="col" className="py-2 px-3">
                      #
                    </th>
                    <th scope="col" className="py-2 px-3">
                      Item
                    </th>
                    <th scope="col" className="py-2 px-3 text-right">
                      Qty
                    </th>
                    <th scope="col" className="py-2 px-3 text-right">
                      Unit Price
                    </th>
                    <th scope="col" className="py-2 px-3 text-right">
                      Line Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant bg-surface-container-low text-body-sm">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 px-3 font-mono text-on-surface-variant">
                        {item.lineNumber}
                      </td>
                      <td className="py-2 px-3">
                        <p className="font-medium text-on-surface break-words">
                          {item.productNameSnapshot}
                        </p>
                        <p className="font-mono text-label-sm text-on-surface-variant">
                          {item.skuSnapshot}
                        </p>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface whitespace-nowrap">
                        {quantityText(item.quantityMilli)}{' '}
                        <span className="font-label text-label-sm text-on-surface-variant">
                          {item.unitLabelSnapshot}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface whitespace-nowrap">
                        {formatPaiseInr(item.unitPricePaise, {
                          fixedDecimals: true,
                        })}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface font-medium whitespace-nowrap">
                        {formatPaiseInr(item.lineTotalPaise, {
                          fixedDecimals: true,
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs sm:ml-auto sm:min-w-72">
          <div className="flex items-center justify-between gap-gutter-md">
            <span className="font-label text-label-md text-on-surface-variant">
              Invoice Total
            </span>
            <span className="font-mono tabular-nums text-title-md text-on-surface font-semibold">
              {formatPaiseInr(financials.totalPaise, { fixedDecimals: true })}
            </span>
          </div>

          <div className="flex items-center justify-between gap-gutter-md">
            <span className="font-label text-label-md text-on-surface-variant">
              Amount Paid ({PAYMENT_METHOD_LABELS[paymentMethod]})
            </span>
            <span className="font-mono tabular-nums text-body-md text-on-surface">
              {formatPaiseInr(financials.amountPaidPaise, {
                fixedDecimals: true,
              })}
            </span>
          </div>

          {financials.outstandingPaise > 0n ||
          financials.isCredit ||
          financials.isUnpaid ? (
            <div className="flex items-center justify-between gap-gutter-md pt-gutter-xs border-t border-outline-variant">
              <span className="font-title text-title-md text-warning">
                Balance Due (Khata)
              </span>
              <span className="font-mono tabular-nums text-title-lg text-warning font-semibold">
                {formatPaiseInr(financials.outstandingPaise, {
                  fixedDecimals: true,
                })}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-gutter-md pt-gutter-xs border-t border-outline-variant">
              <span className="font-label text-label-md text-on-surface-variant">
                Payment Status
              </span>
              <span className="font-label text-label-md text-success">
                {paymentStatus === 'paid' ? 'Paid in Full' : 'Recorded'}
              </span>
            </div>
          )}
        </div>
      </div>

      {financials.retailerCostPaise !== null &&
      financials.retailerProfitPaise !== null ? (
        <div
          aria-label="Retailer margin summary"
          className="pos-print-hidden print:hidden rounded bg-surface-container border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-md"
        >
          <span className="font-label text-label-sm text-on-surface-variant">
            Retailer Summary (hidden on printed customer receipt)
          </span>
          <div className="flex flex-wrap items-center gap-gutter-lg text-body-sm">
            <span>
              <span className="text-on-surface-variant mr-1.5">Total Cost:</span>
              <span className="font-mono tabular-nums text-on-surface">
                {formatPaiseInr(financials.retailerCostPaise, {
                  fixedDecimals: true,
                })}
              </span>
            </span>
            <span>
              <span className="text-on-surface-variant mr-1.5">
                Gross Profit:
              </span>
              <span
                className={`font-mono tabular-nums font-medium ${
                  financials.retailerProfitPaise >= 0n
                    ? 'text-success'
                    : 'text-error'
                }`}
              >
                {formatPaiseInr(financials.retailerProfitPaise, {
                  fixedDecimals: true,
                })}
              </span>
            </span>
          </div>
        </div>
      ) : null}

      {refreshWarning ? (
        <div className="pos-print-hidden print:hidden">
          <StatusBanner
            tone="warning"
            icon={<AlertTriangle className="w-5 h-5" />}
            description={refreshWarning}
            announce
          />
        </div>
      ) : null}
    </section>
  )
}
