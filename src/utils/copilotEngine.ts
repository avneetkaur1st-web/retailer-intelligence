import {
  AI_BUSINESS_INSIGHTS,
  DASHBOARD_KPIS,
  DEAD_STOCK_SUMMARY_TEXT,
  LOW_STOCK_TOTAL_BADGE,
} from '../data/dashboardData.ts'
import {
  DEFAULT_INVENTORY_THRESHOLDS,
  INITIAL_INVENTORY_ITEMS,
} from '../data/inventoryData.ts'
import { formatCurrentTimeLabel } from '../data/copilotData.ts'
import type { CopilotLanguage, CopilotMessage } from '../types/copilot.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from './formatCurrency.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
} from './inventoryStatus.ts'

type ResponseDraft = Omit<CopilotMessage, 'id' | 'role' | 'language' | 'timestampLabel'>

function getInventoryComputedSnapshot() {
  const thresholds = DEFAULT_INVENTORY_THRESHOLDS

  const deadStockItems = INITIAL_INVENTORY_ITEMS.filter(
    (item) => evaluateStockStatus(item, thresholds) === 'dead_stock',
  )
  const lowStockItems = INITIAL_INVENTORY_ITEMS.filter(
    (item) => evaluateStockStatus(item, thresholds) === 'low_stock',
  )

  const deadStockCostTotal = deadStockItems.reduce(
    (sum, item) => sum + item.currentStock * item.unitCost,
    0,
  )
  const deadStockRetailTotal = deadStockItems.reduce(
    (sum, item) => sum + item.currentStock * item.sellingPrice,
    0,
  )

  const sortedByMarginDesc = [...INITIAL_INVENTORY_ITEMS].sort(
    (a, b) =>
      calculateProfitMarginPercent(b.unitCost, b.sellingPrice) -
      calculateProfitMarginPercent(a.unitCost, a.sellingPrice),
  )
  const sortedByMarginAsc = [...sortedByMarginDesc].reverse()

  return {
    thresholds,
    deadStockItems,
    lowStockItems,
    deadStockCostTotal,
    deadStockRetailTotal,
    highestMarginItems: sortedByMarginDesc.slice(0, 3),
    lowestMarginItems: sortedByMarginAsc.slice(0, 2),
  }
}

function getKpiValue(id: string, fallback: string): string {
  return DASHBOARD_KPIS.find((k) => k.id === id)?.value ?? fallback
}

function getKpiDelta(id: string, fallback: string): string {
  return DASHBOARD_KPIS.find((k) => k.id === id)?.delta ?? fallback
}

