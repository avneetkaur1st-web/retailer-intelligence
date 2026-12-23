import {
  Building2,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { Badge } from '../components/ui/Badge.tsx'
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

  const storeNameId = useId()
  const legalNameId = useId()
  const ownerNameId = useId()
  const cityId = useId()
  const stateId = useId()
  const nicCodeId = useId()
  const contactEmailId = useId()
  const contactPhoneId = useId()
  const udyamId = useId()
  const fssaiId = useId()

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
        eyebrow="RETAILER ONBOARDING"
        title="Checking Business Profile"
        description="Checking whether your store profile is already set up."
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
            Loading store profile...
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (businessError) {
    return (
      <AuthCardLayout
        eyebrow="BUSINESS CHECK FAILED"
        title="Unable to Load Business Setup"
        description="We could not check your existing business record."
      >
        <StatusBanner tone="error" description={businessError} />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Button
            variant="primary"
            size="md"
            fullWidth
            isLoading={isRetrying}
            loadingText="Retrying..."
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
            loadingText="Signing out..."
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

  const inputClasses =
    'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

  return (
    <AuthCardLayout
      eyebrow="STAGE 1 • STORE ONBOARDING"
      title="Set Up Your Retail Business"
      description="Create your business profile once to unlock your Retailer Dashboard, inventory ledger, and workspace tools."
      badge={<Badge variant="accent">Retailer Account</Badge>}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm font-label text-label-sm text-on-surface-variant">
          <span className="truncate">
            Signed in as {profile?.email ?? user?.email ?? 'retailer'}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<LogOut className="w-3.5 h-3.5" />}
            isLoading={isSigningOut}
            loadingText="Signing out..."
            onClick={() => {
              void handleSignOut()
            }}
          >
            Sign Out
          </Button>
        </div>
      }
    >
      <StatusBanner
        tone="privacy"
        icon={<ShieldCheck className="w-4 h-4 text-electric-blue" />}
        description="Your store details are private to your retailer account via Supabase RLS. Do not enter Aadhaar, PAN, full GSTIN, or bank details here."
      />

      {formError ? <StatusBanner tone="error" description={formError} /> : null}

      <form
        onSubmit={(e) => {
          void handleSubmit(e)
        }}
        noValidate
        className="flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={storeNameId}
            className="font-label text-label-sm text-on-surface"
          >
            Store Display Name
          </label>
          <input
            id={storeNameId}
            type="text"
            required
            maxLength={160}
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            disabled={isSubmitting}
            placeholder="e.g., Shree Ganesh Supermart"
            className={inputClasses}
          />
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={legalNameId}
            className="font-label text-label-sm text-on-surface"
          >
            Legal Business Name
          </label>
          <input
            id={legalNameId}
            type="text"
            required
            maxLength={200}
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            disabled={isSubmitting}
            placeholder="e.g., Shree Ganesh Retail Enterprises"
            className={inputClasses}
          />
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={ownerNameId}
            className="font-label text-label-sm text-on-surface"
          >
            Owner / Primary Contact Name
          </label>
          <input
            id={ownerNameId}
            type="text"
            required
            maxLength={160}
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            disabled={isSubmitting}
            placeholder="e.g., Rajesh Kulkarni"
            className={inputClasses}
          />
        </div>

        <SelectInput
          label="Business Category"
          layout="stacked"
          options={BUSINESS_CATEGORY_OPTIONS}
          value={businessCategory}
          onChange={setBusinessCategory}
          disabled={isSubmitting}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <SelectInput
            label="Enterprise Stage"
            layout="stacked"
            options={ENTERPRISE_STAGE_OPTIONS}
            value={enterpriseStage}
            onChange={setEnterpriseStage}
            disabled={isSubmitting}
          />
          <SelectInput
            label="Business model"
            layout="stacked"
            options={[{ value: 'trading', label: 'Trading / retail' }, { value: 'manufacturing', label: 'Manufacturing (including resale)' }]}
            value={businessModel}
            onChange={(value) => setBusinessModel(value as 'trading' | 'manufacturing')}
            disabled={isSubmitting}
          />
          <SelectInput
            label="Annual Turnover Band"
            layout="stacked"
            options={ANNUAL_TURNOVER_BAND_OPTIONS}
            value={annualTurnoverBand}
            onChange={setAnnualTurnoverBand}
            disabled={isSubmitting}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={cityId}
              className="font-label text-label-sm text-on-surface"
            >
              City
            </label>
            <input
              id={cityId}
              type="text"
              required
              maxLength={100}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g., Pune"
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={stateId}
              className="font-label text-label-sm text-on-surface"
            >
              State
            </label>
            <input
              id={stateId}
              type="text"
              required
              maxLength={100}
              value={stateName}
              onChange={(e) => setStateName(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g., Maharashtra"
              className={inputClasses}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={nicCodeId}
              className="font-label text-label-sm text-on-surface"
            >
              NIC Code (optional)
            </label>
            <input
              id={nicCodeId}
              type="text"
              inputMode="numeric"
              maxLength={5}
              value={nicCode}
              onChange={(e) => setNicCode(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g., 47"
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={contactPhoneId}
              className="font-label text-label-sm text-on-surface"
            >
              Business Phone (optional)
            </label>
            <input
              id={contactPhoneId}
              type="tel"
              maxLength={24}
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g., +91 98XXXXXXXX"
              className={inputClasses}
            />
          </div>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={contactEmailId}
            className="font-label text-label-sm text-on-surface"
          >
            Business Contact Email (optional)
          </label>
          <input
            id={contactEmailId}
            type="email"
            maxLength={254}
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            disabled={isSubmitting}
            placeholder="store@example.com"
            className={inputClasses}
          />
        </div>

        <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
          <span className="font-label text-label-sm text-on-surface">
            Registrations (optional, for scheme guidance)
          </span>
          <label
            htmlFor={udyamId}
            className="flex items-center gap-gutter-sm font-body text-body-md text-on-surface-variant cursor-pointer"
          >
            <input
              id={udyamId}
              type="checkbox"
              checked={udyamRegistered}
              onChange={(e) => setUdyamRegistered(e.target.checked)}
              disabled={isSubmitting}
              className="h-4 w-4 rounded border-outline-variant bg-surface text-accent focus:ring-accent"
            />
            <span>Udyam MSME Registration completed</span>
          </label>

          <label
            htmlFor={fssaiId}
            className="flex items-center gap-gutter-sm font-body text-body-md text-on-surface-variant cursor-pointer"
          >
            <input
              id={fssaiId}
              type="checkbox"
              checked={fssaiApplicable}
              onChange={(e) => setFssaiApplicable(e.target.checked)}
              disabled={isSubmitting}
              className="h-4 w-4 rounded border-outline-variant bg-surface text-accent focus:ring-accent"
            />
            <span>FSSAI food license applicable</span>
          </label>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="md"
          fullWidth
          isLoading={isSubmitting}
          loadingText="Creating business profile..."
          leftIcon={<Building2 className="w-4 h-4" />}
        >
          Save Store & Open Dashboard
        </Button>
      </form>
    </AuthCardLayout>
  )
}
