import { Loader2, LogOut, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.ts'
import { useBusiness } from '../../hooks/useBusiness.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { AuthCardLayout } from './AuthCardLayout.tsx'

export interface RequireBusinessSetupProps {
  children?: ReactNode
}

export function RequireBusinessSetup({ children }: RequireBusinessSetupProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { signOut } = useAuth()
  const { business, isBusinessLoading, businessError, refreshBusiness } =
    useBusiness()

  const [isRetrying, setIsRetrying] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  if (isBusinessLoading) {
    return (
      <AuthCardLayout
        eyebrow="STORE WORKSPACE"
        title="Checking Business Setup"
        description="Verifying your active store profile before opening your retailer workspace."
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
        title="Unable to Verify Store Setup"
        description="We could not verify your retailer business record in Supabase."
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
              if (isSigningOut) return
              setIsSigningOut(true)
              void signOut().then(({ error }) => {
                if (!isMountedRef.current) return
                setIsSigningOut(false)
                if (!error) {
                  navigate('/auth?mode=login', { replace: true })
                }
              })
            }}
          >
            Sign Out
          </Button>
        </div>
      </AuthCardLayout>
    )
  }

  if (!business) {
    const requestedPath = `${location.pathname}${location.search}${location.hash}`
    return (
      <Navigate
        to="/business-setup"
        state={{ from: requestedPath }}
        replace
      />
    )
  }

  return <>{children ?? <Outlet />}</>
}
