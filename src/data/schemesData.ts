import type { FilterOption } from '../components/ui/FilterPills.tsx'
import type { SelectOption } from '../components/ui/SelectInput.tsx'
import type {
  GovernmentScheme,
  RetailerDemoMatchProfile,
  SchemeBusinessCategory,
  SchemeGovernanceFilter,
  SchemeLocationFilter,
  SchemeType,
} from '../types/schemes.ts'

/**
 * Fictional demo retailer profile and official-source-verified government
 * scheme reference catalog for /schemes.
 *
 * IMPORTANT SAFETY & ACCURACY NOTES:
 * - The store profile ("Shree Ganesh Supermart") is fictional demo data.
 * - Matches are preliminary informational matches only, NOT guaranteed
 *   eligibility or loan/subsidy sanction.
 * - No Aadhaar, PAN, GSTIN, or bank details are collected or submitted here.
 * - Lender-specific interest rates, fee slabs, DIC activity approvals, and live
 *   intake windows require confirmation on the official government portal or
 *   with the participating bank / Nodal Agency.
 */

export const SCHEMES_DEMO_NOTICE =
  'Illustrative Demo Profile — Store details for Shree Ganesh Supermart and scheme match indicators below are sample informational guidance only. Final eligibility is determined strictly by the respective Government portal, Nodal Agency, or lending bank. No Aadhaar, PAN, GSTIN, or bank details are collected here.'

export const SCHEMES_DEMO_PROFILE: RetailerDemoMatchProfile = {
  storeName: 'Shree Ganesh Supermart',
  locationLabel: 'Pune, Maharashtra',
  state: 'Maharashtra',
  primarySectorLabel: 'FMCG & Kirana Retail (Existing Store)',
  enterpriseStageLabel: 'Existing Brick-and-Mortar Unit',
  annualTurnoverBand: 'Illustrative Band: ₹1.8 Cr – ₹2.4 Cr',
  udyamDemoNote: 'Sample Profile: Udyam (Retail Trade NIC 47) & FSSAI Applicable',
  isDemoData: true,
}

export const SCHEME_LOCATION_OPTIONS: readonly SelectOption<SchemeLocationFilter>[] =
  [
    {
      value: 'maharashtra',
      label: 'Maharashtra (Central + State)',
    },
    {
      value: 'all',
      label: 'All Locations (Pan-India + State)',
    },
    {
      value: 'pan_india_only',
      label: 'Other States (Central Only)',
    },
  ]

export const SCHEME_GOVERNANCE_OPTIONS: readonly FilterOption<SchemeGovernanceFilter>[] =
  [
    { value: 'all', label: 'All Levels' },
    { value: 'central', label: 'Central Govt' },
    { value: 'central_state', label: 'Central + State' },
    { value: 'state', label: 'State Govt' },
  ]

export const SCHEME_CATEGORY_OPTIONS: readonly FilterOption<SchemeBusinessCategory>[] =
  [
    { value: 'all', label: 'All Business Categories' },
    { value: 'fmcg_kirana', label: 'FMCG & Kirana' },
    { value: 'food_cold_chain', label: 'Food Processing' },
    { value: 'digital_ondc', label: 'Digital & ONDC' },
    { value: 'new_venture', label: 'New Venture / Micro-Vendor' },
  ]

export const SCHEME_TYPE_OPTIONS: readonly FilterOption<SchemeType>[] = [
  { value: 'all', label: 'All Scheme Types' },
  { value: 'registration_psl', label: 'Registration & PSL' },
  { value: 'credit_guarantee', label: 'Credit Guarantee' },
  { value: 'loan_credit', label: 'Business Credit / Loan' },
  { value: 'digital_onboarding', label: 'Digital Enablement' },
  { value: 'subsidy', label: 'Capital / Interest Subsidy' },
]

