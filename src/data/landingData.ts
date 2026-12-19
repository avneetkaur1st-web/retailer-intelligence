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
  'Interactive Frontend Demo — Metrics, AI responses, government scheme summaries, and anonymized investor pitches shown below use illustrative sample data in local browser state (no live POS sync, live AI API, or active investor network).'

export const HERO_SAMPLE_METRICS: readonly LandingHighlightMetric[] = [
  {
    value: '₹14.82L',
    label: 'Sample Monthly Revenue',
    helper: 'Illustrative demo store',
  },
  {
    value: '21.5%',
    label: 'Sample Net Margin',
    helper: 'Illustrative demo ratio',
  },
  {
    value: '₹1.43L',
    label: 'Sample Dead Stock',
    helper: '18 illustrative SKUs',
  },
]

export const LANDING_FEATURE_PILLARS: readonly LandingFeaturePillar[] = [
  {
    id: 'pillar-inventory',
    title: 'Inventory Intelligence',
    description:
      'Upload CSV or Excel sheets with flexible column mapping, automated low-stock & dead-stock status rules, and SKU-level margin tracking.',
    ctaLabel: 'Open Inventory',
    to: '/inventory',
    icon: Package,
    badgeLabel: 'CSV / XLSX Demo',
  },
  {
    id: 'pillar-copilot',
    title: 'Bilingual AI Co-Pilot',
    description:
      'Ask business questions in English or Hindi using simulated store-grounded answers and browser Web Speech voice input.',
    disclaimerNote:
      'Responses are simulated locally from sample store data — no external AI API is connected.',
    ctaLabel: 'Try AI Co-Pilot',
    to: '/copilot',
    icon: Bot,
    badgeLabel: 'Simulated AI',
  },
  {
    id: 'pillar-schemes',
    title: 'Government Scheme Matcher',
    description:
      'Discover Central and Maharashtra MSME credit, guarantee, and digital-enablement programmes with direct official government portal links.',
    disclaimerNote:
      'Scheme matches are preliminary informational guidance, not confirmed eligibility or guaranteed funding.',
    ctaLabel: 'Explore Schemes',
    to: '/schemes',
    icon: Landmark,
    badgeLabel: 'Preliminary Info',
  },
  {
    id: 'pillar-marketplace',
    title: 'Blind Pitch & Approvals',
    description:
      'Preview anonymized business pitches alongside an owner-only consent workflow where identity disclosure stays gated.',
    disclaimerNote:
      'Anonymization and owner-consent disclosure are simulated frontend behavior — no legally binding NDA or backend security is active.',
    ctaLabel: 'View Marketplace',
    to: '/marketplace',
    icon: Handshake,
    badgeLabel: 'Simulated Workflow',
  },
]

export const SAMPLE_COPILOT_EXCHANGE = {
  userQuestion: 'Mere dead stock mein kitna paisa fasa hai?',
  aiAnswer:
    'Sample Demo Insight: Dashboard summary ke hisaab se ₹1,42,800 (18 illustrative SKUs) slow-moving inventory mein locked hain — jaise Haldiram’s Royal Mithai 1kg (₹48,600, 92 days unsold). Bundle discount try karke cashflow release karein.',
}
