import { isDemoTab } from '../demo/demoMode.ts'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useAuth } from '../hooks/useAuth.ts'
import { supabase } from '../lib/supabase.ts'
import type {
  AnnualTurnoverBand,
  BusinessCategory,
  BusinessModel,
  BusinessContextValue,
  BusinessRecord,
  CreateBusinessInput,
  CreateBusinessResult,
  EnterpriseStage,
} from '../types/business.ts'
import {
  mapBusinessDatabaseError,
  validateCreateBusinessInput,
} from '../utils/businessValidation.ts'
import { BusinessContext } from './businessStore.ts'

interface BusinessRow {
  id: string
  owner_user_id: string
  store_name: string
  legal_name: string
  owner_name: string
  business_category: BusinessCategory
  enterprise_stage: EnterpriseStage
  business_model?: BusinessModel
  city: string
  state: string
  latitude?: number | string | null
  longitude?: number | string | null
  annual_turnover_band: AnnualTurnoverBand
  nic_code: string | null
  udyam_registered: boolean
  fssai_applicable: boolean
  contact_email: string | null
  contact_phone: string | null
  default_reorder_threshold: number
  dead_stock_min_days: number
  healthy_bar_multiplier: number
  is_active: boolean
  archived_at: string | null
  created_at: string
  updated_at: string
}

interface BusinessFetchState {
  readonly userId: string | null
  readonly business: BusinessRecord | null
  readonly error: string | null
  readonly resolved: boolean
}

const BUSINESS_SELECT_COLUMNS =
  'id, owner_user_id, store_name, legal_name, owner_name, business_category, enterprise_stage, business_model, city, state, annual_turnover_band, nic_code, udyam_registered, fssai_applicable, contact_email, contact_phone, default_reorder_threshold, dead_stock_min_days, healthy_bar_multiplier, is_active, archived_at, created_at, updated_at'

const BUSINESS_SELECT_COLUMNS_WITH_COORDS = `${BUSINESS_SELECT_COLUMNS}, latitude, longitude`

function parseCoordinate(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : null
}

function isMissingCoordinateColumnError(error: { code?: string; message?: string }): boolean {
  const msg = (error.message ?? '').toLowerCase()
  return (
    (error.code === '42703' || error.code === 'PGRST204') &&
    (msg.includes('latitude') || msg.includes('longitude'))
  )
}

function mapBusinessRow(row: BusinessRow): BusinessRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    storeName: row.store_name,
    legalName: row.legal_name,
    ownerName: row.owner_name,
    businessCategory: row.business_category,
    enterpriseStage: row.enterprise_stage,
    businessModel: row.business_model ?? 'trading',
    city: row.city,
    state: row.state,
    latitude: parseCoordinate(row.latitude),
    longitude: parseCoordinate(row.longitude),
    annualTurnoverBand: row.annual_turnover_band,
    nicCode: row.nic_code,
    udyamRegistered: row.udyam_registered,
    fssaiApplicable: row.fssai_applicable,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    defaultReorderThreshold: row.default_reorder_threshold,
    deadStockMinDays: row.dead_stock_min_days,
    healthyBarMultiplier: row.healthy_bar_multiplier,
    isActive: row.is_active,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function fetchActiveBusiness(
  client: SupabaseClient,
  userId: string,
): Promise<{ business: BusinessRecord | null; error: string | null }> {
  // A demo visitor does not own the demo business; RLS returns only that one.
  const ownerFilter: Record<string, string> = isDemoTab() ? {} : { owner_user_id: userId }
  try {
    const initial = await client
      .from('businesses')
      .select(BUSINESS_SELECT_COLUMNS_WITH_COORDS)
      .match(ownerFilter)
      .eq('is_active', true)
      .is('archived_at', null)
      .maybeSingle()

    let row = initial.data as BusinessRow | null
    let error = initial.error

    if (error && isMissingCoordinateColumnError(error)) {
      const fallback = await client
        .from('businesses')
        .select(BUSINESS_SELECT_COLUMNS)
        .match(ownerFilter)
        .eq('is_active', true)
        .is('archived_at', null)
        .maybeSingle()
      row = fallback.data as BusinessRow | null
      error = fallback.error
    }

    if (error) {
      return {
        business: null,
        error: mapBusinessDatabaseError(error),
      }
    }

    if (!row) {
      return { business: null, error: null }
    }

    return {
      business: mapBusinessRow(row),
      error: null,
    }
  } catch (err: unknown) {
    return {
      business: null,
      error: mapBusinessDatabaseError(err),
    }
  }
}

const EMPTY_BUSINESS_STATE: BusinessFetchState = {
  userId: null,
  business: null,
  error: null,
  resolved: false,
}

const UNAUTHENTICATED_BUSINESS_CONTEXT: BusinessContextValue = {
  business: null,
  isBusinessLoading: false,
  businessError: null,
  refreshBusiness: async () => null,
  createBusiness: async () => ({
    business: null,
    error: 'Authenticated retailer account required before creating a business.',
  }),
}

interface BusinessSessionScopeProps {
  userId: string
  children: ReactNode
}

