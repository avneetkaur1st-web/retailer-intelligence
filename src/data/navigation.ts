import {
  Bot,
  CalendarClock,
  ChartNoAxesColumn,
  ClipboardCheck,
  Factory,
  HandCoins,
  Handshake,
  Landmark,
  LayoutDashboard,
  Package,
  ReceiptText,
  ShieldCheck,
  ShoppingCart,
  Users,
  Wallet,
} from 'lucide-react'
import { getFiscalLabel } from '../utils/dateLabels.ts'
import type {
  AppNavItem,
  AppShellConfig,
  MarketingAnchorItem,
  MarketingFooterLink,
} from '../types/navigation.ts'

export const MARKETING_ANCHOR_LINKS: readonly MarketingAnchorItem[] = [
  { label: 'Platform', hash: '#features', to: '/#features' },
  { label: 'AI Co-Pilot', hash: '#copilot', to: '/#copilot' },
  { label: 'Investor Marketplace', hash: '#marketplace', to: '/#marketplace' },
]

export const MARKETING_FOOTER_LINKS: readonly MarketingFooterLink[] = [
  { label: 'Retailer Dashboard', to: '/dashboard' },
  { label: 'Inventory', to: '/inventory' },
  { label: 'AI Co-Pilot', to: '/copilot' },
  { label: 'Government Schemes', to: '/schemes' },
  { label: 'Blind Pitch Marketplace', to: '/marketplace' },
]

export const RETAILER_NAV_ITEMS: readonly AppNavItem[] = [
  {
    label: 'Retailer Dashboard',
    to: '/dashboard',
    icon: LayoutDashboard,
    end: true,
  },
  {
    label: 'POS Checkout',
    to: '/pos',
    icon: ShoppingCart,
    end: true,
  },
  {
    label: 'Sales History',
    to: '/sales',
    icon: ReceiptText,
    end: true,
  },
  {
    label: 'AI Co-Pilot',
    to: '/copilot',
    icon: Bot,
    end: true,
  },
  {
    label: 'Inventory Management',
    to: '/inventory',
    icon: Package,
    end: true,
  },
  {
    label: 'Production',
    to: '/production',
    icon: Factory,
    end: true,
  },
  {
    label: 'Staff',
    to: '/staff',
    icon: Users,
    end: true,
  },
  {
    label: 'Attendance',
    to: '/staff/attendance',
    icon: CalendarClock,
    end: true,
  },
  {
    label: 'Payroll',
    to: '/staff/payroll',
    icon: Wallet,
    end: true,
  },
  {
    label: 'Staff Expenses',
    to: '/staff/expenses',
    icon: HandCoins,
    end: true,
  },
  {
    label: 'Staff Reports',
    to: '/staff/reports',
    icon: ChartNoAxesColumn,
    end: true,
  },
  {
    label: 'Government Schemes',
    to: '/schemes',
    icon: Landmark,
    end: true,
  },
  {
    label: 'Investor Approvals',
    to: '/approvals',
    icon: ShieldCheck,
    end: true,
  },
]

export const INVESTOR_NAV_ITEMS: readonly AppNavItem[] = [
  {
    label: 'Deal Discovery',
    to: '/marketplace',
    icon: Handshake,
    end: true,
  },
  {
    label: 'My Submitted Interests',
    to: '/marketplace/interests',
    icon: ClipboardCheck,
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
