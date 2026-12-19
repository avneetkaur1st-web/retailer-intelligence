import { Loader2, ReceiptText, RefreshCw } from 'lucide-react'
import type { SaleDetailView } from '../../hooks/useSalesHistory.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { quantityText } from '../../utils/posCart.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import {
  PAYMENT_METHOD_LABELS,
  computeSaleBalanceDuePaise,
  formatSaleTimestamp,
} from './salesHistoryHelpers.ts'

export interface SaleDetailModalProps {
  readonly detail: SaleDetailView
  readonly onRetry: (saleId: string) => void
  readonly onClose: () => void
}

export function SaleDetailModal({
  detail,
  onRetry,
  onClose,
}: SaleDetailModalProps) {
  const isOpen = detail.status !== 'closed'
  const title =
    detail.status === 'loaded' ? detail.sale.invoiceNumber : 'Sale Invoice Details'
  const subtitle =
    detail.status === 'loaded'
      ? `Recorded ${formatSaleTimestamp(detail.sale.createdAt)}`
      : undefined

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      eyebrow="SALE RECORD SNAPSHOT"
      title={title}
      subtitle={subtitle}
      icon={<ReceiptText className="w-5 h-5" />}
      size="xl"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {detail.status === 'loading' ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded bg-surface-container-low border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading invoice details...
          </span>
        </div>
      ) : detail.status === 'error' ? (
        <StatusBanner
          tone="error"
          title="Could Not Load Sale Details"
          description={detail.message}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => onRetry(detail.saleId)}
            >
              Try Again
            </Button>
          }
        />
      ) : detail.status === 'loaded' ? (
        <div className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                Payment
              </span>
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="font-title text-title-md text-on-surface">
                  {PAYMENT_METHOD_LABELS[detail.sale.paymentMethod]}
                </span>
                <Badge
                  variant={
                    detail.sale.paymentStatus === 'unpaid'
                      ? 'warning'
                      : 'success'
                  }
                >
                  {detail.sale.paymentStatus === 'unpaid'
                    ? 'Unpaid (Khata)'
                    : 'Paid'}
                </Badge>
              </div>
              {detail.sale.paymentStatus === 'unpaid' ? (
                <p className="font-body text-body-sm text-warning">
                  Khata credit sale — payment pending.
                </p>
              ) : (
                <p className="font-body text-body-sm text-on-surface-variant">
                  Paid in full at checkout.
                </p>
              )}
            </div>

            <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                Customer &amp; Notes
              </span>
              <p className="font-title text-title-md text-on-surface break-words">
                {detail.sale.customerName ?? 'Walk-in customer'}
              </p>
              {detail.sale.customerPhone ? (
                <p className="font-mono text-body-sm text-on-surface-variant">
                  {detail.sale.customerPhone}
                </p>
              ) : null}
              {detail.sale.note ? (
                <p className="font-body text-body-sm text-on-surface-variant break-words">
                  Note: {detail.sale.note}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <h3 className="font-title text-title-md text-on-surface">
                Line Items
              </h3>
              <span className="font-label text-label-sm text-on-surface-variant">
                {detail.items.length}{' '}
                {detail.items.length === 1 ? 'item' : 'items'}
              </span>
            </div>

            <div className="overflow-x-auto rounded border border-outline-variant">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-container-low border-b border-outline-variant font-label text-label-sm text-on-surface-variant">
                    <th scope="col" className="py-2 px-3">
                      #
                    </th>
                    <th scope="col" className="py-2 px-3">
                      Product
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
                <tbody className="divide-y divide-outline-variant bg-surface-container text-body-sm">
                  {detail.items.map((item) => (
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
          </div>

          <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-md">
              <span className="font-label text-label-md text-on-surface-variant">
                Invoice Total
              </span>
              <span className="font-mono tabular-nums text-title-md text-on-surface font-semibold">
                {formatPaiseInr(detail.sale.totalPaise, {
                  fixedDecimals: true,
                })}
              </span>
            </div>
            <div className="flex items-center justify-between gap-gutter-md">
              <span className="font-label text-label-md text-on-surface-variant">
                Amount Paid
              </span>
              <span className="font-mono tabular-nums text-body-md text-on-surface">
                {formatPaiseInr(detail.sale.amountPaidPaise, {
                  fixedDecimals: true,
                })}
              </span>
            </div>
            {detail.sale.paymentStatus === 'unpaid' ||
            computeSaleBalanceDuePaise(detail.sale) > 0n ? (
              <div className="flex items-center justify-between gap-gutter-md pt-gutter-xs border-t border-outline-variant">
                <span className="font-title text-title-md text-warning">
                  Balance Due (Khata)
                </span>
                <span className="font-mono tabular-nums text-title-md text-warning font-semibold">
                  {formatPaiseInr(computeSaleBalanceDuePaise(detail.sale), {
                    fixedDecimals: true,
                  })}
                </span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs border-t border-outline-variant text-body-sm">
              <span className="text-on-surface-variant">
                Verified Sale Cost:{' '}
                <span className="font-mono tabular-nums text-on-surface">
                  {formatPaiseInr(detail.sale.totalCostPaise, {
                    fixedDecimals: true,
                  })}
                </span>
              </span>
              <span className="text-on-surface-variant">
                Gross Profit:{' '}
                <span
                  className={`font-mono tabular-nums font-medium ${
                    detail.sale.totalPaise - detail.sale.totalCostPaise >= 0n
                      ? 'text-success'
                      : 'text-error'
                  }`}
                >
                  {formatPaiseInr(
                    detail.sale.totalPaise - detail.sale.totalCostPaise,
                    { fixedDecimals: true },
                  )}
                </span>
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