function buildDeadStockResponse(
  language: CopilotLanguage,
  focusLockedCapital: boolean,
): ResponseDraft {
  const {
    deadStockItems,
    deadStockCostTotal,
    deadStockRetailTotal,
    thresholds,
  } = getInventoryComputedSnapshot()

  if (language === 'hi') {
    const bullets = deadStockItems.map(
      (item) =>
        `इन्वेंटरी टेबल (${item.sku}): ${item.productName} — ${item.currentStock} ${item.unitLabel}, ${item.unsoldDays} दिन से बिना बिका (लागत मूल्य ${formatInr(item.currentStock * item.unitCost)})।`,
    )
    bullets.push(
      `अलग डैशबोर्ड सारांश: स्टोर-वाइड डेमो सारांश में 18 SKUs पर ${formatInr(142800)} दर्शाया गया है (इन्वेंटरी टेबल के ये ${deadStockItems.length} उत्पाद सभी 18 का हिस्सा नहीं, केवल एक उप-समूह हैं)।`,
    )

    return {
      text: focusLockedCapital
        ? `डेमो डेटा में दो अलग-अलग स्तरों के आंकड़े हैं: आपकी 10-SKU इन्वेंटरी टेबल में ${deadStockItems.length} डेड-स्टॉक उत्पादों में ${formatInr(deadStockCostTotal)} लागत पूंजी (खुदरा मूल्य ${formatInr(deadStockRetailTotal)}) फंसी है। इसके अतिरिक्त, डैशबोर्ड में 18 SKUs का एक अलग स्टोर-स्तरीय सारांश (₹1,42,800) दिया गया है।`
        : `${thresholds.deadStockMinDaysUnsold}+ दिन बिना बिक्री के नियम के अनुसार आपकी 10-SKU इन्वेंटरी टेबल में ${deadStockItems.length} डेड-स्टॉक उत्पाद हैं (कुल लागत ${formatInr(deadStockCostTotal)}):`,
      bullets,
      metrics: [
        {
          label: `${deadStockItems.length} ट्रैक किए गए SKUs (लागत)`,
          value: formatInr(deadStockCostTotal),
          tone: 'error',
        },
        {
          label: 'डैशबोर्ड सारांश (18 SKUs अलग)',
          value: '₹1,42,800',
          tone: 'warning',
        },
      ],
      actionLink: { label: 'इन्वेंटरी में डेड स्टॉक देखें', to: '/inventory' },
    }
  }

  const bullets = deadStockItems.map(
    (item) =>
      `Inventory table (${item.sku}): ${item.productName} — ${item.currentStock} ${item.unitLabel}, ${item.unsoldDays} days unsold (${formatInr(item.currentStock * item.unitCost)} at cost; ${formatInr(item.currentStock * item.sellingPrice)} retail).`,
  )
  bullets.push(
    `Separate dashboard summary: ${DEAD_STOCK_SUMMARY_TEXT}. The ${deadStockItems.length} items above are tracked in the 10-SKU inventory table and do not represent all 18 store-wide SKUs.`,
  )

  return {
    text: focusLockedCapital
      ? `There are two separate demo figures in your workspace: inside the 10-SKU inventory table, ${deadStockItems.length} dead-stock products hold ${formatInr(deadStockCostTotal)} at cost (${formatInr(deadStockRetailTotal)} at selling price). Separately, the executive dashboard summary shows an illustrative store-wide figure of ₹1,42,800 across 18 SKUs.`
      : `Based on the ${thresholds.deadStockMinDaysUnsold}+ days unsold rule in your 10-SKU inventory ledger, ${deadStockItems.length} products are currently classified as Dead Stock (${formatInr(deadStockCostTotal)} at cost):`,
    bullets,
    metrics: [
      {
        label: `Tracked Table (${deadStockItems.length} SKUs at cost)`,
        value: formatInr(deadStockCostTotal),
        tone: 'error',
      },
      {
        label: 'Dashboard Summary (18 SKUs, separate)',
        value: '₹1,42,800',
        tone: 'warning',
      },
    ],
    actionLink: { label: 'Inspect Dead Stock in Inventory', to: '/inventory' },
  }
}

function buildReorderResponse(language: CopilotLanguage): ResponseDraft {
  const { lowStockItems, thresholds } = getInventoryComputedSnapshot()

  if (language === 'hi') {
    const bullets = lowStockItems.map(
      (item) =>
        `${item.productName} (${item.sku}): वर्तमान स्टॉक ${item.currentStock} ${item.unitLabel} (रीऑर्डर सीमा ≤ ${getEffectiveReorderThreshold(item, thresholds)} ${item.unitLabel})।`,
    )
    bullets.push(
      `नोट: डैशबोर्ड के अलग अलर्ट पैनल में कुल ${LOW_STOCK_TOTAL_BADGE} का संकेतक भी दिखाया गया है, जबकि Lizol Disinfectant Citrus 2L (10 bottles, 65 दिन बिना बिका) को डेड स्टॉक प्राथमिकता के कारण रीऑर्डर सूची में नहीं रखा गया है।`,
    )

    return {
      text: `आपकी 10-SKU इन्वेंटरी टेबल के अनुसार इस सप्ताह ${lowStockItems.length} उत्पाद रीऑर्डर सीमा से नीचे हैं:`,
      bullets,
      metrics: [
        {
          label: 'इन्वेंटरी टेबल लो-स्टॉक',
          value: `${lowStockItems.length} SKUs`,
          tone: 'warning',
        },
        {
          label: 'डैशबोर्ड अलर्ट सारांश',
          value: LOW_STOCK_TOTAL_BADGE,
          tone: 'accent',
        },
      ],
      actionLink: { label: 'इन्वेंटरी में रीऑर्डर क्यू करें', to: '/inventory' },
    }
  }

  const bullets = lowStockItems.map(
    (item) =>
      `${item.productName} (${item.sku}): ${item.currentStock} ${item.unitLabel} remaining (reorder threshold ≤ ${getEffectiveReorderThreshold(item, thresholds)} ${item.unitLabel}).`,
  )
  bullets.push(
    `Note: The dashboard Low-Stock Alerts panel separately displays a store-wide demo badge of ${LOW_STOCK_TOTAL_BADGE}. Lizol Disinfectant Citrus 2L (10 bottles, 65 days unsold) is excluded from low-stock reorders because Dead Stock priority applies.`,
  )

  return {
    text: `In your 10-SKU inventory ledger, ${lowStockItems.length} active products are at or below their reorder threshold and ready for your local demo reorder queue:`,
    bullets,
    metrics: [
      {
        label: 'Inventory Ledger Low Stock',
        value: `${lowStockItems.length} SKUs`,
        tone: 'warning',
      },
      {
        label: 'Dashboard Store Badge (separate)',
        value: LOW_STOCK_TOTAL_BADGE,
        tone: 'accent',
      },
    ],
    actionLink: { label: 'Queue Demo Reorders in Inventory', to: '/inventory' },
  }
}

