import { useState } from 'react'
import { useProductionDetails } from '../../hooks/useProduction.ts'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { correctProduction, reverseProduction } from '../../services/productionService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { ProductionDetails, ProductionRun } from '../../types/production.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import {
  checkCorrection,
  checkProductionReason,
  costToPaise,
  formatQuantity,
  MAX_TEXT_LENGTH,
  productionCosts,
  productionStatus,
  type FormErrors,
} from '../../utils/production.ts'
import { formatIndiaTime } from '../../utils/reportReference.ts'
import type { ActionDialogProps } from '../staff/StaffActionDialogs.tsx'
import { StaffForm, TextField } from '../staff/StaffFormFields.tsx'
import { Facts, HistoryList, HistoryRow, LoadedContent } from '../staff/StaffPageParts.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

interface RunDialogProps {
  client: StaffClient | null
  businessId: string
  run: ProductionRun
  nameOf: (productId: string) => string
}

const rupees = (paise: bigint) => formatPaiseInr(paise, { fixedDecimals: true })

export function ProductionDetailsDialog({ client, businessId, run, nameOf, onClose, onCorrect, onReverse }: RunDialogProps & {
  onClose: () => void
  onCorrect: () => void
  onReverse: () => void
}) {
  const { value: details, ...loading } = useProductionDetails(client, businessId, run)
  const costs = productionCosts(run)
  const title = `Production of ${nameOf(run.productId)}`
  return (
    <Modal
      isOpen onClose={onClose} size="xl" title={title} eyebrow={formatIndiaTime(run.createdAt)} closeLabel={`Close ${title}`}
      footer={run.reversal ? undefined : (
        <>
          <Button variant="danger-outline" onClick={onReverse}>Reverse production</Button>
          <Button onClick={onCorrect}>Correct material use</Button>
        </>
      )}
    >
      {run.reversal ? (
        <StatusBanner
          tone="warning" title="This production was reversed"
          description={`${formatIndiaTime(run.reversal.createdAt)}: ${run.reversal.reason}. The costs below no longer count.`}
        />
      ) : null}
      <Facts
        facts={[
          ['Quantity made', `${formatQuantity(run.quantityMilli)} ${run.unit}`],
          ['Recipe', `Version ${run.recipeVersion}`],
          ['Status', productionStatus(run).label],
          ['Materials used', rupees(costs.materialsPaise)],
          ['Wastage', rupees(costs.wastagePaise)],
          ['Extra cost', rupees(costs.extraPaise)],
          ['Total cost', rupees(costs.totalPaise)],
          [`Cost for each ${run.unit}`, rupees(costs.unitPaise)],
          ...(run.note ? [['Note', run.note] as const] : []),
        ]}
      />
      <LoadedContent noun="material use" hasLoaded={details !== null} {...loading}>
        {details ? (
          <>
            <HistoryList title="Materials used" empty={null}>
              {details.materials.map((m) => (
                <HistoryRow
                  key={m.productId} title={`${nameOf(m.productId)}: ${formatQuantity(m.actualMilli)} ${m.unit}`}
                  details={[`Recipe amount ${formatQuantity(m.expectedMilli)} ${m.unit}, at ${rupees(m.unitCostPaise)} each`]}
                />
              ))}
            </HistoryList>
            <HistoryList title="Wastage" empty={details.wastage.length === 0 ? 'No wastage was recorded.' : null}>
              {details.wastage.map((w) => (
                <HistoryRow
                  key={w.productId} title={`${nameOf(w.productId)}: ${formatQuantity(w.quantityMilli)} ${w.unit}`}
                  details={[`${rupees(costToPaise(w.cost))}, ${w.reason}`]}
                />
              ))}
            </HistoryList>
          </>
        ) : null}
      </LoadedContent>
      <HistoryList title="Corrections" empty={run.corrections.length === 0 ? 'No corrections.' : null}>
        {run.corrections.map((c) => (
          <HistoryRow
            key={c.id} title={`Correction ${c.number}: materials ${rupees(costToPaise(c.materialsBefore))} to ${rupees(costToPaise(c.materialsAfter))}`}
            details={[formatIndiaTime(c.createdAt), c.reason]}
          />
        ))}
      </HistoryList>
    </Modal>
  )
}

export function CorrectProductionDialog({ client, businessId, run, nameOf, onClose, onSaved, onStale }: RunDialogProps & ActionDialogProps) {
  const { value: details, ...loading } = useProductionDetails(client, businessId, run)
  // Kept from the first load: a reload behind the form must not change what a
  // retry sends.
  const [opened, setOpened] = useState<ProductionDetails | null>(null)
  if (opened === null && details !== null) setOpened(details)
  const [actual, setActual] = useState<Readonly<Record<string, string>>>({})
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`The production of ${nameOf(run.productId)} was corrected.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={nameOf(run.productId)} title="Correct material use" closeLabel="Close Correct material use">
      {opened === null ? (
        <LoadedContent noun="material use" hasLoaded={false} {...loading}>{null}</LoadedContent>
      ) : (
        <StaffForm
          submitLabel="Save correction" error={error} isSubmitting={isSubmitting} onCancel={close}
          onSubmit={() => {
            const checked = checkCorrection(run.id, opened, { actual, reason })
            setErrors(checked.ok ? {} : checked.errors)
            if (checked.ok) void submit((key) => correctProduction(client, key, checked.value))
          }}
        >
          <p className="font-body text-body-md text-on-surface">
            Enter what was really used in total. Stock and cost are adjusted by the difference. Quantity made, wastage and extra cost do not change; if one of those is wrong, reverse the production and record it again.
          </p>
          {opened.materials.map((m) => (
            <TextField
              key={m.productId} label={`${nameOf(m.productId)} (${m.unit})`} inputMode="decimal" value={actual[m.productId] ?? formatQuantity(m.actualMilli)}
              onChange={(value) => setActual((previous) => ({ ...previous, [m.productId]: value }))} error={errors[`actual-${m.productId}`]}
              help={`Recorded now: ${formatQuantity(m.actualMilli)} ${m.unit}.`} disabled={isSubmitting} autoComplete="off"
            />
          ))}
          <TextField label="Reason" value={reason} onChange={setReason} maxLength={MAX_TEXT_LENGTH} error={errors.reason} disabled={isSubmitting} />
          {errors.form ? <StatusBanner tone="error" description={errors.form} /> : null}
        </StaffForm>
      )}
    </Modal>
  )
}

export function ReverseProductionDialog({ client, run, nameOf, onClose, onSaved, onStale }: Omit<RunDialogProps, 'businessId'> & ActionDialogProps) {
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string>()
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`The production of ${nameOf(run.productId)} was reversed.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={nameOf(run.productId)} title="Reverse production" closeLabel="Close Reverse production">
      <StaffForm
        submitLabel="Reverse production" submitVariant="danger-outline" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const checked = checkProductionReason(reason)
          setReasonError(checked.ok ? undefined : checked.error)
          if (checked.ok) void submit((key) => reverseProduction(client, key, run.id, checked.value))
        }}
      >
        <p className="font-body text-body-md text-on-surface">
          This takes {formatQuantity(run.quantityMilli)} {run.unit} out of stock again and puts the materials back, wastage included. The production stays in the history, marked as reversed. It cannot be undone.
        </p>
        <TextField label="Reason" value={reason} onChange={setReason} maxLength={MAX_TEXT_LENGTH} error={reasonError} disabled={isSubmitting} />
      </StaffForm>
    </Modal>
  )
}
