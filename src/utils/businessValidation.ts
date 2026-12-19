import type { SelectOption } from '../components/ui/SelectInput.tsx'
import type {
  AnnualTurnoverBand,
  BusinessCategory,
  CreateBusinessInput,
  EnterpriseStage,
} from '../types/business.ts'
import { isValidEmail } from './authValidation.ts'

export const BUSINESS_CATEGORY_OPTIONS: readonly SelectOption<BusinessCategory>[] =
  [
    { value: 'fmcg_kirana', label: 'FMCG & Kirana Store' },
    { value: 'food_cold_chain', label: 'Food Processing & Cold Chain' },
    { value: 'pharmacy_wellness', label: 'Pharmacy & Wellness' },
    { value: 'electronics', label: 'Consumer Electronics & Audio' },
    { value: 'apparel', label: 'Apparel & Lifestyle' },
    { value: 'other', label: 'Other Retail Trade' },
  ]

export const ENTERPRISE_STAGE_OPTIONS: readonly SelectOption<EnterpriseStage>[] =
  [
    { value: 'existing_unit', label: 'Existing Retail Store' },
    { value: 'new_venture', label: 'New Venture / Launching Soon' },
  ]

export const ANNUAL_TURNOVER_BAND_OPTIONS: readonly SelectOption<AnnualTurnoverBand>[] =
  [
    { value: 'under_40l', label: 'Under ₹40 Lakhs' },
    { value: '40l_to_1cr', label: '₹40 Lakhs – ₹1 Crore' },
    { value: '1cr_to_5cr', label: '₹1 Crore – ₹5 Crore' },
    { value: 'above_5cr', label: 'Above ₹5 Crore' },
  ]

const VALID_CATEGORIES = new Set<BusinessCategory>([
  'fmcg_kirana',
  'pharmacy_wellness',
  'electronics',
  'apparel',
  'food_cold_chain',
  'other',
])

const VALID_STAGES = new Set<EnterpriseStage>(['new_venture', 'existing_unit'])

const VALID_TURNOVER_BANDS = new Set<AnnualTurnoverBand>([
  'under_40l',
  '40l_to_1cr',
  '1cr_to_5cr',
  'above_5cr',
])

const NIC_CODE_REGEX = /^[0-9]{2,5}$/

export function validateCreateBusinessInput(
  input: CreateBusinessInput,
): string | null {
  const storeName = input.storeName.trim()
  if (storeName.length < 2 || storeName.length > 160) {
    return 'Store display name must be between 2 and 160 characters.'
  }

  const legalName = input.legalName.trim()
  if (legalName.length < 2 || legalName.length > 200) {
    return 'Registered legal business name must be between 2 and 200 characters.'
  }

  const ownerName = input.ownerName.trim()
  if (ownerName.length < 2 || ownerName.length > 160) {
    return 'Owner or primary contact name must be between 2 and 160 characters.'
  }

  if (!VALID_CATEGORIES.has(input.businessCategory)) {
    return 'Select a valid business category.'
  }

  if (!VALID_STAGES.has(input.enterpriseStage)) {
    return 'Select a valid enterprise stage.'
  }

  const city = input.city.trim()
  if (city.length < 2 || city.length > 100) {
    return 'City must be between 2 and 100 characters.'
  }

  const state = input.state.trim()
  if (state.length < 2 || state.length > 100) {
    return 'State must be between 2 and 100 characters.'
  }

  if (!VALID_TURNOVER_BANDS.has(input.annualTurnoverBand)) {
    return 'Select an annual turnover band.'
  }

  const nicCode = input.nicCode.trim()
  if (nicCode && !NIC_CODE_REGEX.test(nicCode)) {
    return 'NIC code must be 2 to 5 digits (e.g., 47 or 47110), or left blank.'
  }

  const contactEmail = input.contactEmail.trim()
  if (contactEmail) {
    if (contactEmail.length > 254 || !isValidEmail(contactEmail)) {
      return 'Enter a valid business contact email address (254 characters or fewer).'
    }
  }

  const contactPhone = input.contactPhone.trim()
  if (contactPhone.length > 24) {
    return 'Business contact phone must be 24 characters or fewer.'
  }

  return null
}

export function mapBusinessDatabaseError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return 'Unable to save business details. Please try again.'
  }

  const record = error as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : ''

  if (code === '23505') {
    return 'An active business profile already exists for this retailer account.'
  }
  if (code === '42501') {
    return 'You do not have permission to perform this business action. Verify you are signed in as a retailer.'
  }
  if (code === '42P01' || message.toLowerCase().includes('businesses')) {
    if (
      message.toLowerCase().includes('does not exist') ||
      message.toLowerCase().includes('schema cache')
    ) {
      return 'The businesses database table is not available yet. Run the Stage 7B Supabase migration first.'
    }
  }
  if (message.toLowerCase().includes('failed to fetch')) {
    return 'Network error reaching Supabase. Check your connection and try again.'
  }

  return message || 'Failed to communicate with the business service.'
}