export const GOVERNMENT_SCHEMES: readonly GovernmentScheme[] = [
  {
    id: 'udyam-retail-psl',
    slug: 'udyam-registration-retail-psl',
    name: 'Udyam Registration (Retail & Wholesale Trade — PSL)',
    shortTitle: 'Udyam Registration (PSL)',
    jurisdiction: 'central',
    jurisdictionLabel: 'Central Govt',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central government, pan-India',
    department: 'Ministry of Micro, Small & Medium Enterprises (MoMSME)',
    businessCategories: ['fmcg_kirana', 'digital_ondc'],
    schemeTypes: ['registration_psl'],
    matchStatus: 'preliminary_match',
    matchBadgeLabel: 'Preliminary Match • PSL Scope Only',
    verificationStatus: 'official_verified',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Registration is free on udyamregistration.gov.in. Confirm exact NIC 2-digit/5-digit retail trade code (NIC 45, 46, or 47) during registration; benefits for retail traders are limited to Priority Sector Lending.',
    shortSummary:
      'Zero-cost MSME registration for retail & wholesale traders (NIC codes 45, 46, 47), strictly restricted to Priority Sector Lending (PSL) benefits with banks.',
    matchRationale:
      'Illustrative Match: Existing retail stores classified under NIC 47 (Retail Trade) can register for Udyam to qualify for Priority Sector Lending classification with banks, which also serves as a prerequisite for CGTMSE credit-guaranteed loans.',
    financialSummary: [
      {
        label: 'Registration Fee',
        value: 'Zero Cost',
        tone: 'success',
      },
      {
        label: 'Eligible Benefit Scope',
        value: 'PSL Only',
        tone: 'accent',
      },
      {
        label: 'Retail NIC Codes',
        value: '45, 46, 47',
        tone: 'default',
      },
    ],
    eligibilityConditions: [
      'Retail and wholesale traders operating under NIC codes 45, 46, or 47 are permitted to register on the official Udyam portal.',
      'Revised MSME composite classification criteria (effective April 1, 2025, S.O. 1364(E)): Micro ≤ ₹2.5 Cr investment & ≤ ₹10 Cr turnover; Small ≤ ₹25 Cr & ≤ ₹100 Cr; Medium ≤ ₹125 Cr & ≤ ₹500 Cr.',
      'Issues a permanent Udyam Registration Certificate with a dynamic QR code and enables Priority Sector Lending (PSL) classification with banks.',
    ],
    keyExclusions: [
      'Benefits for retail and wholesale traders are strictly restricted to Priority Sector Lending (PSL) — Udyam registration does NOT automatically qualify a retail shop for manufacturing-oriented MSME subsidies.',
      'Delayed-payment legal protections and public procurement preferences under the MSMED Act primarily target manufacturing and service MSEs rather than pure trading entities.',
    ],
    requiredDocuments: [
      {
        id: 'udyam-aadhaar-pan',
        label: 'Proprietor / Authorized Signatory ID & Tax Identifiers',
        note: 'Entered directly on udyamregistration.gov.in (never collected in this demo)',
        demoReadiness: 'illustrative_ready',
      },
      {
        id: 'udyam-nic',
        label: 'Applicable Retail Trade NIC Code (47xx)',
        note: 'Select accurate grocery / general retail classification',
        demoReadiness: 'illustrative_ready',
      },
      {
        id: 'udyam-gst',
        label: 'GST Registration Status (Where Applicable)',
        note: 'Auto-linked during official portal verification',
        demoReadiness: 'illustrative_ready',
      },
    ],
    applicationSteps: [
      'Visit the official zero-cost portal at udyamregistration.gov.in.',
      'Choose registration for new entrepreneurs or existing enterprises and complete official OTP verification directly on the government portal.',
      'Select your Retail / Wholesale Trade activity under NIC 45, 46, or 47 and submit to download your Udyam Certificate.',
    ],
    officialPortalLabel: 'Official Udyam Portal',
    officialPortalUrl: 'https://udyamregistration.gov.in',
    officialSourceDomain: 'udyamregistration.gov.in',
    secondarySourceLabel: 'myScheme MSME Overview',
    secondarySourceUrl: 'https://www.myscheme.gov.in',
  },
  {
    id: 'cgtmse-retail-credit',
    slug: 'cgtmse-credit-guarantee-retail',
    name: 'CGTMSE Credit Guarantee Cover (Retail & MSE Trade)',
    shortTitle: 'CGTMSE Guarantee Cover',
    jurisdiction: 'central',
    jurisdictionLabel: 'Central Govt',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central government, pan-India',
    department: 'Ministry of MSME & SIDBI (CGTMSE)',
    businessCategories: ['fmcg_kirana'],
    schemeTypes: ['credit_guarantee', 'loan_credit'],
    matchStatus: 'preliminary_match',
    matchBadgeLabel: 'Preliminary Match • Verify Lender',
    verificationStatus: 'verify_portal_or_lender',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Maximum ceiling of ₹10 Crore applies to Scheduled Commercial Banks (RRBs/SFBs are typically capped at ₹2 Crore). Exact Annual Guarantee Fee (AGF) slab and hybrid/collateral-free terms must be confirmed with the lending bank.',
    shortSummary:
      'Credit guarantee cover enabling Udyam-registered micro & small enterprises—including retail and wholesale trade—to access collateral-free or hybrid bank loans via Member Lending Institutions.',
    matchRationale:
      'Illustrative Match: Retail and wholesale trading activities are integrated into CGTMSE (CGS-I). If the demo store holds a valid Udyam Registration and applies via a participating bank/NBFC, it may seek guarantee-backed working capital or term credit subject to lender underwriting.',
    financialSummary: [
      {
        label: 'Max Credit Ceiling',
        value: 'Up to ₹10 Cr (SCB)',
        tone: 'accent',
      },
      {
        label: 'Standard Coverage',
        value: '75% – 85% (Slab)',
        tone: 'success',
      },
      {
        label: 'Annual Guarantee Fee',
        value: 'Verify Bank Slab',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Retail and wholesale trade activities are eligible under CGS-I alongside manufacturing and services.',
      'Requires valid Udyam Registration Certificate and application through a CGTMSE Member Lending Institution (MLI: scheduled commercial bank, RRB, SFB, or eligible NBFC).',
      'Coverage under official guidelines: up to 85% for micro enterprises up to ₹5 Lakh; 75% standard above ₹5 Lakh up to ₹50 Lakh; up to 85%–90% for eligible special categories (such as Women, SC/ST, PwD, ZED, or credit-deficient districts); 50% for ₹2 Crore–₹10 Crore slabs.',
      'Hybrid Security option allows banks to take partial collateral while covering the unsecured portion under CGTMSE.',
    ],
    keyExclusions: [
      'Borrowers cannot apply directly to CGTMSE; the lending bank/MLI evaluates creditworthiness and submits the guarantee request.',
      'Interest rates and exact Annual Guarantee Fee (baseline range ~0.37% to 1.35% p.a. under revised fee circulars, calculated on sanctioned amount in Year 1 and outstanding balance thereafter) vary by loan slab, risk rating, and lender.',
    ],
    requiredDocuments: [
      {
        id: 'cgtmse-udyam',
        label: 'Valid Udyam Registration Certificate',
        note: 'Mandatory prerequisite for MLI guarantee coverage',
        demoReadiness: 'illustrative_ready',
      },
      {
        id: 'cgtmse-financials',
        label: 'Financial Statements & Bank Credit Proposal',
        note: 'Prepared for the lending bank underwriting review',
        demoReadiness: 'verify_required',
      },
      {
        id: 'cgtmse-trade-license',
        label: 'Shop Act / Local Trade & Business Registration',
        note: 'Required by bank KYC & credit appraisal',
        demoReadiness: 'illustrative_ready',
      },
    ],
    applicationSteps: [
      'Ensure active Udyam Registration under the applicable retail trade NIC code.',
      'Approach a CGTMSE-registered Scheduled Commercial Bank, SFB, RRB, or NBFC with your business credit requirement.',
      'The lending bank appraises the loan and applies for CGTMSE guarantee cover on your behalf.',
    ],
    officialPortalLabel: 'Official CGTMSE Portal',
    officialPortalUrl: 'https://www.cgtmse.in',
    officialSourceDomain: 'cgtmse.in',
    secondarySourceLabel: 'JanSamarth MSME Portal',
    secondarySourceUrl: 'https://www.jansamarth.in',
  },
  {
    id: 'pm-mudra-yojana',
    slug: 'pm-mudra-yojana-pmmy',
    name: 'Pradhan Mantri MUDRA Yojana (PMMY — Kishore, Tarun & Tarun Plus)',
    shortTitle: 'PM MUDRA Yojana',
    jurisdiction: 'central',
    jurisdictionLabel: 'Central Govt',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central government, pan-India',
    department: 'Department of Financial Services, Ministry of Finance (MUDRA)',
    businessCategories: ['fmcg_kirana', 'new_venture'],
    schemeTypes: ['loan_credit'],
    matchStatus: 'conditional_verify',
    matchBadgeLabel: 'Conditional • Verify Tier & Bank Rate',
    verificationStatus: 'verify_portal_or_lender',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Standard MUDRA limits go up to ₹10 Lakh (Shishu/Kishore/Tarun). Tarun Plus (>₹10L up to ₹20L) applies strictly to entrepreneurs who previously availed and repaid a Tarun loan. Interest rates are decided by lending banks/NBFCs.',
    shortSummary:
      'Collateral-free business credit for non-corporate micro & small trading/service enterprises: up to ₹10 Lakh (Shishu, Kishore, Tarun) and up to ₹20 Lakh under Tarun Plus for repeat Tarun repayers.',
    matchRationale:
      'Conditional Match: Small retail shops qualify for income-generating working capital or equipment loans under PMMY. However, eligibility for the ₹10L–₹20L Tarun Plus tier depends strictly on prior Tarun loan repayment history.',
    financialSummary: [
      {
        label: 'Standard / Tarun Plus',
        value: 'Up to ₹10L / ₹20L',
        tone: 'accent',
      },
      {
        label: 'Collateral Requirement',
        value: 'Collateral-Free',
        tone: 'success',
      },
      {
        label: 'Interest Rate',
        value: 'Bank / MLI Rates',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Available to non-corporate, non-farm micro/small enterprises including retail shopkeepers and traders.',
      'Categories: Shishu (up to ₹50,000), Kishore (₹50,001 to ₹5 Lakh), Tarun (₹5,00,001 to ₹10 Lakh).',
      'Tarun Plus (above ₹10 Lakh up to ₹20 Lakh): specifically for borrowers who have previously availed and successfully repaid an earlier Tarun category loan; backed by CGFMU guarantee.',
    ],
    keyExclusions: [
      'First-time borrowers or borrowers without a repaid Tarun loan cannot access Tarun Plus (>₹10L–₹20L) and must apply within Shishu, Kishore, or Tarun.',
      'PMMY does not fix a universal interest rate; interest rates and processing charges are determined by the lending bank, RRB, SFB, or NBFC.',
    ],
    requiredDocuments: [
      {
        id: 'mudra-repayment',
        label: 'Prior Tarun Loan Closure Proof (Only for Tarun Plus)',
        note: 'Required only if applying above ₹10 Lakh',
        demoReadiness: 'verify_required',
      },
      {
        id: 'mudra-plan',
        label: 'Working Capital / Store Expansion Estimate & Bank Statements',
        note: 'Submitted directly to the lending bank or JanSamarth',
        demoReadiness: 'verify_required',
      },
      {
        id: 'mudra-kyc',
        label: 'Business Address Proof & KYC (Submitted to Bank/Portal)',
        note: 'Not collected in this frontend demo',
        demoReadiness: 'illustrative_ready',
      },
    ],
    applicationSteps: [
      'Check preliminary eligibility and lender options on the official JanSamarth portal (jansamarth.in) or approach a participating bank/NBFC.',
      'Select the appropriate tier (Kishore/Tarun up to ₹10L, or Tarun Plus up to ₹20L if a prior Tarun loan was repaid).',
      'Submit documents directly to the chosen Member Lending Institution for credit appraisal.',
    ],
    officialPortalLabel: 'Apply via JanSamarth',
    officialPortalUrl: 'https://www.jansamarth.in',
    officialSourceDomain: 'jansamarth.in',
    secondarySourceLabel: 'Official MUDRA Portal',
    secondarySourceUrl: 'https://www.mudra.org.in',
  },
  {
    id: 'msme-team-ondc',
    slug: 'msme-team-ondc-ramp',
    name: 'MSME TEAM Initiative (ONDC Digital Enablement via RAMP)',
    shortTitle: 'MSME TEAM (ONDC)',
    jurisdiction: 'central',
    jurisdictionLabel: 'Central Govt',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central government, digital enablement',
    department: 'Ministry of MSME & NSIC (under RAMP Programme)',
    businessCategories: ['digital_ondc', 'fmcg_kirana'],
    schemeTypes: ['digital_onboarding'],
    matchStatus: 'conditional_verify',
    matchBadgeLabel: 'Verify MSE & Portal Wave',
    verificationStatus: 'verify_portal_or_lender',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Provides two separate ONDC enablement support caps via empaneled Seller Network Participants (up to ₹2,500 for cataloguing + up to ₹5,000 for account management) — NOT a direct cash grant or bank loan to the retailer. Confirm whether retail trading vs. manufacturing/service MSE categories qualify on ramp.msme.gov.in.',
    shortSummary:
      'Digital commerce enablement under RAMP (2024–2027) assisting Udyam-registered MSEs to onboard onto ONDC via empaneled Seller Network Participants — separate SNP-routed support caps (up to ₹2,500 cataloguing + up to ₹5,000 account management), NOT a direct cash grant or loan to the retailer.',
    matchRationale:
      'Conditional Digital Match: Stores exploring ONDC digital storefronts can review MSME TEAM support for catalogue creation and account-management handholding, subject to confirming Udyam sector eligibility for retail traders and active onboarding status on the RAMP portal.',
    financialSummary: [
      {
        label: 'ONDC Catalogue Cap',
        value: 'Up to ₹2,500 / MSE',
        tone: 'accent',
      },
      {
        label: 'Account Mgmt Cap',
        value: 'Up to ₹5,000 / MSE',
        tone: 'success',
      },
      {
        label: 'Direct Cash / Loan',
        value: 'None (Not a Grant)',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Must be a Micro or Small Enterprise (MSE) holding a valid Udyam Registration Number.',
      'Separate support components routed through empaneled ONDC Seller Network Participants (SNPs): (1) ONDC catalogue support capped at ₹2,500 per MSE (up to ₹50/SKU for max 50 B2C SKUs, or ₹125/SKU for max 20 B2B SKUs), and (2) account-management support capped at ₹5,000 per MSE, alongside packaging/logistics assistance.',
      'Programme outlay of ₹277.35 Crore (2024–2027) targets ~5 Lakh MSEs, with a mandate that at least 50% of beneficiaries be women-owned enterprises.',
    ],
    keyExclusions: [
      'These ₹2,500 and ₹5,000 amounts are maximum support caps settled through empaneled ONDC Seller Network Participants (SNPs) under the initiative — NOT a direct cash grant, payout, or business loan to the retailer.',
      'Official guidelines focus on manufacturing and service MSEs; retail traders registered on Udyam (PSL-only) must confirm current portal eligibility on ramp.msme.gov.in rather than assuming coverage.',
    ],
    requiredDocuments: [
      {
        id: 'team-udyam',
        label: 'Valid Udyam Registration Number',
        note: 'Authenticated via registered mobile number on the TEAM portal',
        demoReadiness: 'illustrative_ready',
      },
      {
        id: 'team-catalogue',
        label: 'Digital Product Catalogue & Pricing List',
        note: 'Used by empaneled SNP for ONDC SKU onboarding',
        demoReadiness: 'verify_required',
      },
    ],
    applicationSteps: [
      'Review official MSME TEAM guidelines under Sub-Schemes on ramp.msme.gov.in.',
      'Register free on the designated MSME TEAM / NSIC portal and authenticate your Udyam Registration.',
      'Get matched with an empaneled ONDC Seller Network Participant (SNP) for catalogue setup and storefront activation.',
    ],
    officialPortalLabel: 'Official RAMP Portal',
    officialPortalUrl: 'https://ramp.msme.gov.in',
    officialSourceDomain: 'ramp.msme.gov.in',
    secondarySourceLabel: 'Ministry of MSME',
    secondarySourceUrl: 'https://msme.gov.in',
  },
  {
    id: 'pmfme-food-processing',
    slug: 'pmfme-micro-food-processing',
    name: 'PMFME — Micro Food Processing Enterprises Scheme',
    shortTitle: 'PMFME Food Processing',
    jurisdiction: 'central_state',
    jurisdictionLabel: 'Central + State',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central and state, food processing only',
    department: 'Ministry of Food Processing Industries (MoFPI) & State Nodal Agency',
    businessCategories: ['food_cold_chain'],
    schemeTypes: ['subsidy', 'loan_credit'],
    matchStatus: 'conditional_verify',
    matchBadgeLabel: 'Verify Food-Processing & Intake',
    verificationStatus: 'verify_portal_or_lender',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Strictly for micro food-processing units (NOT ordinary kirana shops selling packaged food). Fresh application availability: Requires confirmation on official portal. Continued presence of pmfme.mofpi.gov.in (used for MIS/past tracking and interim extensions up to Sep 2026) does not confirm that new applications are open — verify live intake with your State Nodal Agency.',
    shortSummary:
      '35% credit-linked capital subsidy (up to ₹10 Lakh/unit) strictly for upgrading or setting up micro food processing enterprises — excludes pure kirana retail trading.',
    matchRationale:
      'Verification Required: An ordinary kirana supermarket is NOT eligible merely because it stocks food items. Shown solely as a conditional reference if the business runs a separate eligible micro food-processing unit; fresh application availability requires confirmation on the official portal.',
    financialSummary: [
      {
        label: 'Credit-Linked Subsidy',
        value: '35% (Max ₹10L)',
        tone: 'accent',
      },
      {
        label: 'Min Own Contribution',
        value: '10% Project Cost',
        tone: 'default',
      },
      {
        label: 'Fresh Application Status',
        value: 'Requires confirmation on official portal.',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Open to existing micro food-processing enterprises for upgradation and new units aligned with the One District One Product (ODOP) framework.',
      'Provides a credit-linked capital subsidy of 35% of eligible project cost (plant, machinery, and technical civil works ≤ 30% of project cost), capped at ₹10 Lakh per unit.',
      'Requires at least 10% beneficiary contribution, with the balance financed via a bank term loan at bank-determined interest rates.',
    ],
    keyExclusions: [
      'Pure retail kirana shops or grocery resellers that do NOT perform actual food processing/manufacturing are NOT eligible.',
      'Land cost and rental/lease costs are excluded from eligible project cost.',
      'Fresh application availability: Requires confirmation on official portal (pmfme.mofpi.gov.in) or via your State Nodal Agency / District Resource Person. Continued portal availability for existing MIS/tracking does not imply fresh submissions are currently open.',
    ],
    requiredDocuments: [
      {
        id: 'pmfme-fssai',
        label: 'FSSAI Food Processing Registration / License',
        note: 'Required for active food processing activity',
        demoReadiness: 'verify_required',
      },
      {
        id: 'pmfme-dpr',
        label: 'Food Processing DPR & Machinery Quotations',
        note: 'Excludes land/rent; civil works capped at 30%',
        demoReadiness: 'verify_required',
      },
      {
        id: 'pmfme-udyam',
        label: 'Processing Enterprise Registration & Bank Appraisal',
        note: 'Submitted on PMFME portal with DRP support',
        demoReadiness: 'verify_required',
      },
    ],
    applicationSteps: [
      'Confirm whether your activity qualifies as food processing (not pure retail trade) and check live intake availability on pmfme.mofpi.gov.in.',
      'Consult your District Resource Person (DRP) or State Nodal Agency for ODOP alignment and DPR guidance.',
      'Submit the online application on pmfme.mofpi.gov.in for District Level Committee and lending bank appraisal.',
    ],
    officialPortalLabel: 'Official PMFME Portal',
    officialPortalUrl: 'https://pmfme.mofpi.gov.in',
    officialSourceDomain: 'pmfme.mofpi.gov.in',
    secondarySourceLabel: 'MoFPI Official Site',
    secondarySourceUrl: 'https://www.mofpi.gov.in',
  },
  {
    id: 'maharashtra-cmegp',
    slug: 'maharashtra-cmegp',
    name: 'Maharashtra CMEGP (Chief Minister’s Employment Generation Programme)',
    shortTitle: 'Maharashtra CMEGP',
    jurisdiction: 'state',
    jurisdictionLabel: 'Maharashtra State',
    stateScope: 'Maharashtra',
    eyebrowLabel: 'Maharashtra state, new units only',
    department: 'Directorate of Industries, Government of Maharashtra',
    businessCategories: ['new_venture'],
    schemeTypes: ['subsidy', 'loan_credit'],
    matchStatus: 'restricted_scope',
    matchBadgeLabel: 'New Units Only • Ineligible if Existing',
    verificationStatus: 'verify_portal_or_lender',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Existing running stores are INELIGIBLE. Service/Business project limit is ₹20 Lakh (₹50 Lakh is for Manufacturing only). Confirm current age limits and whether a proposed retail format is on the approved DIC activity list at maha-cmegp.gov.in.',
    shortSummary:
      'Maharashtra state credit-linked margin money subsidy (15%–35%) strictly for setting up brand-new enterprises — capped at ₹20 Lakh for service/business ventures and ₹50 Lakh for manufacturing.',
    matchRationale:
      'Scope Restricted: Existing running stores do NOT qualify for CMEGP. Applies only to eligible first-time applicants setting up a qualifying new venture in Maharashtra (subject to DIC scrutiny).',
    financialSummary: [
      {
        label: 'Service / Business Cap',
        value: 'Up to ₹20L (Mfg ₹50L)',
        tone: 'accent',
      },
      {
        label: 'Margin Money Subsidy',
        value: '15%–25% Gen / 25%–35% Spl',
        tone: 'success',
      },
      {
        label: 'Existing Business Rule',
        value: 'New Units Only',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Applicant must be a Maharashtra domicile establishing a brand-new enterprise (minimum age 18; general upper age typically 45 with relaxations up to 50 for special categories — confirm active portal notification).',
      'Maximum project cost: up to ₹20 Lakh for Service / Business / Agro-based ventures; up to ₹50 Lakh for Manufacturing.',
      'Subsidy rates: General Category gets 15% (Urban) / 25% (Rural) with 10% own contribution; Special Category (Women, SC, ST, OBC, VJNT, Minorities, PwD, Ex-Servicemen) gets 25% (Urban) / 35% (Rural) with 5% own contribution.',
    ],
    keyExclusions: [
      'Strictly ineligible for existing, running, or expanding retail stores.',
      'Pure retail trading activities may face restrictions unless permitted under approved service/business categories and cleared by the District Industries Centre (DIC).',
      'Only one person per family (self and spouse) can avail CMEGP, and applicants cannot have availed similar subsidies like PMEGP.',
    ],
    requiredDocuments: [
      {
        id: 'cmegp-domicile',
        label: 'Maharashtra Domicile / Birth Certificate & Age Proof',
        note: 'Mandatory state residency check on official portal',
        demoReadiness: 'verify_required',
      },
      {
        id: 'cmegp-dpr',
        label: 'New Venture Detailed Project Report (DPR) & Education Proof',
        note: 'Educational threshold applies for larger project costs',
        demoReadiness: 'verify_required',
      },
      {
        id: 'cmegp-category',
        label: 'Special Category Certificate (If Claiming 25%–35% Subsidy)',
        note: 'Not collected in this demo',
        demoReadiness: 'not_applicable',
      },
    ],
    applicationSteps: [
      'Confirm that the proposed unit is a brand-new enterprise and verify approved activity categories at maha-cmegp.gov.in.',
      'Submit the online application to the District Industries Centre (DIC) / KVIB with project report.',
      'Attend District Task Force Committee scrutiny before bank loan appraisal and EDP training.',
    ],
    officialPortalLabel: 'Official Maha-CMEGP Portal',
    officialPortalUrl: 'https://maha-cmegp.gov.in',
    officialSourceDomain: 'maha-cmegp.gov.in',
    secondarySourceLabel: 'Maharashtra Govt Portal',
    secondarySourceUrl: 'https://www.maharashtra.gov.in',
  },
  {
    id: 'pm-svanidhi',
    slug: 'pm-svanidhi-street-vendors',
    name: 'PM SVANidhi (PM Street Vendor’s AtmaNirbhar Nidhi)',
    shortTitle: 'PM SVANidhi',
    jurisdiction: 'central',
    jurisdictionLabel: 'Central Govt',
    stateScope: 'Pan-India',
    eyebrowLabel: 'Central government, street vendors only',
    department: 'Ministry of Housing & Urban Affairs (MoHUA)',
    businessCategories: ['new_venture', 'fmcg_kirana'],
    schemeTypes: ['loan_credit', 'subsidy'],
    matchStatus: 'restricted_scope',
    matchBadgeLabel: 'Scope Restricted • Street Vendors Only',
    verificationStatus: 'official_verified',
    verifiedDate: '17 Dec 2026',
    confirmationNote:
      'Restricted strictly to urban street vendors/hawkers holding a Certificate of Vending (CoV) or ULB Letter of Recommendation (LoR). Fixed brick-and-mortar shops do not qualify.',
    shortSummary:
      'Restructured micro working-capital loans (₹15,000 / ₹25,000 / ₹50,000, extended to March 2030) with 7% annual interest subsidy and UPI-linked RuPay credit card — exclusively for registered street vendors.',
    matchRationale:
      'Scope Restricted: Included for completeness across Indian micro-retailers, but fixed brick-and-mortar retail stores are ineligible; applies only to registered street vendors/hawkers holding ULB vending credentials.',
    financialSummary: [
      {
        label: 'Loan Tranches (2025)',
        value: '₹15K / ₹25K / ₹50K',
        tone: 'accent',
      },
      {
        label: 'Interest Subsidy',
        value: '7% p.a. (Timely)',
        tone: 'success',
      },
      {
        label: 'Target Eligibility',
        value: 'Street Vendors Only',
        tone: 'warning',
      },
    ],
    eligibilityConditions: [
      'Targeted exclusively at street vendors, hawkers, and mobile cart retailers in urban, census-town, and peri-urban areas.',
      'Must possess a Certificate of Vending (CoV), Vending Identity Card issued by ULB, or a Letter of Recommendation (LoR) from the ULB/Town Vending Committee.',
      'Provides progressive collateral-free tranches of ₹15,000, ₹25,000, and ₹50,000 (extended to March 31, 2030), 7% annual interest subsidy, digital cashback up to ₹1,600, and a UPI-linked RuPay credit card (up to ₹30,000) after 2nd loan repayment.',
    ],
    keyExclusions: [
      'Fixed brick-and-mortar retail stores and permanent supermarkets are NOT eligible.',
      'Verify current active tranche/portal updates on pmsvanidhi.mohua.gov.in.',
    ],
    requiredDocuments: [
      {
        id: 'svanidhi-cov',
        label: 'ULB Certificate of Vending (CoV) or Letter of Recommendation',
        note: 'Mandatory prerequisite issued by Urban Local Body',
        demoReadiness: 'not_applicable',
      },
      {
        id: 'svanidhi-upi',
        label: 'Active Bank Account & Digital Payment VPA (UPI/QR)',
        note: 'Required on official portal for loan & cashback',
        demoReadiness: 'not_applicable',
      },
    ],
    applicationSteps: [
      'Verify ULB street vendor survey listing or apply for a Letter of Recommendation through your Urban Local Body.',
      'Submit the online loan application directly on pmsvanidhi.mohua.gov.in or via a Common Service Centre (CSC).',
    ],
    officialPortalLabel: 'Official PM SVANidhi Portal',
    officialPortalUrl: 'https://pmsvanidhi.mohua.gov.in',
    officialSourceDomain: 'pmsvanidhi.mohua.gov.in',
    secondarySourceLabel: 'myScheme Directory',
    secondarySourceUrl: 'https://www.myscheme.gov.in',
  },
]
