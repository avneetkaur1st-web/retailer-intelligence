import { Check, Loader2, LogOut, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { TextField } from '../components/auth/AuthFields.tsx'
import { ShopSetupLayout } from '../components/auth/ShopSetupLayout.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SelectInput } from '../components/ui/SelectInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useAuth } from '../hooks/useAuth.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import type {
  AnnualTurnoverBand,
  BusinessCategory,
  EnterpriseStage,
} from '../types/business.ts'
import { resolveSafePostLoginPath } from '../utils/authValidation.ts'
import {
  ANNUAL_TURNOVER_BAND_OPTIONS,
  BUSINESS_CATEGORY_OPTIONS,
  ENTERPRISE_STAGE_OPTIONS,
  validateCreateBusinessInput,
} from '../utils/businessValidation.ts'

const SELECT_STYLE = {
  layout: 'stacked',
  className: 'h-[46px]! text-[16px]!',
  containerClassName:
    'min-w-0 gap-gutter-sm! [&_label]:text-label-md! [&_label]:text-on-surface!',
} as const

function SetupSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 border-0 p-0 m-0">
      <legend className="mb-gutter-md font-headline text-headline-md">{title}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-gutter-lg gap-y-gutter-lg">
        {children}
      </div>
    </fieldset>
  )
}

interface SetupCheckboxProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled: boolean
}

function SetupCheckbox({ label, checked, onChange, disabled }: SetupCheckboxProps) {
  return (
    <label className="flex items-center gap-gutter-sm font-body text-body-lg cursor-pointer">
      <span className="relative inline-flex size-[26px] shrink-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          disabled={disabled}
          className="peer size-full appearance-none rounded-[7px] border border-outline bg-surface-container-low checked:border-orange checked:bg-orange cursor-pointer disabled:opacity-50"
        />
        <Check
          className="pointer-events-none absolute inset-0 m-auto w-5 h-5 hidden peer-checked:block"
          strokeWidth={3}
          aria-hidden="true"
        />
      </span>
      <span>{label}</span>
    </label>
  )
}