function buildProfitDecreaseResponse(language: CopilotLanguage): ResponseDraft {
  const revenue = getKpiValue('monthly-revenue', '₹14,82,400')
  const revenueDelta = getKpiDelta('monthly-revenue', '+18.4%')
  const profit = getKpiValue('net-profit', '₹3,18,720')
  const profitMargin = getKpiDelta('net-profit', '21.5% margin')
  const { deadStockItems, deadStockCostTotal, lowestMarginItems } =
    getInventoryComputedSnapshot()

  if (language === 'hi') {
    return {
      text: `आपके वर्तमान डेमो डैशबोर्ड डेटा में मुनाफा घटने के बजाय मासिक राजस्व ${revenue} (${revenueDelta}) और शुद्ध लाभ ${profit} (${profitMargin}) दिख रहा है। हालांकि, इस डेमो डेटा में पिछले महीनों के खर्च या प्रॉफिट-डिक्लाइन का पूरा विवरण मौजूद नहीं है।`,
      bullets: [
        `कम मार्जिन वाले मुख्य उत्पाद: ${lowestMarginItems
          .map(
            (i) =>
              `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`,
          )
          .join(', ')}।`,
        `फंसी हुई पूंजी: इन्वेंटरी टेबल के ${deadStockItems.length} डेड-स्टॉक SKUs में ${formatInr(deadStockCostTotal)} लागत मूल्य फंसा है (डैशबोर्ड का अलग सारांश 18 SKUs पर ₹1,42,800 दिखाता है)।`,
      ],
      metrics: [
        { label: 'मासिक राजस्व', value: `${revenue} (${revenueDelta})`, tone: 'accent' },
        { label: 'शुद्ध लाभ', value: `${profit} (${profitMargin})`, tone: 'success' },
      ],
      actionLink: { label: 'डैशबोर्ड चार्ट देखें', to: '/dashboard' },
    }
  }

  return {
    text: `In the current demo snapshot, your top-line metrics actually show growth rather than a decline: Monthly Revenue is ${revenue} (${revenueDelta}) and Net Profit is ${profit} (${profitMargin}). Detailed historical expense lines are not stored in this demo dataset, but two visible inventory factors can weigh on margins and cash:`,
    bullets: [
      `Lower-margin staples in the 10-SKU ledger: ${lowestMarginItems
        .map(
          (i) =>
            `${i.productName} at ${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))} margin`,
        )
        .join(', ')}.`,
      `Cash locked in unsold stock: ${deadStockItems.length} dead-stock SKUs in the inventory table hold ${formatInr(deadStockCostTotal)} at cost (separate from the dashboard's ₹1,42,800 store-wide summary across 18 SKUs).`,
    ],
    metrics: [
      { label: 'Monthly Revenue', value: `${revenue} (${revenueDelta})`, tone: 'accent' },
      { label: 'Net Profit', value: `${profit} (${profitMargin})`, tone: 'success' },
    ],
    actionLink: { label: 'Review Dashboard Trends', to: '/dashboard' },
  }
}

