import type { AppShellConfig } from '../../types/navigation.ts'
import type { ShellAccountSummary } from './AppShellFrame.tsx'
import { BrandLogo } from './BrandLogo.tsx'
import { SidebarContent } from './SidebarContent.tsx'

export interface SidebarProps {
  config: AppShellConfig
  account: ShellAccountSummary
  onSignOut: () => void
  isSigningOut?: boolean
}

export function Sidebar({
  config,
  account,
  onSignOut,
  isSigningOut = false,
}: SidebarProps) {
  return (
    <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 min-h-screen bg-surface text-on-surface border-r border-outline-variant p-gutter-md justify-between gap-gutter-lg">
      <div className="flex flex-col gap-gutter-lg flex-1">
        <div className="pl-gutter-sm pr-gutter-md pt-gutter-sm">
          <BrandLogo size="sm" to="/" />
        </div>
        <div className="flex-1 flex flex-col justify-between gap-gutter-lg">
          <SidebarContent
            config={config}
            account={account}
            onSignOut={onSignOut}
            isSigningOut={isSigningOut}
          />
        </div>
      </div>
    </aside>
  )
}
