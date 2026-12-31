import { useEffect, useState, type FormEvent } from 'react'
import { PasswordField, TextField } from '../components/auth/AuthFields.tsx'
import { ShopLocationCard } from '../components/profile/ShopLocationCard.tsx'
import { SelectField } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useAuth } from '../hooks/useAuth.ts'
import { useOptionalBusiness } from '../hooks/useBusiness.ts'
import { supabase } from '../lib/supabase.ts'
import {
  changePassword,
  fetchBusinessAddress,
  requestEmailChange,
  updateBusinessProfile,
  updatePersonalProfile,
  type ProfileClient,
} from '../services/profileService.ts'
import { ANNUAL_TURNOVER_BAND_OPTIONS } from '../utils/businessValidation.ts'
import { profileFieldErrors } from '../utils/formFieldErrors.ts'
import type { AnnualTurnoverBand, BusinessCategory } from '../types/business.ts'
import {
  BUSINESS_CATEGORY_LABELS,
  canEditBusinessProfile,
  canEditOrganization,
  validateBusinessProfileInput,
  phoneError,
  validateEmailChangeInput,
  validatePasswordChangeInput,
  validatePersonalProfileInput,
} from '../utils/profileValidation.ts'

const CATEGORY_OPTIONS = (Object.keys(BUSINESS_CATEGORY_LABELS) as BusinessCategory[]).map((value) => ({
  value,
  label: BUSINESS_CATEGORY_LABELS[value],
}))

const CARD_CLS = 'rounded-md bg-surface-container border border-outline-variant p-gutter-lg space-y-4'