function buildMarginImprovementResponse(language: CopilotLanguage): ResponseDraft {
  const { highestMarginItems, deadStockItems, deadStockCostTotal } =
    getInventoryComputedSnapshot()
  const dairyInsight = AI_BUSINESS_INSIGHTS[0]?.summary ?? ''
  const supplierInsight = AI_BUSINESS_INSIGHTS[2]?.summary ?? ''

  if (language === 'hi') {
    return {
      text: 'आपके डेमो इन्वेंटरी और डैशबोर्ड डेटा के आधार पर मार्जिन सुधारने के लिए तीन प्रमुख अवसर दिखते हैं:',
      bullets: [
        `उच्च-मार्जिन उत्पाद (10-SKU टेबल): ${highestMarginItems
          .map(
            (i) =>
              `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`,
          )
          .join(', ')}।`,
        `डेमो श्रेणी संकेत: ${dairyInsight}`,
        `आपूर्ति और डेड-स्टॉक संकेत: ${supplierInsight} साथ ही ${deadStockItems.length} डेड-स्टॉक SKUs में फंसी ${formatInr(deadStockCostTotal)} लागत पूंजी को बंडल डिस्काउंट से मुक्त किया जा सकता है।`,
      ],
      metrics: highestMarginItems.slice(0, 2).map((item) => ({
        label: item.productName,
        value: formatMarginPercent(
          calculateProfitMarginPercent(item.unitCost, item.sellingPrice),
        ),
        tone: 'success',
      })),
      actionLink: { label: 'इन्वेंटरी में मार्जिन तुलना करें', to: '/inventory' },
    }
  }

  return {
    text: 'Grounded in your 10-SKU inventory margins and demo dashboard insights, here are the visible margin levers in your dataset:',
    bullets: [
      `Highest-margin SKUs in your ledger: ${highestMarginItems
        .map(
          (i) =>
            `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`,
        )
        .join(', ')}.`,
      `Dashboard category insight: ${dairyInsight}`,
      `Procurement & clearance: ${supplierInsight} Also review ${deadStockItems.length} dead-stock SKUs holding ${formatInr(deadStockCostTotal)} at cost in your inventory table.`,
    ],
    metrics: highestMarginItems.slice(0, 2).map((item) => ({
      label: item.productName,
      value: `${formatMarginPercent(calculateProfitMarginPercent(item.unitCost, item.sellingPrice))} margin`,
      tone: 'success',
    })),
    actionLink: { label: 'Sort Inventory by Margin', to: '/inventory' },
  }
}

function buildBestSellingResponse(language: CopilotLanguage): ResponseDraft {
  const totalOrders = getKpiValue('total-orders', '4,290')
  const ordersDelta = getKpiDelta('total-orders', '+11.2%')
  const dairyInsight = AI_BUSINESS_INSIGHTS[0]?.summary ?? ''

  if (language === 'hi') {
    return {
      text: 'ईमानदार डेटा स्थिति: वर्तमान डेमो डेटासेट (डैशबोर्ड और 10-SKU इन्वेंटरी टेबल) में प्रति-उत्पाद बिक्री संख्या (units sold) या बेस्ट-सेलिंग रैंकिंग उपलब्ध नहीं है। इसलिए मैं अनुमानित या काल्पनिक रैंकिंग नहीं बना सकता।',
      bullets: [
        `उपलब्ध कुल ऑर्डर डेटा: इस माह कुल ${totalOrders} ऑर्डर (${ordersDelta})।`,
        `उपलब्ध श्रेणी संकेत (डेमो): ${dairyInsight}`,
        'बेस्ट-सेलिंग SKUs की सटीक रैंकिंग के लिए POS बिल-स्तरीय बिक्री मात्रा (units sold) जोड़ना आवश्यक होगा।',
      ],
      metrics: [
        { label: 'कुल मासिक ऑर्डर', value: `${totalOrders} (${ordersDelta})`, tone: 'accent' },
        { label: 'SKU बिक्री रैंकिंग', value: 'डेटा अनुपलब्ध', tone: 'warning' },
      ],
      actionLink: { label: 'डैशबोर्ड सारांश देखें', to: '/dashboard' },
    }
  }

  return {
    text: 'Data availability note: Per-SKU units sold, sales velocity, and best-selling product rankings are not included in the current demo datasets (dashboardData.ts and inventoryData.ts), so I cannot rank individual best-selling SKUs without guessing.',
    bullets: [
      `Available store-level volume: ${totalOrders} total orders (${ordersDelta}) on ₹14,82,400 monthly revenue.`,
      `Available category-level demo insight: ${dairyInsight}`,
      'To generate true best-seller rankings, item-level POS bill sales counts would need to be connected.',
    ],
    metrics: [
      { label: 'Total Store Orders', value: `${totalOrders} (${ordersDelta})`, tone: 'accent' },
      { label: 'Per-SKU Sales Ranking', value: 'Unavailable in demo', tone: 'warning' },
    ],
    actionLink: { label: 'View Store Metrics on Dashboard', to: '/dashboard' },
  }
}

