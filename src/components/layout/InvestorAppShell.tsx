import type { ReactNode } from 'react'
import { INVESTOR_SHELL_CONFIG } from '../../data/navigation.ts'
import { AppShellFrame } from './AppShellFrame.tsx'

export interface InvestorAppShellProps {
  pageTitle?: string
  children: ReactNode
}

export function InvestorAppShell({
  pageTitle = 'Blind Pitch Marketplace',
  children,
}: InvestorAppShellProps) {
  return (
    <AppShellFrame
      config={INVESTOR_SHELL_CONFIG}
      pageTitle={pageTitle}
      maxWidth="1440"
    >
      {children}
    </AppShellFrame>
  )
}
