import type { FilterOption } from '../components/ui/FilterPills.tsx'
import type {
  AnonymizedPitchProfile,
  InterestStatusFilter,
  InvestorAccountProfile,
  InvestorInterestRequest,
  PitchSector,
  RetailerDisclosedIdentity,
} from '../types/marketplace.ts'

/**
 * Fictional frontend demo dataset for Blind Pitch Marketplace (/marketplace),
 * Investor Submitted Interests (/marketplace/interests), and Retailer Owner
 * Approvals (/approvals).
 *
 * INITIAL REQUEST MAPPING:
 * - REQ-101: Investor = Bharat Kirana Ventures (INV-BHARAT-KIRANA) -> Target = RI-4821 (status: pending)
 * - REQ-102: Investor = Sahyadri Growth NBFC (INV-SAHYADRI-NBFC) -> Target = RI-4821 (status: pending)
 * - REQ-098: Investor = Deccan Consumer Partners (INV-DECCAN-PARTNERS) -> Target = RI-4821 (status: approved_disclosure)
 *
 * ROLE PARTITIONING IN THIS FRONTEND DEMO:
 * - /approvals displays ONLY requests where targetPitchId === 'RI-4821'.
 * - /marketplace/interests displays ONLY requests where investorAccountId === 'INV-BHARAT-KIRANA'.
 * - Note: This frontend filtering is a simulated demo UI separation only and does NOT
 *   constitute real authentication, authorization, or backend security (RLS).
 */

export const CURRENT_DEMO_INVESTOR: InvestorAccountProfile = {
  id: 'INV-BHARAT-KIRANA',
  firmName: 'Bharat Kirana Ventures',
  contactName: 'Arjun Mehta',
  contactRole: 'Managing Partner',
  city: 'Mumbai',
  isDemoAccount: true,
}

export const CURRENT_DEMO_RETAILER_PITCH_ID = 'RI-4821'

export const DEMO_RETAILER_DISCLOSED_IDENTITIES: Record<
  string,
  RetailerDisclosedIdentity
> = {
  'RI-4821': {
    pitchId: 'RI-4821',
    legalStoreName: 'Shree Ganesh Supermart (Demo Business)',
    ownerAndCity: 'Rajesh Kulkarni • Pune, Maharashtra',
    sampleTaxReference: 'DEMO-TAX-27AABCS1429B1Z5 (Fictional Sample ID)',
    demoNote:
      'Simulated owner-consented disclosure shown for demo walkthrough only. No legally binding NDA has been executed.',
  },
  'RI-3194': {
    pitchId: 'RI-3194',
    legalStoreName: 'Arogya Plus Wellness Stores (Demo Business)',
    ownerAndCity: 'West India Urban Cluster',
    sampleTaxReference: 'DEMO-TAX-24SAMPLE3194Z1 (Fictional Sample ID)',
    demoNote: 'Simulated demo disclosure.',
  },
  'RI-7052': {
    pitchId: 'RI-7052',
    legalStoreName: 'SoundWave Retail Hub (Demo Business)',
    ownerAndCity: 'South India Metro Cluster',
    sampleTaxReference: 'DEMO-TAX-29SAMPLE7052Z1 (Fictional Sample ID)',
    demoNote: 'Simulated demo disclosure.',
  },
  'RI-2289': {
    pitchId: 'RI-2289',
    legalStoreName: 'Vastra Heritage Collective (Demo Business)',
    ownerAndCity: 'North-West Heritage Retail Cluster',
    sampleTaxReference: 'DEMO-TAX-08SAMPLE2289Z1 (Fictional Sample ID)',
    demoNote: 'Simulated demo disclosure.',
  },
}

export const MARKETPLACE_DEMO_NOTICE =
  'Simulated Marketplace Demo — All business profiles, revenue bands, and investor accounts are fictional sample data. Expressing interest updates local browser state only; frontend filtering is simulated demo behavior and real security requires authentication and backend RLS.'

export const MY_INTERESTS_DEMO_NOTICE =
  'Simulated Investor View (Bharat Kirana Ventures) — Shows only interests submitted by this demo investor account. Business identities stay hidden unless the owner grants consent. Frontend separation is simulated demo behavior; real access control requires backend authentication and RLS.'

export const OWNER_APPROVALS_DEMO_NOTICE =
  'Simulated Owner Consent Gate (PROFILE #RI-4821 • Shree Ganesh Supermart) — Shows incoming demo requests targeting RI-4821 only. Granting consent simulates an identity disclosure in local browser state; it does NOT create a legally binding NDA or send real emails/messages.'

export const PITCH_SECTOR_OPTIONS: readonly FilterOption<PitchSector>[] = [
  { value: 'all', label: 'All Sectors' },
  { value: 'fmcg_kirana', label: 'FMCG & Kirana' },
  { value: 'pharmacy_wellness', label: 'Pharmacy & Wellness' },
  { value: 'electronics', label: 'Electronics' },
  { value: 'apparel', label: 'Apparel' },
]

export const INTEREST_STATUS_FILTER_OPTIONS: readonly FilterOption<InterestStatusFilter>[] =
  [
    { value: 'all', label: 'All Requests' },
    { value: 'pending', label: 'Pending Review' },
    { value: 'approved_disclosure', label: 'Consent Granted' },
    { value: 'rejected', label: 'Declined / Rejected' },
  ]