function BusinessSessionScope({ userId, children }: BusinessSessionScopeProps) {
  const [fetchState, setFetchState] = useState<BusinessFetchState>(
    EMPTY_BUSINESS_STATE,
  )
  const requestSeqRef = useRef(0)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const client = supabase
    if (!client) {
      return
    }

    let isCancelled = false
    const requestId = ++requestSeqRef.current

    void fetchActiveBusiness(client, userId).then((result) => {
      if (
        isCancelled ||
        !isMountedRef.current ||
        requestId !== requestSeqRef.current
      ) {
        return
      }
      setFetchState({
        userId,
        business: result.business,
        error: result.error,
        resolved: true,
      })
    })

    return () => {
      isCancelled = true
    }
  }, [userId])

  const refreshBusiness = useCallback(async (): Promise<BusinessRecord | null> => {
    const client = supabase
    if (!client) {
      return null
    }

    const requestId = ++requestSeqRef.current
    setFetchState((prev) => ({
      userId,
      business: prev.userId === userId ? prev.business : null,
      error: null,
      resolved: prev.userId === userId && prev.business !== null,
    }))

    const result = await fetchActiveBusiness(client, userId)
    if (isMountedRef.current && requestId === requestSeqRef.current) {
      setFetchState({
        userId,
        business: result.business,
        error: result.error,
        resolved: true,
      })
    }

    return result.business
  }, [userId])

  const createBusiness = useCallback(
    async (input: CreateBusinessInput): Promise<CreateBusinessResult> => {
      const client = supabase
      if (!client) {
        return {
          business: null,
          error: 'Supabase client is not configured.',
        }
      }

      const validationError = validateCreateBusinessInput(input)
      if (validationError) {
        return {
          business: null,
          error: validationError,
        }
      }

      // Send only columns permitted by 002_stage7b_business_inventory.sql GRANT INSERT.
      const insertPayload = {
        owner_user_id: userId,
        store_name: input.storeName.trim(),
        legal_name: input.legalName.trim(),
        owner_name: input.ownerName.trim(),
        business_category: input.businessCategory,
        enterprise_stage: input.enterpriseStage,
        business_model: input.businessModel ?? 'trading',
        city: input.city.trim(),
        state: input.state.trim(),
        annual_turnover_band: input.annualTurnoverBand,
        nic_code: input.nicCode.trim() || null,
        udyam_registered: input.udyamRegistered,
        fssai_applicable: input.fssaiApplicable,
        contact_email: input.contactEmail.trim() || null,
        contact_phone: input.contactPhone.trim() || null,
      }

      try {
        const { data, error } = await client
          .from('businesses')
          .insert(insertPayload)
          .select(BUSINESS_SELECT_COLUMNS)
          .single()

        if (error) {
          if (error.code === '23505') {
            const existing = await fetchActiveBusiness(client, userId)
            if (isMountedRef.current && existing.business) {
              requestSeqRef.current += 1
              setFetchState({
                userId,
                business: existing.business,
                error: null,
                resolved: true,
              })
              return {
                business: existing.business,
                error: null,
                alreadyExisted: true,
              }
            }
          }
          return {
            business: null,
            error: mapBusinessDatabaseError(error),
          }
        }

        const created = mapBusinessRow(data as BusinessRow)
        if (isMountedRef.current) {
          requestSeqRef.current += 1
          setFetchState({
            userId,
            business: created,
            error: null,
            resolved: true,
          })
        }

        return {
          business: created,
          error: null,
        }
      } catch (err: unknown) {
        return {
          business: null,
          error: mapBusinessDatabaseError(err),
        }
      }
    },
    [userId],
  )

  const isCurrentResolved =
    supabase !== null && fetchState.resolved && fetchState.userId === userId

  const value = useMemo<BusinessContextValue>(
    () => ({
      business: isCurrentResolved ? fetchState.business : null,
      isBusinessLoading: supabase !== null && !isCurrentResolved,
      businessError:
        supabase === null
          ? 'Supabase client is not configured.'
          : isCurrentResolved
            ? fetchState.error
            : null,
      refreshBusiness,
      createBusiness,
    }),
    [
      isCurrentResolved,
      fetchState.business,
      fetchState.error,
      refreshBusiness,
      createBusiness,
    ],
  )

  return (
    <BusinessContext.Provider value={value}>{children}</BusinessContext.Provider>
  )
}

export function BusinessProvider({ children }: { children: ReactNode }) {
  const {
    user,
    profile,
    role,
    isLoading,
    isRecoveryMode,
    profileError,
  } = useAuth()

  const canScopeRetailerBusiness =
    !isLoading &&
    !isRecoveryMode &&
    !profileError &&
    user !== null &&
    profile !== null &&
    role === 'retailer' &&
    profile.id === user.id

  if (!canScopeRetailerBusiness || !user) {
    return (
      <BusinessContext.Provider value={UNAUTHENTICATED_BUSINESS_CONTEXT}>
        {children}
      </BusinessContext.Provider>
    )
  }

  return (
    <BusinessSessionScope key={user.id} userId={user.id}>
      {children}
    </BusinessSessionScope>
  )
}