function buildUnsupportedResponse(language: CopilotLanguage): ResponseDraft {
  if (language === 'hi') {
    return {
      text: 'यह सिमुलेटेड डेमो AI Co-Pilot केवल Shree Ganesh Supermart के उपलब्ध डैशबोर्ड और 10-SKU इन्वेंटरी डेटा से जुड़े प्रश्नों के उत्तर दे सकता है। मैं बाहरी बाजार भाव, टैक्स/कानूनी सलाह, या अनुपलब्ध डेटा का अनुमान नहीं लगा सकता।',
      bullets: [
        'आप डेड स्टॉक, कम स्टॉक रीऑर्डर, लाभ मार्जिन, या उपलब्ध डैशबोर्ड आंकड़ों के बारे में पूछ सकते हैं।',
        'शुरू करने के लिए ऊपर दिए गए किसी सुझाए गए प्रश्न कार्ड पर क्लिक करें।',
      ],
    }
  }

  return {
    text: 'I can only answer questions grounded in Shree Ganesh Supermart’s available demo dashboard metrics and 10-SKU inventory ledger. Your question falls outside the data available in this simulated demo, so I will not invent figures.',
    bullets: [
      'Supported topics: dead-stock aging & locked cost, low-stock reorder candidates, profit/margin breakdown, and data availability checks.',
      'Try selecting one of the suggested business questions above to inspect grounded figures.',
    ],
  }
}

function matchDraftResponse(
  query: string,
  language: CopilotLanguage,
): ResponseDraft {
  const q = query.trim().toLowerCase()

  const isLockedMoney =
    q.includes('locked') ||
    q.includes('money') ||
    q.includes('capital') ||
    q.includes('फंसा') ||
    q.includes('पूंजी') ||
    q.includes('पैसा')

  const isDeadStock =
    q.includes('dead stock') ||
    q.includes('dead-stock') ||
    q.includes('unsold') ||
    q.includes('aging') ||
    q.includes('डेड स्टॉक') ||
    q.includes('बिना बिके') ||
    q.includes('बिना बिका')

  if (isLockedMoney || isDeadStock) {
    return buildDeadStockResponse(language, isLockedMoney)
  }

  const isReorder =
    q.includes('reorder') ||
    q.includes('low stock') ||
    q.includes('low-stock') ||
    q.includes('restock') ||
    q.includes('रीऑर्डर') ||
    q.includes('कम स्टॉक')

  if (isReorder) {
    return buildReorderResponse(language)
  }

  const isBestSelling =
    q.includes('best-selling') ||
    q.includes('best selling') ||
    q.includes('top selling') ||
    q.includes('most sold') ||
    q.includes('popular') ||
    q.includes('सबसे ज्यादा बिकने') ||
    q.includes('बिकने वाले')

  if (isBestSelling) {
    return buildBestSellingResponse(language)
  }

  const isImproveMargin =
    (q.includes('improve') || q.includes('increase') || q.includes('boost') || q.includes('बढ़ा')) &&
    (q.includes('margin') || q.includes('profit') || q.includes('मार्जिन'))

  if (isImproveMargin) {
    return buildMarginImprovementResponse(language)
  }

  const isProfitOrDecrease =
    q.includes('profit') ||
    q.includes('decreasing') ||
    q.includes('decrease') ||
    q.includes('margin') ||
    q.includes('revenue') ||
    q.includes('मुनाफा') ||
    q.includes('लाभ') ||
    q.includes('मार्जिन') ||
    q.includes('घट')

  if (isProfitOrDecrease) {
    return buildProfitDecreaseResponse(language)
  }

  return buildUnsupportedResponse(language)
}

export function generateSimulatedCopilotReply(
  query: string,
  language: CopilotLanguage,
): CopilotMessage {
  const draft = matchDraftResponse(query, language)

  return {
    id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: 'assistant',
    language,
    timestampLabel: formatCurrentTimeLabel(),
    ...draft,
  }
}