export const ANONYMIZED_PITCH_PROFILES: readonly AnonymizedPitchProfile[] = [
  {
    id: 'RI-4821',
    eyebrow: 'PROFILE #RI-4821',
    sector: 'fmcg_kirana',
    sectorTitle: 'FMCG & Kirana Supermart',
    coarseLocation: 'Tier-1 West Metro • 2 Outlets',
    trustBadgeLabel: 'Anonymized • Pre-Consent Demo',
    trustBadgeVariant: 'success',
    annualRevenueRange: '₹1.8Cr – ₹2.4Cr',
    ebitdaMarginLabel: '21.5% (+4.2% YoY)',
    growthOpportunity:
      'High-repeat daily staples and private-label dry grocery mix seeking working capital to expand cold-beverage shelving and fast-moving inventory depth across two neighborhood outlets.',
    raiseAmountLabel: 'Raising ₹35L',
    raiseStructureLabel: 'Working Cap / Equity',
    defaultTicketAmountInr: 3500000,
  },
  {
    id: 'RI-3194',
    eyebrow: 'PROFILE #RI-3194',
    sector: 'pharmacy_wellness',
    sectorTitle: 'Pharmacy & Wellness Chain',
    coarseLocation: 'West India Urban • 3 High-Street Stores',
    trustBadgeLabel: 'Anonymized • Pre-Consent Demo',
    trustBadgeVariant: 'success',
    annualRevenueRange: '₹3.2Cr – ₹4.0Cr',
    ebitdaMarginLabel: '24.0% (+6.1% YoY)',
    growthOpportunity:
      'Chronic-care prescription repeat base with OTC wellness assortment looking to add centralized cold-chain replenishment and a fourth high-density residential dispensary.',
    raiseAmountLabel: 'Raising ₹60L',
    raiseStructureLabel: 'Revenue Share',
    defaultTicketAmountInr: 6000000,
  },
  {
    id: 'RI-7052',
    eyebrow: 'PROFILE #RI-7052',
    sector: 'electronics',
    sectorTitle: 'Consumer Electronics & Audio',
    coarseLocation: 'South India Metro • Flagship Showroom',
    trustBadgeLabel: 'Top 5% Demo Velocity',
    trustBadgeVariant: 'accent',
    annualRevenueRange: '₹4.5Cr – ₹6.0Cr',
    ebitdaMarginLabel: '16.8% (+2.9% YoY)',
    growthOpportunity:
      'Authorized multi-brand audio and smart-appliance retailer seeking seasonal inventory line financing ahead of peak festive electronics demand.',
    raiseAmountLabel: 'Raising ₹1.1Cr',
    raiseStructureLabel: 'Inventory Line',
    defaultTicketAmountInr: 11000000,
  },
  {
    id: 'RI-2289',
    eyebrow: 'PROFILE #RI-2289',
    sector: 'apparel',
    sectorTitle: 'Ethnic & Everyday Apparel',
    coarseLocation: 'North-West Retail Hub • Heritage Market',
    trustBadgeLabel: 'Anonymized • Pre-Consent Demo',
    trustBadgeVariant: 'success',
    annualRevenueRange: '₹95L – ₹1.4Cr',
    ebitdaMarginLabel: '28.2% (+5.4% YoY)',
    growthOpportunity:
      'Curated festive and everyday ethnic wear boutique planning digital catalogue onboarding and a mezzanine bridal trial studio expansion.',
    raiseAmountLabel: 'Raising ₹25L',
    raiseStructureLabel: 'Seed Equity',
    defaultTicketAmountInr: 2500000,
  },
]

export const INITIAL_INVESTOR_REQUESTS: readonly InvestorInterestRequest[] = [
  {
    id: 'REQ-101',
    targetPitchId: 'RI-4821',
    targetPitchTitle: 'FMCG & Kirana Supermart',
    investorAccountId: 'INV-BHARAT-KIRANA',
    investorName: 'Arjun Mehta',
    investorRole: 'Managing Partner',
    investorFirm: 'Bharat Kirana Ventures',
    investorCity: 'Mumbai',
    proposedAmountInr: 3500000,
    proposedTermsSummary: '₹35,00,000 • Working Cap / Minority Equity',
    thesis:
      'Strong neighborhood staple repeat frequency and healthy illustrative margins. Seeking anonymized unit-economics review and store visit following owner consent.',
    submittedAtLabel: '16 Dec 2026 • 11:20 AM (Demo)',
    status: 'pending',
  },
  {
    id: 'REQ-102',
    targetPitchId: 'RI-4821',
    targetPitchTitle: 'FMCG & Kirana Supermart',
    investorAccountId: 'INV-SAHYADRI-NBFC',
    investorName: 'Neha Deshmukh',
    investorRole: 'VP, Retail Credit',
    investorFirm: 'Sahyadri Growth NBFC',
    investorCity: 'Pune',
    proposedAmountInr: 4000000,
    proposedTermsSummary: '₹40,00,000 • Revolving Inventory Credit Line',
    thesis:
      'Interested in providing a flexible distributor-linked inventory credit line against fast-moving FMCG receivables with non-dilutive terms.',
    submittedAtLabel: '15 Dec 2026 • 04:45 PM (Demo)',
    status: 'pending',
  },
  {
    id: 'REQ-098',
    targetPitchId: 'RI-4821',
    targetPitchTitle: 'FMCG & Kirana Supermart',
    investorAccountId: 'INV-DECCAN-PARTNERS',
    investorName: 'Vikramaditya Rao',
    investorRole: 'Principal',
    investorFirm: 'Deccan Consumer Partners',
    investorCity: 'Hyderabad',
    proposedAmountInr: 3500000,
    proposedTermsSummary: '₹35,00,000 • Structured Growth Equity',
    thesis:
      'Focused on regional modern-kirana expansion across Tier-1 Maharashtra corridors. Owner previously granted simulated disclosure consent for initial diligence.',
    submittedAtLabel: '12 Dec 2026 • 02:15 PM (Demo)',
    status: 'approved_disclosure',
    consentRecordedDateLabel: '12 Dec 2026 (Demo)',
  },
]
