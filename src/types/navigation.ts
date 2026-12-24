export type ShellPersona = 'retailer' | 'investor'

export interface AppNavItem {
  label: string
  to: string
  end?: boolean
  sectionBasePath?: string
}

/** One menu item that opens a list of pages kept under the same address. */
export interface AppNavGroup {
  label: string
  basePath: string
  children: readonly AppNavItem[]
}

export type AppNavEntry = AppNavItem | AppNavGroup

export interface ShellContextCard {
  label: string
  title: string
  subtitle: string
  dotAriaLabel: string
}

export interface ShellUserProfile {
  initials: string
  fullName: string
}

export interface AppShellConfig {
  persona: ShellPersona
  navAriaLabel: string
  mobileNavAriaLabel: string
  navItems: readonly AppNavEntry[]
  contextCard: ShellContextCard
  fiscalLabel: string
  statusBadgeLabel: string
  user: ShellUserProfile
}

export interface MarketingAnchorItem {
  label: string
  hash: string
  to: string
}

export interface MarketingFooterLink {
  label: string
  to: string
}
