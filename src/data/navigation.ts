import { getFiscalLabel } from '../utils/dateLabels.ts'
import type { BusinessModel } from '../types/business.ts'
import type {
  AppNavEntry,
  AppNavItem,
  AppShellConfig,
  MarketingAnchorItem,
  MarketingFooterLink,
} from '../types/navigation.ts'

export const MARKETING_ANCHOR_LINKS: readonly MarketingAnchorItem[] = [
  { label: 'Platform', hash: '#features', to: '/#features' },
  { label: 'AI assistant', hash: '#copilot', to: '/#copilot' },
  { label: 'Investors', hash: '#marketplace', to: '/#marketplace' },
]

export const MARKETING_FOOTER_LINKS: readonly MarketingFooterLink[] = [
  { label: 'Retailer Dashboard', to: '/dashboard' },
  { label: 'Inventory', to: '/inventory' },
  { label: 'AI Co-Pilot', to: '/copilot' },
  { label: 'Government Schemes', to: '/schemes' },
  { label: 'Blind Pitch Marketplace', to: '/marketplace' },
]

export const RETAILER_NAV_ITEMS: readonly AppNavEntry[] = [
  {
    label: 'Retailer Dashboard',
    to: '/dashboard',
    end: true,
  },
  {
    label: 'POS Checkout',
    to: '/pos',
    end: true,
  },
  {
    label: 'Sales History',
    to: '/sales',
    end: true,
  },
  {
    label: 'AI Co-Pilot',
    to: '/copilot',
    end: true,
  },
  {
    label: 'Inventory Management',
    to: '/inventory',
    end: true,
  },
  {
    label: 'Production',
    to: '/production',
    end: true,
  },
  {
    label: 'Staff',
    basePath: '/staff',
    children: [
      { label: 'People', to: '/staff', end: true },
      { label: 'Attendance', to: '/staff/attendance', end: true },
      { label: 'Payroll', to: '/staff/payroll', end: true },
      { label: 'Expenses', to: '/staff/expenses', end: true },
      { label: 'Staff Reports', to: '/staff/reports', end: true },
    ],
  },
  {
    label: 'Operating Expenses',
    to: '/operating-expenses',
    end: true,
  },
  {
    label: 'Market Intelligence',
    to: '/market/competitors',
    end: true,
    sectionBasePath: '/market',
  },
  {
    label: 'Government Schemes',
    to: '/schemes',
    end: true,
  },
  {
    label: 'Investor Approvals',
    to: '/approvals',
    end: true,
  },
]

export const INVESTOR_NAV_ITEMS: readonly AppNavItem[] = [
  {
    label: 'Deal Discovery',
    to: '/marketplace',
    end: true,
  },
  {
    label: 'My Submitted Interests',
    to: '/marketplace/interests',
    end: true,
  },
]

/** Fictional demo store & owner profile for the Retailer frontend demo shell. */
export const RETAILER_SHELL_CONFIG: AppShellConfig = {
  persona: 'retailer',
  navAriaLabel: 'Retailer navigation',
  mobileNavAriaLabel: 'Mobile retailer navigation',
  navItems: RETAILER_NAV_ITEMS,
  contextCard: {
    label: 'Active Store',
    title: 'Shree Ganesh Supermart',
    subtitle: 'Pune, MH • Demo Retailer Profile',
    dotAriaLabel: 'Demo store active',
  },
  fiscalLabel: getFiscalLabel(),
  statusBadgeLabel: 'POS Live',
  user: {
    initials: 'RK',
    fullName: 'Rajesh Kulkarni',
  },
}

const TRADING_SHELL_CONFIG: AppShellConfig = {
  ...RETAILER_SHELL_CONFIG,
  navItems: RETAILER_NAV_ITEMS.filter((entry) => !('to' in entry) || entry.to !== '/production'),
}

/** Production is in the menu only when the shop has turned manufacturing on. */
export const retailerShellConfig = (businessModel: BusinessModel | undefined): AppShellConfig =>
  businessModel === 'manufacturing' ? RETAILER_SHELL_CONFIG : TRADING_SHELL_CONFIG

/** Fictional demo investor profile for the Investor frontend demo shell. */
export const INVESTOR_SHELL_CONFIG: AppShellConfig = {
  persona: 'investor',
  navAriaLabel: 'Investor navigation',
  mobileNavAriaLabel: 'Mobile investor navigation',
  navItems: INVESTOR_NAV_ITEMS,
  contextCard: {
    label: 'Investor Account',
    title: 'Bharat Kirana Ventures',
    subtitle: 'Mumbai • Demo Investor Account',
    dotAriaLabel: 'Demo investor account active',
  },
  fiscalLabel: getFiscalLabel(),
  statusBadgeLabel: 'NDA Protected',
  user: {
    initials: 'AM',
    fullName: 'Arjun Mehta',
  },
}