export function BusinessSetupPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const { profile, user, signOut } = useAuth()
  const {
    business,
    isBusinessLoading,
    businessError,
    refreshBusiness,
    createBusiness,
  } = useBusiness()

  const [storeName, setStoreName] = useState(
    () => profile?.organizationName.trim() || '',
  )
  const [legalName, setLegalName] = useState(
    () => profile?.organizationName.trim() || '',
  )
  const [ownerName, setOwnerName] = useState(
    () => profile?.fullName.trim() || '',
  )
  const [businessCategory, setBusinessCategory] =
    useState<BusinessCategory>('fmcg_kirana')
  const [businessModel, setBusinessModel] = useState<'trading' | 'manufacturing'>('trading')
  const [enterpriseStage, setEnterpriseStage] =
    useState<EnterpriseStage>('existing_unit')
  const [city, setCity] = useState('')
  const [stateName, setStateName] = useState('')
  const [annualTurnoverBand, setAnnualTurnoverBand] =
    useState<AnnualTurnoverBand>('under_40l')
  const [nicCode, setNicCode] = useState('')
  const [contactEmail, setContactEmail] = useState(
    () => profile?.email ?? user?.email ?? '',
  )
  const [contactPhone, setContactPhone] = useState(
    () => profile?.phone ?? '',
  )
  const [udyamRegistered, setUdyamRegistered] = useState(false)
  const [fssaiApplicable, setFssaiApplicable] = useState(false)

  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)

  const isSubmittingRef = useRef(false)
  const isSigningOutRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const fromState = (location.state as { from?: unknown } | null)?.from
  const redirectTarget = resolveSafePostLoginPath(fromState, 'retailer')
  const resolvedDestination =
    redirectTarget === '/business-setup' ? '/dashboard' : redirectTarget

  const handleSignOut = async () => {
    if (isSigningOutRef.current) return
    isSigningOutRef.current = true
    setIsSigningOut(true)
    try {
      const { error } = await signOut()
      if (!isMountedRef.current) return
      if (!error) {
        navigate('/auth?mode=login', { replace: true })
      }
    } finally {
      isSigningOutRef.current = false
      if (isMountedRef.current) {
        setIsSigningOut(false)
      }
    }
  }

  if (isBusinessLoading) {
    return (
      <AuthCardLayout
        title="Checking your shop"
        description="We are looking for a shop you already set up."
      >
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-gutter-sm rounded-md bg-surface-container-low border border-outline-variant p-gutter-lg text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading store profile…
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (businessError) {
    return (
      <AuthCardLayout
        title="We could not check your shop"
        description="Your details are safe. Try again in a moment."
      >
        <StatusBanner tone="error" description={businessError} />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Button
            variant="primary"
            size="md"
            fullWidth
            isLoading={isRetrying}
            loadingText="Retrying…"
            leftIcon={<RefreshCw className="w-4 h-4" />}
            onClick={() => {
              if (isRetrying) return
              setIsRetrying(true)
              void refreshBusiness().finally(() => {
                if (isMountedRef.current) {
                  setIsRetrying(false)
                }
              })
            }}
          >
            Retry Check
          </Button>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            isLoading={isSigningOut}
            loadingText="Signing out…"
            leftIcon={<LogOut className="w-4 h-4" />}
            onClick={() => {
              void handleSignOut()
            }}
          >
            Sign Out
          </Button>
        </div>
      </AuthCardLayout>
    )
  }

  if (business) {
    return <Navigate to={resolvedDestination} replace />
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    const inputPayload = {
      storeName,
      legalName,
      ownerName,
      businessCategory,
      enterpriseStage,
      businessModel,
      city,
      state: stateName,
      annualTurnoverBand,
      nicCode,
      udyamRegistered,
      fssaiApplicable,
      contactEmail,
      contactPhone,
    }

    const validationError = validateCreateBusinessInput(inputPayload)
    if (validationError) {
      setFormError(validationError)
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)

    try {
      const result = await createBusiness(inputPayload)
      if (!isMountedRef.current) return

      if (result.error) {
        setFormError(result.error)
        return
      }

      if (result.business) {
        navigate(resolvedDestination, { replace: true })
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const isFilled = (value: string) => value.trim().length > 0
  const isShopDone = [legalName, storeName, ownerName].every(isFilled)
  const isPlaceDone = isShopDone && isFilled(city) && isFilled(stateName)
  const firstEmptyField = [
    { label: 'Legal business name', value: legalName },
    { label: 'Name on the dashboard', value: storeName },
    { label: 'Owner', value: ownerName },
    { label: 'City', value: city },
    { label: 'State', value: stateName },
  ].find((field) => !isFilled(field.value))

  return (
    <ShopSetupLayout
      steps={[
        { label: 'Your shop', isDone: isShopDone },
        { label: 'Where it is', isDone: isPlaceDone },
        { label: 'How big it is', isDone: isPlaceDone },
      ]}
      account={
        <div className="flex flex-wrap items-center justify-between gap-x-gutter-md gap-y-gutter-sm font-body text-body-md text-apricot">
          <span className="min-w-0 break-words">
            Signed in as {profile?.email ?? user?.email ?? 'retailer'}
          </span>
          <button
            type="button"
            disabled={isSigningOut}
            onClick={() => {
              void handleSignOut()
            }}
            className="py-2 -my-2 font-semibold text-cream underline underline-offset-4 rounded-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          void handleSubmit(e)
        }}
        noValidate
        className="flex flex-col gap-10"
      >
        <SetupSection title="Your shop">
          <TextField
            label="Legal business name"
            type="text"
            required
            maxLength={200}
            value={legalName}
            onValueChange={setLegalName}
            disabled={isSubmitting}
          />
          <TextField
            label="Name on the dashboard"
            type="text"
            required
            maxLength={160}
            value={storeName}
            onValueChange={setStoreName}
            disabled={isSubmitting}
          />
          <TextField
            label="Owner"
            type="text"
            required
            maxLength={160}
            value={ownerName}
            onValueChange={setOwnerName}
            disabled={isSubmitting}
          />
          <TextField
            label="Phone (optional)"
            type="tel"
            maxLength={24}
            value={contactPhone}
            onValueChange={setContactPhone}
            disabled={isSubmitting}
          />
          <TextField
            label="Email (optional)"
            type="email"
            maxLength={254}
            value={contactEmail}
            onValueChange={setContactEmail}
            disabled={isSubmitting}
          />
          <SelectInput
            label="Kind of shop"
            {...SELECT_STYLE}
            options={BUSINESS_CATEGORY_OPTIONS}
            value={businessCategory}
            onChange={setBusinessCategory}
            disabled={isSubmitting}
          />
        </SetupSection>

        <SetupSection title="Where it is">
          <TextField
            label="City"
            type="text"
            required
            maxLength={100}
            value={city}
            onValueChange={setCity}
            disabled={isSubmitting}
          />
          <TextField
            label="State"
            type="text"
            required
            maxLength={100}
            value={stateName}
            onValueChange={setStateName}
            disabled={isSubmitting}
          />
          <TextField
            label="Retail code, NIC (optional)"
            type="text"
            inputMode="numeric"
            maxLength={5}
            value={nicCode}
            onValueChange={setNicCode}
            disabled={isSubmitting}
            placeholder="e.g., 47"
          />
        </SetupSection>

        <SetupSection title="How big it is">
          <SelectInput
            label="Yearly sales"
            {...SELECT_STYLE}
            options={ANNUAL_TURNOVER_BAND_OPTIONS}
            value={annualTurnoverBand}
            onChange={setAnnualTurnoverBand}
            disabled={isSubmitting}
          />
          <SelectInput
            label="Stage"
            {...SELECT_STYLE}
            options={ENTERPRISE_STAGE_OPTIONS}
            value={enterpriseStage}
            onChange={setEnterpriseStage}
            disabled={isSubmitting}
          />
          <SelectInput
            label="Business model"
            {...SELECT_STYLE}
            options={[
              { value: 'trading', label: 'Trading / retail' },
              { value: 'manufacturing', label: 'Manufacturing (including resale)' },
            ]}
            value={businessModel}
            onChange={(value) => setBusinessModel(value as 'trading' | 'manufacturing')}
            disabled={isSubmitting}
          />
        </SetupSection>

        <div className="-mt-gutter-md flex flex-wrap gap-x-gutter-xl gap-y-gutter-md">
          <SetupCheckbox
            label="Udyam registration done"
            checked={udyamRegistered}
            onChange={setUdyamRegistered}
            disabled={isSubmitting}
          />
          <SetupCheckbox
            label="FSSAI food licence applies"
            checked={fssaiApplicable}
            onChange={setFssaiApplicable}
            disabled={isSubmitting}
          />
        </div>

        {formError ? <StatusBanner tone="error" description={formError} /> : null}

        <div className="flex flex-wrap items-center gap-x-gutter-lg gap-y-gutter-md">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="min-h-14! px-gutter-xl! text-[17px]!"
            isLoading={isSubmitting}
            loadingText="Saving your shop…"
          >
            Open my shop
          </Button>
          {firstEmptyField ? (
            <p className="font-body text-body-lg text-on-surface-variant">
              {firstEmptyField.label} is still empty.
            </p>
          ) : null}
        </div>
      </form>
    </ShopSetupLayout>
  )
}
