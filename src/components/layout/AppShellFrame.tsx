import { useCallback, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { DemoBanner } from '../../demo/DemoBanner.tsx'
import { exitDemo } from '../../demo/exitDemo.ts'
import { isDemoTab } from '../../demo/demoMode.ts'
import { useAuth } from '../../hooks/useAuth.ts'
import { useOptionalBusiness } from '../../hooks/useBusiness.ts'
import type { AppShellConfig } from '../../types/navigation.ts'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { InvestorHeader } from './InvestorHeader.tsx'
import { MobileDrawer } from './MobileDrawer.tsx'
import { Sidebar } from './Sidebar.tsx'
import { TopHeader } from './TopHeader.tsx'

export type AppShellMaxWidth = '1440' | '6xl'

export interface ShellAccountSummary {
  readonly displayName: string
  readonly initials: string
  readonly organizationTitle: string
  readonly accountSubtitle: string
  readonly isLoading: boolean
}

export interface AppShellFrameProps {
  config: AppShellConfig
  pageTitle: string
  maxWidth?: AppShellMaxWidth
  children: ReactNode
}

const MAX_WIDTH_CLASSES: Record<AppShellMaxWidth, string> = {
  '1440': 'max-w-[1440px]',
  '6xl': 'max-w-6xl',
}

function deriveUserInitials(
  fullName: string | undefined,
  email: string | null | undefined,
  isLoading: boolean,
): string {
  if (isLoading) return '…'
  const cleaned = (fullName ?? '').replace(/\([^)]*\)/g, ' ').trim()
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
    }
    return parts[0].slice(0, 2).toUpperCase()
  }
  const emailClean = email?.trim() ?? ''
  if (emailClean) {
    return emailClean.slice(0, 2).toUpperCase()
  }
  return 'U'
}

export function AppShellFrame({
  config,
  pageTitle,
  maxWidth = '1440',
  children,
}: AppShellFrameProps) {
  const navigate = useNavigate()
  const { user, profile, isLoading, isProfileLoading, profileError, signOut } =
    useAuth()
  const businessContext = useOptionalBusiness()
  const activeBusiness =
    config.persona === 'retailer' ? (businessContext?.business ?? null) : null

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const isSigningOutRef = useRef(false)
  const drawerId = useId()

  const loadingAccount =
    isLoading ||
    isProfileLoading ||
    (config.persona === 'retailer' && Boolean(businessContext?.isBusinessLoading))

  const accountSummary = useMemo<ShellAccountSummary>(() => {
    const displayName = loadingAccount
      ? 'Loading…'
      : profile?.fullName.trim() || user?.email || 'Account User'

    const initials = deriveUserInitials(
      profile?.fullName,
      user?.email,
      loadingAccount,
    )

    const organizationTitle = loadingAccount
      ? 'Loading profile…'
      : activeBusiness?.storeName ||
        profile?.organizationName.trim() ||
        (profile?.role === 'investor'
          ? 'Investor Account'
          : 'Retailer Account')

    const accountSubtitle = loadingAccount
      ? 'Syncing account details'
      : profileError
        ? 'Profile unavailable'
        : activeBusiness
          ? `${activeBusiness.city}, ${activeBusiness.state}, Retailer`
          : `${profile?.email ?? profile?.phone ?? displayName}, ${
              profile?.role === 'investor' ? 'Investor' : 'Retailer'
            }`

    return {
      displayName,
      initials,
      organizationTitle,
      accountSubtitle,
      isLoading: loadingAccount,
    }
  }, [loadingAccount, profile, user?.email, profileError, activeBusiness])

  const handleSignOut = useCallback(async () => {
    if (isSigningOutRef.current) return
    isSigningOutRef.current = true
    setIsSigningOut(true)
    setSignOutError(null)

    if (isDemoTab()) {
      await exitDemo()
      return
    }

    try {
      const { error } = await signOut()
      if (error) {
        setSignOutError(error.message || 'Could not sign out. Please retry.')
        return
      }
      setIsMobileMenuOpen(false)
      navigate('/auth?mode=login', { replace: true })
    } finally {
      isSigningOutRef.current = false
      setIsSigningOut(false)
    }
  }, [navigate, signOut])

  // Investors have a dark bar with their links instead of the shop's side menu.
  const isInvestor = config.persona === 'investor'
  const Header = isInvestor ? InvestorHeader : TopHeader

  return (
    <div className="min-h-screen bg-surface text-on-surface flex">
      {isInvestor ? null : (
        <Sidebar
          config={config}
          account={accountSummary}
          onSignOut={() => {
            void handleSignOut()
          }}
          isSigningOut={isSigningOut}
        />
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <Header
          pageTitle={pageTitle}
          config={config}
          account={accountSummary}
          isMobileMenuOpen={isMobileMenuOpen}
          drawerId={drawerId}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          onSignOut={() => {
            void handleSignOut()
          }}
          isSigningOut={isSigningOut}
        />

        <main
          className={`flex-1 p-gutter-md sm:p-gutter-lg ${MAX_WIDTH_CLASSES[maxWidth]} w-full mx-auto flex flex-col gap-gutter-lg ${isDemoTab() ? 'pb-24' : ''}`}
        >
          {signOutError ? (
            <StatusBanner tone="error" description={signOutError} />
          ) : null}
          {children}
        </main>
      </div>

      {isDemoTab() ? <DemoBanner /> : null}

      <MobileDrawer
        id={drawerId}
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        config={config}
        account={accountSummary}
        onSignOut={() => {
          void handleSignOut()
        }}
        isSigningOut={isSigningOut}
      />
    </div>
  )
}
