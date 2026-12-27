import { Suspense } from 'react'
import { PageLoading } from '../ui/PageLoading.tsx'
import type { ReactNode } from 'react'
import { retailerShellConfig } from '../../data/navigation.ts'
import { useOptionalBusiness } from '../../hooks/useBusiness.ts'
import { AppShellFrame, type AppShellMaxWidth } from './AppShellFrame.tsx'

export interface RetailerAppShellProps {
  pageTitle: string
  maxWidth?: AppShellMaxWidth
  children: ReactNode
}

export function RetailerAppShell({
  pageTitle,
  maxWidth = '1440',
  children,
}: RetailerAppShellProps) {
  const businessModel = useOptionalBusiness()?.business?.businessModel
  return (
    <AppShellFrame
      config={retailerShellConfig(businessModel)}
      pageTitle={pageTitle}
      maxWidth={maxWidth}
    >
      <Suspense fallback={<PageLoading />}>{children}</Suspense>
    </AppShellFrame>
  )
}
