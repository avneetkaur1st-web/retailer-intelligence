import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type { SaleDetailView } from '../../hooks/useSalesHistory.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { quantityText } from '../../utils/posCart.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import {
  PAYMENT_METHOD_LABELS,
  computeSaleBalanceDuePaise,
  formatSaleTimestamp,
} from './salesHistoryHelpers.ts'
import { unitFor } from '../../utils/plural.ts'

export interface SaleBillProps {
  readonly detail: SaleDetailView
  readonly onRetry: (saleId: string) => void
  /** Shown beside the bill number, such as a close button. */
  readonly action?: ReactNode
}

function BillFigure({
  label,
  value,
  tone = '',
}: {
  readonly label: string
  readonly value: string
  readonly tone?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-gutter-md">
      <dt className="text-cream/80">{label}</dt>
      <dd className={`font-title font-bold tabular-nums ${tone}`}>{value}</dd>
    </div>
  )
}

/** One saved bill on a chocolate panel. */
export function SaleBill({ detail, onRetry, action }: SaleBillProps) {
  const money = (paise: bigint) => formatPaiseInr(paise, { fixedDecimals: true })

  return (
    <div className="min-w-0 rounded-xl bg-chocolate text-cream p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
      {detail.status === 'closed' ? (
        <div>
          <h2 className="font-headline text-headline-sm font-extrabold">No bill open</h2>
          <p className="mt-gutter-xs font-body text-body-md text-cream/80">
            Choose a bill from the list to see its items here.
          </p>
        </div>
      ) : detail.status === 'loading' ? (
        <p role="status" aria-live="polite" className="font-body text-body-md">
          Loading bill details…
        </p>
      ) : detail.status === 'error' ? (
        <StatusBanner
          tone="error"
          className="bg-error-container!"
          title="Could Not Load Sale Details"
          description={detail.message}
          actions={
            <>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={() => onRetry(detail.saleId)}
              >
                Try Again
              </Button>
              {action}
            </>
          }
        />
      ) : (
        <>
          <div>
            <div className="flex items-start justify-between gap-gutter-sm">
              <h2 className="min-w-0 font-headline text-headline-sm sm:text-[26px] font-extrabold break-words">
                {detail.sale.invoiceNumber}
              </h2>
              {action}
            </div>
            <p className="font-body text-body-md text-cream/80 break-words">
              {formatSaleTimestamp(detail.sale.createdAt)}.{' '}
              {detail.sale.customerName ?? 'Walk-in customer'}
              {detail.sale.customerPhone ? `, ${detail.sale.customerPhone}` : ''}
            </p>
            {detail.sale.note ? (
              <p className="font-body text-body-md text-cream/80 break-words">
                Note: {detail.sale.note}
              </p>
            ) : null}
          </div>

          <ul
            aria-label={`${detail.items.length} ${detail.items.length === 1 ? 'item' : 'items'}`}
            className="border-y border-dashed border-cream/40 divide-y divide-dashed divide-cream/40"
          >
            {detail.items.map((item) => (
              <li
                key={item.id}
                className="py-3 flex items-center justify-between gap-gutter-md"
              >
                <div className="min-w-0">
                  <p className="font-label text-label-lg break-words">
                    {item.productNameSnapshot}
                  </p>
                  <p className="font-body text-body-sm text-cream/80 tabular-nums">
                    {quantityText(item.quantityMilli)}{' '}
                    {unitFor(Number(item.quantityMilli) / 1000, item.unitLabelSnapshot)} ×{' '}
                    {money(item.unitPricePaise)}
                  </p>
                  <p className="font-mono text-mono-sm text-cream/80 break-all">
                    {item.skuSnapshot}
                  </p>
                </div>
                <p className="shrink-0 font-title text-title-md font-extrabold tabular-nums">
                  {money(item.lineTotalPaise)}
                </p>
              </li>
            ))}
          </ul>

          <div>
            <p className="font-label text-label-lg">
              {detail.sale.paymentStatus === 'unpaid'
                ? `${PAYMENT_METHOD_LABELS[detail.sale.paymentMethod]}, unpaid`
                : `Paid by ${PAYMENT_METHOD_LABELS[detail.sale.paymentMethod]}`}
            </p>
            <p
              className={`font-headline font-extrabold tabular-nums break-words leading-tight ${
                money(detail.sale.totalPaise).length > 10
                  ? 'text-headline-md'
                  : 'text-headline-lg'
              }`}
            >
              {money(detail.sale.totalPaise)}
            </p>
          </div>

          <dl className="flex flex-col gap-gutter-xs font-body text-body-md">
            <BillFigure
              label="Amount paid"
              value={money(detail.sale.amountPaidPaise)}
            />
            {detail.sale.paymentStatus === 'unpaid' ||
            computeSaleBalanceDuePaise(detail.sale) > 0n ? (
              <BillFigure
                label="Balance due (Khata)"
                value={money(computeSaleBalanceDuePaise(detail.sale))}
                tone="text-golden"
              />
            ) : null}
            <BillFigure
              label="Cost of goods"
              value={money(detail.sale.totalCostPaise)}
            />
            <BillFigure
              label="Gross profit"
              value={money(detail.sale.totalPaise - detail.sale.totalCostPaise)}
              tone={
                detail.sale.totalPaise - detail.sale.totalCostPaise < 0n
                  ? 'text-error-container'
                  : ''
              }
            />
          </dl>

          <p className="font-body text-body-sm text-cream/80">
            Prices are kept as they were at the time of sale, so this bill never
            changes.
          </p>
        </>
      )}
    </div>
  )
}
