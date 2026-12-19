import type { LucideIcon } from 'lucide-react'

export type ShellPersona = 'retailer' | 'investor'

export interface AppNavItem {
  label: string
  to: string
  icon: LucideIcon
  end?: boolean
}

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
  navItems: readonly AppNavItem[]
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