function avatarInitials(name: string): string {
  const cleaned = name.replace(/\([^)]*\)/g, ' ').trim()
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function ProfileSettingsPage() {
  const { user, profile, role, refreshProfile } = useAuth()
  const businessCtx = useOptionalBusiness()
  const business = businessCtx?.business ?? null
  const refreshBusiness = businessCtx?.refreshBusiness
  const client = supabase as unknown as ProfileClient | null

  const initials = avatarInitials(profile?.fullName || user?.email || 'User')

  // 1. Personal Information state
  const [fullName, setFullName] = useState(profile?.fullName ?? '')
  const [phone, setPhone] = useState(profile?.phone ?? '')
  const [orgName, setOrgName] = useState(profile?.organizationName ?? '')
  const [personalBusy, setPersonalBusy] = useState(false)
  const [personalMsg, setPersonalMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  const profileSyncKey = `${profile?.fullName ?? ''}|${profile?.phone ?? ''}|${profile?.organizationName ?? ''}`
  const [prevProfileSyncKey, setPrevProfileSyncKey] = useState(profileSyncKey)
  if (prevProfileSyncKey !== profileSyncKey) {
    setPrevProfileSyncKey(profileSyncKey)
    setFullName(profile?.fullName ?? '')
    setPhone(profile?.phone ?? '')
    setOrgName(profile?.organizationName ?? '')
  }

  // 2. Account / Email state
  const currentEmail = profile?.email ?? user?.email ?? ''
  const [newEmail, setNewEmail] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailMsg, setEmailMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  // 3. Business Information state (Retailer only)
  const showBusiness = canEditBusinessProfile(role) && business !== null
  const [storeName, setStoreName] = useState(business?.storeName ?? '')
  const [category, setCategory] = useState<BusinessCategory>(business?.businessCategory ?? 'fmcg_kirana')
  const [address, setAddress] = useState('')
  const [savedAddress, setSavedAddress] = useState('')
  const [addressLoading, setAddressLoading] = useState(() => Boolean(showBusiness))
  const [addressSupported, setAddressSupported] = useState(true)
  const [city, setCity] = useState(business?.city ?? '')
  const [stateName, setStateName] = useState(business?.state ?? '')
  const [turnover, setTurnover] = useState<AnnualTurnoverBand>(business?.annualTurnoverBand ?? 'under_40l')
  const [udyam, setUdyam] = useState(business?.udyamRegistered ?? false)
  const [nicCode, setNicCode] = useState(business?.nicCode ?? '')
  const [bizBusy, setBizBusy] = useState(false)
  const [bizMsg, setBizMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  const bizSyncKey = `${business?.storeName ?? ''}|${business?.businessCategory ?? 'fmcg_kirana'}|${business?.city ?? ''}|${business?.state ?? ''}|${business?.annualTurnoverBand ?? ''}|${business?.udyamRegistered ?? false}|${business?.nicCode ?? ''}`
  const [prevBizSyncKey, setPrevBizSyncKey] = useState(bizSyncKey)
  if (prevBizSyncKey !== bizSyncKey) {
    setPrevBizSyncKey(bizSyncKey)
    setStoreName(business?.storeName ?? '')
    setCategory(business?.businessCategory ?? 'fmcg_kirana')
    setCity(business?.city ?? '')
    setStateName(business?.state ?? '')
    setTurnover(business?.annualTurnoverBand ?? 'under_40l')
    setUdyam(business?.udyamRegistered ?? false)
    setNicCode(business?.nicCode ?? '')
  }

  useEffect(() => {
    if (!showBusiness || !business || !user) return
    let active = true
    void fetchBusinessAddress(client, business.id, user.id).then((res) => {
      if (!active) return
      if (res.ok) {
        const nextAddress = res.data.address ?? ''
        setAddress(nextAddress)
        setSavedAddress(nextAddress)
        setAddressSupported(res.data.supported)
      }
      setAddressLoading(false)
    })
    return () => {
      active = false
    }
  }, [client, showBusiness, business, user])

  // 4. Security / Password state
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [pwBusy, setPwBusy] = useState(false)
  const [pwMsg, setPwMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  if (!user || !profile) return null

  const bizErrors = profileFieldErrors({ storeName, city, state: stateName, nicCode })
  const isBizInvalid = Object.keys(bizErrors).length > 0
  const nameError = fullName.trim() ? undefined : 'Enter your full name.'
  const phoneMessage = phoneError(phone) ?? undefined

  const handleSavePersonal = async (e: FormEvent) => {
    e.preventDefault()
    if (personalBusy) return
    const check = validatePersonalProfileInput({ fullName, phone, organizationName: orgName })
    if (!check.ok) {
      setPersonalMsg({ tone: 'error', text: check.error })
      return
    }
    setPersonalBusy(true)
    setPersonalMsg(null)
    const res = await updatePersonalProfile(client, user.id, check.value)
    if (res.ok) {
      await refreshProfile()
      setPersonalMsg({ tone: 'success', text: 'Personal details saved.' })
    } else {
      setPersonalMsg({ tone: 'error', text: res.error })
    }
    setPersonalBusy(false)
  }

  const handleCancelPersonal = () => {
    setFullName(profile.fullName)
    setPhone(profile.phone ?? '')
    setOrgName(profile.organizationName)
    setPersonalMsg(null)
  }

  const handleRequestEmail = async (e: FormEvent) => {
    e.preventDefault()
    if (emailBusy) return
    const check = validateEmailChangeInput(newEmail, currentEmail)
    if (!check.ok) {
      setEmailMsg({ tone: 'error', text: check.error })
      return
    }
    setEmailBusy(true)
    setEmailMsg(null)
    const res = await requestEmailChange(client, check.email)
    if (res.ok) {
      setNewEmail('')
      setEmailMsg({
        tone: 'success',
        text: 'Verification link sent. Your sign-in email will update only after you confirm the link.',
      })
    } else {
      setEmailMsg({ tone: 'error', text: res.error })
    }
    setEmailBusy(false)
  }

  const handleSaveBusiness = async (e: FormEvent) => {
    e.preventDefault()
    if (bizBusy || !business) return
    const check = validateBusinessProfileInput({
      storeName,
      businessCategory: category,
      address: addressSupported ? address : '',
      city,
      state: stateName,
    })
    if (!check.ok) {
      setBizMsg({ tone: 'error', text: check.error })
      return
    }
    const nic = nicCode.trim()
    setBizBusy(true)
    setBizMsg(null)
    const res = await updateBusinessProfile(client, business.id, user.id, {
      storeName: check.value.storeName,
      businessCategory: check.value.businessCategory,
      city: check.value.city,
      state: check.value.state,
      annualTurnoverBand: turnover,
      udyamRegistered: udyam,
      nicCode: nic || null,
      ...(addressSupported ? { address: check.value.address } : {}),
    })
    if (res.ok) {
      if (addressSupported) setSavedAddress(check.value.address ?? '')
      if (refreshBusiness) await refreshBusiness()
      setBizMsg({ tone: 'success', text: 'Business details saved.' })
    } else {
      setBizMsg({ tone: 'error', text: res.error })
    }
    setBizBusy(false)
  }

  const handleCancelBusiness = () => {
    if (!business) return
    setStoreName(business.storeName)
    setCategory(business.businessCategory)
    setAddress(savedAddress)
    setCity(business.city)
    setStateName(business.state)
    setTurnover(business.annualTurnoverBand)
    setUdyam(business.udyamRegistered)
    setNicCode(business.nicCode ?? '')
    setBizMsg(null)
  }

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (pwBusy) return
    const check = validatePasswordChangeInput(password, confirmPassword)
    if (!check.ok) {
      setPwMsg({ tone: 'error', text: check.error })
      return
    }
    setPwBusy(true)
    setPwMsg(null)
    const res = await changePassword(client, password)
    if (res.ok) {
      setPassword('')
      setConfirmPassword('')
      setPwMsg({ tone: 'success', text: 'Password updated successfully.' })
    } else {
      setPwMsg({ tone: 'error', text: res.error })
    }
    setPwBusy(false)
  }

  return (
    <div className="max-w-4xl mx-auto px-gutter-md sm:px-gutter-lg py-section space-y-6">
      <div className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className="w-14 h-14 rounded-full bg-pink text-chocolate flex items-center justify-center font-headline text-headline-sm font-extrabold shrink-0"
        >
          {initials}
        </span>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-headline text-headline-md text-on-surface">{profile.fullName || 'Account Settings'}</h2>
            <Badge variant="neutral">{role === 'investor' ? 'Investor' : 'Retailer'}</Badge>
          </div>
          <p className="font-body text-body-md text-on-surface-variant">
            Manage your personal profile, account email, and security settings.
          </p>
        </div>
      </div>

      {/* 1. Personal Information */}
      <form onSubmit={handleSavePersonal} className={CARD_CLS}>
        <div>
          <h3 className="font-headline text-headline-sm text-on-surface">Personal Information</h3>
          <p className="font-body text-body-sm text-on-surface-variant">
            Your name and contact phone number for this account.
          </p>
        </div>
        {personalMsg ? <StatusBanner tone={personalMsg.tone} description={personalMsg.text} /> : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <TextField label="Full name" value={fullName} onValueChange={setFullName} error={nameError} required />
          <TextField label="Phone number" type="tel" value={phone} onValueChange={setPhone} error={phoneMessage} placeholder="+91 98765 43210" />
          {canEditOrganization(role) ? (
            <div className="sm:col-span-2">
              <TextField
                label="Investor Organization / Fund"
                value={orgName}
                onValueChange={setOrgName}
                placeholder="Organization or firm name"
              />
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={handleCancelPersonal} disabled={personalBusy}>
            Cancel
          </Button>
          <Button writeAction type="submit" variant="primary" className="max-w-full" disabled={Boolean(nameError || phoneMessage)} isLoading={personalBusy} loadingText="Saving…">
            Save Personal Details
          </Button>
        </div>
      </form>

      {/* 2. Account Information */}
      <form onSubmit={handleRequestEmail} className={CARD_CLS}>
        <div>
          <h3 className="font-headline text-headline-sm text-on-surface">Account Information</h3>
          <p className="font-body text-body-sm text-on-surface-variant">
            Email changes require verification via a confirmation link sent to your new email address.
          </p>
        </div>
        {emailMsg ? <StatusBanner tone={emailMsg.tone} description={emailMsg.text} /> : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <div className="font-label text-label-md text-on-surface-variant mb-1">Current email</div>
            <div className="rounded-md border border-outline-variant bg-surface px-3 py-2 font-mono text-mono-md text-on-surface truncate">
              {currentEmail || 'Not set'}
            </div>
          </div>
          <TextField
            label="New email address"
            type="email"
            value={newEmail}
            onValueChange={setNewEmail}
            placeholder="name@example.com"
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button writeAction type="submit" variant="secondary" className="max-w-full" isLoading={emailBusy} loadingText="Sending link…">
            Request Email Change
          </Button>
        </div>
      </form>

      {/* 3. Business Information (Retailer only) */}
      {showBusiness ? (
        <form onSubmit={handleSaveBusiness} className={CARD_CLS}>
          <div>
            <h3 className="font-headline text-headline-sm text-on-surface">Business Information</h3>
            <p className="font-body text-body-sm text-on-surface-variant">
              Store details visible across your retailer workspace.
            </p>
          </div>
          {bizMsg ? <StatusBanner tone={bizMsg.tone} description={bizMsg.text} /> : null}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextField label="Business / store name" value={storeName} onValueChange={setStoreName} error={bizErrors.storeName} required />
            <SelectField label="Business type" value={category} onChange={(v) => setCategory(v as BusinessCategory)} options={CATEGORY_OPTIONS} />
            <div className="sm:col-span-2">
              {addressLoading ? (
                <div className="space-y-1.5" aria-busy="true" aria-label="Loading shop address">
                  <div className="font-label text-label-md text-on-surface-variant">Shop address</div>
                  <div className="h-10 w-full rounded-md border border-outline-variant bg-surface-container-low animate-pulse flex items-center px-3">
                    <span className="font-body text-body-sm text-on-surface-variant">Loading shop address…</span>
                  </div>
                </div>
              ) : (
                <TextField
                  label="Shop address"
                  value={address}
                  onValueChange={setAddress}
                  disabled={!addressSupported}
                  placeholder={addressSupported ? 'Street, locality, landmark' : 'Requires database migration 022'}
                />
              )}
            </div>
            <TextField label="City" value={city} onValueChange={setCity} error={bizErrors.city} required />
            <TextField label="State" value={stateName} onValueChange={setStateName} error={bizErrors.state} required />
            <SelectField label="Annual turnover" value={turnover} onChange={(v) => setTurnover(v as AnnualTurnoverBand)} options={ANNUAL_TURNOVER_BAND_OPTIONS} />
            <TextField label="NIC code (optional)" value={nicCode} onValueChange={setNicCode} error={bizErrors.nicCode} placeholder="For example 4711" />
            <label className="sm:col-span-2 flex items-start gap-2 font-body text-body-md text-on-surface">
              <input type="checkbox" checked={udyam} onChange={(event) => setUdyam(event.target.checked)} className="mt-1 accent-accent" />
              <span>
                This business has a Udyam registration
                <span className="block text-body-sm text-on-surface-variant">
                  Used only to check government scheme conditions. It is not verified here.
                </span>
              </span>
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={handleCancelBusiness} disabled={bizBusy}>
              Cancel
            </Button>
            <Button writeAction
              type="submit"
              variant="primary"
              className="max-w-full"
              disabled={addressLoading || isBizInvalid}
              isLoading={bizBusy}
              loadingText="Saving…"
            >
              Save Business Details
            </Button>
          </div>
        </form>
      ) : null}

      {/* 3b. Shop Location (Retailer only) */}
      {showBusiness && business ? (
        <ShopLocationCard
          business={business}
          userId={user.id}
          client={client}
          onSaved={refreshBusiness}
        />
      ) : null}

      {/* 4. Security */}
      <form onSubmit={handleChangePassword} className={CARD_CLS}>
        <div>
          <h3 className="font-headline text-headline-sm text-on-surface">Security</h3>
          <p className="font-body text-body-sm text-on-surface-variant">
            Update your account password. Plaintext passwords are never stored or displayed.
          </p>
        </div>
        {pwMsg ? <StatusBanner tone={pwMsg.tone} description={pwMsg.text} /> : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <PasswordField
            label="New password"
            value={password}
            onValueChange={setPassword}
            isVisible={showPassword}
            onToggleVisible={() => setShowPassword((v) => !v)}
            autoComplete="new-password"
          />
          <PasswordField
            label="Confirm new password"
            value={confirmPassword}
            onValueChange={setConfirmPassword}
            isVisible={showConfirm}
            onToggleVisible={() => setShowConfirm((v) => !v)}
            autoComplete="new-password"
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button writeAction type="submit" variant="primary" className="max-w-full" isLoading={pwBusy} loadingText="Updating…">
            Update Password
          </Button>
        </div>
      </form>
    </div>
  )
}
