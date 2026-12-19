import type { ReactNode } from 'react'
import { RETAILER_SHELL_CONFIG } from '../../data/navigation.ts'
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
  return (
    <AppShellFrame
      config={RETAILER_SHELL_CONFIG}
      pageTitle={pageTitle}
      maxWidth={maxWidth}
    >
      {children}
    </AppShellFrame>
  )
}
