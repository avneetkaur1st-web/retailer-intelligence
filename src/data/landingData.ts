import { Bot, Handshake, Landmark, Package } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface LandingHighlightMetric {
  label: string
  value: string
  helper: string
}

export interface LandingFeaturePillar {
  id: string
  title: string
  description: string
  disclaimerNote?: string
  ctaLabel: string
  to: string
  icon: LucideIcon
  badgeLabel: string
}

export const LANDING_DEMO_DISCLAIMER =
  'Interactive frontend demo: metrics, AI responses, government scheme summaries and anonymized investor pitches use illustrative sample data in local browser state. There is no live POS sync, live AI API or active investor network.'

export const HERO_SAMPLE_METRICS: readonly LandingHighlightMetric[] = [
  {
    value: '₹14.82L',
    label: 'Sample monthly revenue',
    helper: 'Illustrative demo store',
  },
  {
    value: '21.5%',
    label: 'Sample net margin',
    helper: 'Illustrative demo ratio',
  },
  {
    value: '₹1.43L',
    label: 'Sample dead stock',
    helper: '18 illustrative SKUs',
  },
]

export const LANDING_FEATURE_PILLARS: readonly LandingFeaturePillar[] = [
  {
    id: 'pillar-inventory',
    title: 'Inventory intelligence',
    description:
      'Upload CSV or Excel sheets with flexible column mapping, automated low-stock and dead-stock rules, and SKU-level margin tracking.',
    ctaLabel: 'Open inventory',
    to: '/inventory',
    icon: Package,
    badgeLabel: 'CSV / XLSX demo',
  },
  {
    id: 'pillar-copilot',
    title: 'Bilingual AI co-pilot',
    description:
      'Ask business questions in English or Hindi with simulated store-grounded answers and browser speech input.',
    disclaimerNote:
      'Responses are simulated locally from sample store data. No external AI API is connected.',
    ctaLabel: 'Try AI co-pilot',
    to: '/copilot',
    icon: Bot,
    badgeLabel: 'Simulated AI',
  },
  {
    id: 'pillar-schemes',
    title: 'Government scheme matcher',
    description:
      'Discover central and Maharashtra MSME credit, guarantee and digital-enablement programmes with direct official portal links.',
    disclaimerNote:
      'Scheme matches are preliminary informational guidance, not confirmed eligibility or guaranteed funding.',
    ctaLabel: 'Explore schemes',
    to: '/schemes',
    icon: Landmark,
    badgeLabel: 'Preliminary info',
  },
  {
    id: 'pillar-marketplace',
    title: 'Blind pitch and approvals',
    description:
      'Preview anonymized business pitches alongside an owner-only consent workflow where identity disclosure stays gated.',
    disclaimerNote:
      'Anonymization and owner-consent disclosure are simulated frontend behavior. No legally binding NDA or backend security is active.',
    ctaLabel: 'View marketplace',
    to: '/marketplace',
    icon: Handshake,
    badgeLabel: 'Simulated workflow',
  },
]

export const SAMPLE_COPILOT_EXCHANGE = {
  userQuestion: 'Mere dead stock mein kitna paisa fasa hai?',
  aiAnswer:
    'Sample demo insight: dashboard summary ke hisaab se ₹1,42,800 (18 illustrative SKUs) slow-moving inventory mein locked hain, jaise Haldiram’s Royal Mithai 1kg (₹48,600, 92 days unsold). Bundle discount try karke cashflow release karein.',
}
