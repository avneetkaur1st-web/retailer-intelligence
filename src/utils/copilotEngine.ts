import { DEFAULT_INVENTORY_THRESHOLDS } from '../data/inventoryData.ts'
import { formatCurrentTimeLabel } from '../data/copilotData.ts'
import type {
  CopilotLanguage,
  CopilotLiveContext,
  CopilotMessage,
} from '../types/copilot.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from './formatCurrency.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
} from './inventoryStatus.ts'
import { formatPaiseInr } from './money.ts'

type ResponseDraft = Omit<CopilotMessage, 'id' | 'role' | 'language' | 'timestampLabel'>

function getInventorySnapshot(liveContext?: CopilotLiveContext) {
  const thresholds = liveContext?.thresholds ?? DEFAULT_INVENTORY_THRESHOLDS
  const items = (liveContext?.products ?? []).map((p) => ({
    id: p.id,
    sku: p.sku,
    productName: p.productName,
    unitLabel: p.unitLabel,
    unitCost: p.unitCost,
    sellingPrice: p.sellingPrice,
    currentStock: p.currentStock,
    reorderThreshold: p.reorderThreshold,
    unsoldDays: p.unsoldDays ?? p.importedUnsoldDays ?? 0,
    isActive: p.isActive,
  }))

  const deadStockItems = items.filter(
    (item) => item.isActive && evaluateStockStatus(item, thresholds) === 'dead_stock',
  )
  const lowStockItems = items.filter(
    (item) => item.isActive && evaluateStockStatus(item, thresholds) === 'low_stock',
  )

  const deadStockCostTotal = deadStockItems.reduce(
    (sum, item) => sum + item.currentStock * item.unitCost,
    0,
  )
  const deadStockRetailTotal = deadStockItems.reduce(
    (sum, item) => sum + item.currentStock * item.sellingPrice,
    0,
  )

  const sortedByMarginDesc = [...items]
    .filter((item) => item.isActive && item.sellingPrice > 0)
    .sort(
      (a, b) =>
        calculateProfitMarginPercent(b.unitCost, b.sellingPrice) -
        calculateProfitMarginPercent(a.unitCost, a.sellingPrice),
    )
  const sortedByMarginAsc = [...sortedByMarginDesc].reverse()

  return {
    hasInventory: items.length > 0,
    thresholds,
    deadStockItems,
    lowStockItems,
    deadStockCostTotal,
    deadStockRetailTotal,
    highestMarginItems: sortedByMarginDesc.slice(0, 3),
    lowestMarginItems: sortedByMarginAsc.slice(0, 2),
  }
}

function buildTodaySalesResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'

  if (!liveContext?.businessId) {
    return {
      text:
        language === 'hi'
          ? 'आज की बिक्री देखने के लिए पहले एक सक्रिय स्टोर चुनें। बिना सत्यापित स्टोर संदर्भ के मैं बिक्री का आंकड़ा नहीं बनाऊँगा।'
          : 'No active store is selected, so I cannot read today’s sales. Select or set up your business first.',
      actionLink: { label: language === 'hi' ? 'बिक्री इतिहास देखें' : 'View Sales History', to: '/sales' },
    }
  }

  if (liveContext.todaySalesStatus === 'loading') {
    return {
      text:
        language === 'hi'
          ? `${storeName} के लिए आज की सत्यापित बिक्री अभी लोड हो रही है। कृपया एक क्षण बाद फिर पूछें।`
          : `Today’s verified sales for ${storeName} are still loading. Please ask again in a moment.`,
    }
  }

  if (liveContext.todaySalesStatus !== 'ready' || !liveContext.todaySales) {
    return {
      text:
        language === 'hi'
          ? `${storeName} के लिए आज की सत्यापित बिक्री अभी उपलब्ध नहीं है। मैं अनुमानित आंकड़े नहीं बनाऊँगा।`
          : `Verified sales data for ${storeName} is currently unavailable, so I will not fabricate today’s sales figures.`,
      bullets: liveContext.todaySalesError ? [liveContext.todaySalesError] : undefined,
      actionLink: { label: language === 'hi' ? 'बिक्री इतिहास देखें' : 'View Sales History', to: '/sales' },
    }
  }

  const {
    istDate,
    saleCount,
    totalRevenuePaise,
    paidAmountPaise,
    creditAmountPaise,
    grossProfitPaise,
  } = liveContext.todaySales
  const formattedTotal = formatPaiseInr(totalRevenuePaise)
  const formattedPaid = formatPaiseInr(paidAmountPaise)
  const formattedCredit = formatPaiseInr(creditAmountPaise)
  const formattedGrossProfit =
    typeof grossProfitPaise === 'bigint' ? formatPaiseInr(grossProfitPaise) : null

  if (saleCount === 0) {
    return {
      text:
        language === 'hi'
          ? `${storeName} में आज (${istDate} IST) अभी तक कोई बिक्री दर्ज नहीं हुई है। आज की कुल बिक्री ${formattedTotal} (0 बिल) है।`
          : `${storeName} has recorded ${formattedTotal} in sales today (${istDate} IST) across 0 verified bills.`,
      metrics: [
        { label: language === 'hi' ? 'आज की कुल बिक्री' : 'Today’s Sales', value: formattedTotal, tone: 'default' },
        { label: language === 'hi' ? 'सत्यापित बिल' : 'Verified Bills', value: '0', tone: 'default' },
      ],
      actionLink: { label: language === 'hi' ? 'POS चेकआउट खोलें' : 'Open POS Checkout', to: '/pos' },
    }
  }

  if (language === 'hi') {
    const hiBullets = [
      `प्राप्त भुगतान: ${formattedPaid}`,
      `उधार (खाता): ${formattedCredit}`,
      ...(formattedGrossProfit ? [`सत्यापित सकल लाभ: ${formattedGrossProfit}`] : []),
    ]
    const hiMetrics: ResponseDraft['metrics'] = [
      { label: 'आज की कुल बिक्री', value: formattedTotal, tone: 'success' },
      { label: 'सत्यापित बिल', value: String(saleCount), tone: 'accent' },
      ...(formattedGrossProfit
        ? [{ label: 'सत्यापित सकल लाभ', value: formattedGrossProfit, tone: 'success' as const }]
        : []),
    ]
    return {
      text: `${storeName} की आज (${istDate} IST) की सत्यापित कुल बिक्री ${formattedTotal} है (${saleCount} बिल)।`,
      bullets: hiBullets,
      metrics: hiMetrics,
      actionLink: { label: 'बिक्री इतिहास देखें', to: '/sales' },
    }
  }

  const enBullets = [
    `Paid amount collected: ${formattedPaid}`,
    `Credit (khata) amount: ${formattedCredit}`,
    ...(formattedGrossProfit ? [`Verified gross profit: ${formattedGrossProfit}`] : []),
  ]
  const enMetrics: ResponseDraft['metrics'] = [
    { label: 'Today’s Verified Sales', value: formattedTotal, tone: 'success' },
    { label: 'Verified Bills', value: String(saleCount), tone: 'accent' },
    ...(formattedGrossProfit
      ? [{ label: 'Verified Gross Profit', value: formattedGrossProfit, tone: 'success' as const }]
      : []),
  ]

  return {
    text: `${storeName} sold ${formattedTotal} today (${istDate} IST) across ${saleCount} verified ${saleCount === 1 ? 'sale' : 'sales'}.`,
    bullets: enBullets,
    metrics: enMetrics,
    actionLink: { label: 'View Sales History', to: '/sales' },
  }
}

function buildDeadStockResponse(
  language: CopilotLanguage,
  focusLockedCapital: boolean,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  const {
    hasInventory,
    deadStockItems,
    deadStockCostTotal,
    deadStockRetailTotal,
    thresholds,
  } = getInventorySnapshot(liveContext)

  if (!hasInventory) {
    return {
      text:
        language === 'hi'
          ? `${storeName} के लिए अभी कोई इन्वेंटरी उत्पाद उपलब्ध नहीं है। उत्पाद जोड़ने के बाद मैं डेड स्टॉक का विश्लेषण कर सकता हूँ।`
          : `No inventory products are currently loaded for ${storeName}, so I cannot compute dead stock.`,
      actionLink: { label: language === 'hi' ? 'इन्वेंटरी खोलें' : 'Open Inventory', to: '/inventory' },
    }
  }

  if (deadStockItems.length === 0) {
    return {
      text:
        language === 'hi'
          ? `${storeName} में ${thresholds.deadStockMinDaysUnsold}+ दिन बिना बिक्री के नियम के अनुसार कोई डेड स्टॉक नहीं है।`
          : `${storeName} currently has 0 dead-stock SKUs under the ${thresholds.deadStockMinDaysUnsold}+ days unsold rule.`,
      metrics: [{ label: language === 'hi' ? 'डेड स्टॉक SKUs' : 'Dead Stock SKUs', value: '0', tone: 'success' }],
      actionLink: { label: language === 'hi' ? 'इन्वेंटरी देखें' : 'Inspect Inventory', to: '/inventory' },
    }
  }

  if (language === 'hi') {
    const bullets = deadStockItems.slice(0, 8).map(
      (item) =>
        `${item.productName} (${item.sku}): ${item.currentStock} ${item.unitLabel}, ${item.unsoldDays} दिन से बिना बिका (लागत ${formatInr(item.currentStock * item.unitCost)})।`,
    )
    return {
      text: focusLockedCapital
        ? `${storeName} की इन्वेंटरी में ${deadStockItems.length} डेड-स्टॉक उत्पादों में ${formatInr(deadStockCostTotal)} लागत पूंजी (खुदरा मूल्य ${formatInr(deadStockRetailTotal)}) फंसी है।`
        : `${storeName} में ${thresholds.deadStockMinDaysUnsold}+ दिन बिना बिक्री के नियम के अनुसार ${deadStockItems.length} डेड-स्टॉक उत्पाद हैं (कुल लागत ${formatInr(deadStockCostTotal)}):`,
      bullets,
      metrics: [
        { label: `${deadStockItems.length} डेड-स्टॉक SKUs (लागत)`, value: formatInr(deadStockCostTotal), tone: 'error' },
      ],
      actionLink: { label: 'इन्वेंटरी में डेड स्टॉक देखें', to: '/inventory' },
    }
  }

  const bullets = deadStockItems.slice(0, 8).map(
    (item) =>
      `${item.productName} (${item.sku}): ${item.currentStock} ${item.unitLabel}, ${item.unsoldDays} days unsold (${formatInr(item.currentStock * item.unitCost)} at cost; ${formatInr(item.currentStock * item.sellingPrice)} retail).`,
  )

  return {
    text: focusLockedCapital
      ? `For ${storeName}, ${deadStockItems.length} dead-stock products hold ${formatInr(deadStockCostTotal)} at cost (${formatInr(deadStockRetailTotal)} at selling price).`
      : `Based on the ${thresholds.deadStockMinDaysUnsold}+ days unsold rule for ${storeName}, ${deadStockItems.length} products are currently classified as Dead Stock (${formatInr(deadStockCostTotal)} at cost):`,
    bullets,
    metrics: [
      { label: `Dead Stock (${deadStockItems.length} SKUs at cost)`, value: formatInr(deadStockCostTotal), tone: 'error' },
    ],
    actionLink: { label: 'Inspect Dead Stock in Inventory', to: '/inventory' },
  }
}

function buildReorderResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  const { hasInventory, lowStockItems, thresholds } = getInventorySnapshot(liveContext)

  if (!hasInventory) {
    return {
      text:
        language === 'hi'
          ? `${storeName} के लिए अभी कोई इन्वेंटरी उत्पाद लोड नहीं है।`
          : `No inventory products are currently loaded for ${storeName}.`,
      actionLink: { label: language === 'hi' ? 'इन्वेंटरी खोलें' : 'Open Inventory', to: '/inventory' },
    }
  }

  if (lowStockItems.length === 0) {
    return {
      text:
        language === 'hi'
          ? `${storeName} में कोई भी सक्रिय उत्पाद रीऑर्डर सीमा से नीचे नहीं है।`
          : `All active products in ${storeName} are currently above their reorder thresholds.`,
      metrics: [{ label: language === 'hi' ? 'लो-स्टॉक SKUs' : 'Low Stock SKUs', value: '0', tone: 'success' }],
      actionLink: { label: language === 'hi' ? 'इन्वेंटरी देखें' : 'View Inventory', to: '/inventory' },
    }
  }

  if (language === 'hi') {
    const bullets = lowStockItems.slice(0, 8).map(
      (item) =>
        `${item.productName} (${item.sku}): वर्तमान स्टॉक ${item.currentStock} ${item.unitLabel} (सीमा ≤ ${getEffectiveReorderThreshold(item, thresholds)} ${item.unitLabel})।`,
    )
    return {
      text: `${storeName} की इन्वेंटरी के अनुसार इस सप्ताह ${lowStockItems.length} उत्पाद रीऑर्डर सीमा से नीचे हैं:`,
      bullets,
      metrics: [{ label: 'कम स्टॉक उत्पाद', value: `${lowStockItems.length} SKUs`, tone: 'warning' }],
      actionLink: { label: 'इन्वेंटरी में रीऑर्डर क्यू करें', to: '/inventory' },
    }
  }

  const bullets = lowStockItems.slice(0, 8).map(
    (item) =>
      `${item.productName} (${item.sku}): ${item.currentStock} ${item.unitLabel} remaining (reorder threshold ≤ ${getEffectiveReorderThreshold(item, thresholds)} ${item.unitLabel}).`,
  )

  return {
    text: `In ${storeName}’s inventory, ${lowStockItems.length} active products are at or below their reorder threshold:`,
    bullets,
    metrics: [{ label: 'Low Stock SKUs', value: `${lowStockItems.length} SKUs`, tone: 'warning' }],
    actionLink: { label: 'Queue Reorders in Inventory', to: '/inventory' },
  }
}

function buildProfitDecreaseResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  const { hasInventory, deadStockItems, deadStockCostTotal, lowestMarginItems } =
    getInventorySnapshot(liveContext)

  if (!hasInventory) {
    return buildTodaySalesResponse(language, liveContext)
  }

  if (language === 'hi') {
    return {
      text: `${storeName} की इन्वेंटरी और मार्जिन के आधार पर मुनाफे को प्रभावित करने वाले मुख्य कारक:`,
      bullets: [
        lowestMarginItems.length > 0
          ? `कम मार्जिन वाले उत्पाद: ${lowestMarginItems.map((i) => `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`).join(', ')}।`
          : 'कम मार्जिन वाले उत्पादों की गणना के लिए विक्रय मूल्य और लागत मूल्य आवश्यक हैं।',
        `डेड स्टॉक में फंसी पूंजी: ${deadStockItems.length} SKUs में ${formatInr(deadStockCostTotal)} लागत मूल्य फंसा है।`,
      ],
      actionLink: { label: 'डैशबोर्ड देखें', to: '/dashboard' },
    }
  }

  return {
    text: `Based on ${storeName}’s live inventory, here are the visible margin and cash-flow factors:`,
    bullets: [
      lowestMarginItems.length > 0
        ? `Lower-margin SKUs: ${lowestMarginItems.map((i) => `${i.productName} at ${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))} margin`).join(', ')}.`
        : 'Add unit cost and selling price to SKUs to inspect margin spread.',
      `Cash locked in unsold stock: ${deadStockItems.length} dead-stock SKUs hold ${formatInr(deadStockCostTotal)} at cost.`,
    ],
    actionLink: { label: 'Review Dashboard', to: '/dashboard' },
  }
}

function buildMarginImprovementResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  const { hasInventory, highestMarginItems, deadStockItems, deadStockCostTotal } =
    getInventorySnapshot(liveContext)

  if (!hasInventory || highestMarginItems.length === 0) {
    return {
      text:
        language === 'hi'
          ? `${storeName} के लिए मार्जिन सुझाव बनाने हेतु पहले लागत और विक्रय मूल्य के साथ उत्पाद जोड़ें।`
          : `Add products with unit cost and selling price in ${storeName} to analyze margin opportunities.`,
      actionLink: { label: language === 'hi' ? 'इन्वेंटरी खोलें' : 'Open Inventory', to: '/inventory' },
    }
  }

  if (language === 'hi') {
    return {
      text: `${storeName} की लाइव इन्वेंटरी के आधार पर मार्जिन सुधार के अवसर:`,
      bullets: [
        `उच्च-मार्जिन उत्पाद: ${highestMarginItems.map((i) => `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`).join(', ')}।`,
        `डेड स्टॉक निकासी: ${deadStockItems.length} डेड-स्टॉक SKUs में फंसी ${formatInr(deadStockCostTotal)} लागत पूंजी को बंडल डिस्काउंट से मुक्त किया जा सकता है।`,
      ],
      metrics: highestMarginItems.slice(0, 2).map((item) => ({
        label: item.productName,
        value: formatMarginPercent(calculateProfitMarginPercent(item.unitCost, item.sellingPrice)),
        tone: 'success',
      })),
      actionLink: { label: 'इन्वेंटरी में मार्जिन तुलना करें', to: '/inventory' },
    }
  }

  return {
    text: `Grounded in ${storeName}’s live inventory margins, here are the visible margin levers:`,
    bullets: [
      `Highest-margin SKUs: ${highestMarginItems.map((i) => `${i.productName} (${formatMarginPercent(calculateProfitMarginPercent(i.unitCost, i.sellingPrice))})`).join(', ')}.`,
      `Clearance opportunity: ${deadStockItems.length} dead-stock SKUs hold ${formatInr(deadStockCostTotal)} at cost.`,
    ],
    metrics: highestMarginItems.slice(0, 2).map((item) => ({
      label: item.productName,
      value: `${formatMarginPercent(calculateProfitMarginPercent(item.unitCost, item.sellingPrice))} margin`,
      tone: 'success',
    })),
    actionLink: { label: 'Sort Inventory by Margin', to: '/inventory' },
  }
}

function buildBestSellingResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  if (language === 'hi') {
    return {
      text: `${storeName} के लिए प्रति-उत्पाद (per-SKU) बिक्री रैंकिंग अभी Co-Pilot में कनेक्ट नहीं है, इसलिए मैं काल्पनिक रैंकिंग नहीं बनाऊँगा।`,
      actionLink: { label: 'बिक्री इतिहास देखें', to: '/sales' },
    }
  }
  return {
    text: `Per-SKU unit sales rankings are not loaded into Co-Pilot for ${storeName}, so I will not invent best-seller rankings. You can inspect verified bills in Sales History.`,
    actionLink: { label: 'View Sales History', to: '/sales' },
  }
}

function buildUnsupportedResponse(
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  if (language === 'hi') {
    return {
      text: `मैं ${storeName} के उपलब्ध सत्यापित बिक्री और इन्वेंटरी डेटा से जुड़े प्रश्नों के ही उत्तर दे सकता हूँ। मैं बाहरी बाजार भाव, टैक्स/कानूनी सलाह, या अनुपलब्ध डेटा का अनुमान नहीं लगा सकता।`,
      bullets: [
        'आप आज की बिक्री, डेड स्टॉक, कम स्टॉक रीऑर्डर, या लाभ मार्जिन के बारे में पूछ सकते हैं।',
      ],
    }
  }

  return {
    text: `I can only answer questions grounded in ${storeName}’s available verified sales and inventory data. Your question falls outside the data available here, so I will not invent figures.`,
    bullets: [
      'Supported topics: today’s verified sales, dead-stock aging & locked cost, low-stock reorder candidates, and SKU profit margins.',
    ],
  }
}

function matchDraftResponse(
  query: string,
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const q = query.trim().toLowerCase()

  // Specific intents must be evaluated before broad sales keywords so
  // "best-selling" ('sell') and "unsold" ('sold') route to their dedicated handlers.
  const isBestSelling =
    /\bbest[- ]selling\b/.test(q) ||
    /\btop[- ]selling\b/.test(q) ||
    /\bmost sold\b/.test(q) ||
    /\bpopular\b/.test(q) ||
    q.includes('सबसे ज्यादा बिकने') ||
    q.includes('सबसे ज़्यादा बिकने') ||
    q.includes('बिकने वाले')

  if (isBestSelling) {
    return buildBestSellingResponse(language, liveContext)
  }

  const hasInventoryStockContext =
    /\b(unsold|dead[- ]stock|stock|inventory|aging)\b/.test(q) ||
    q.includes('स्टॉक') ||
    q.includes('बिना बिके') ||
    q.includes('बिना बिका')

  const isLockedMoney =
    /\blocked\b/.test(q) ||
    ((/\bmoney\b/.test(q) || /\bcapital\b/.test(q)) && hasInventoryStockContext) ||
    q.includes('फंसा') ||
    q.includes('पूंजी') ||
    (q.includes('पैसा') && hasInventoryStockContext)

  const isDeadStock =
    /\bdead[- ]stock\b/.test(q) ||
    /\bunsold\b/.test(q) ||
    /\baging\b/.test(q) ||
    q.includes('डेड स्टॉक') ||
    q.includes('डेड-स्टॉक') ||
    q.includes('बिना बिके') ||
    q.includes('बिना बिका')

  if (isLockedMoney || isDeadStock) {
    return buildDeadStockResponse(language, isLockedMoney, liveContext)
  }

  const isReorder =
    /\breorder\b/.test(q) ||
    /\blow[- ]stock\b/.test(q) ||
    /\brestock\b/.test(q) ||
    q.includes('रीऑर्डर') ||
    q.includes('कम स्टॉक')

  if (isReorder) {
    return buildReorderResponse(language, liveContext)
  }

  const isImproveMargin =
    (/\b(improve|increase|boost)\b/.test(q) ||
      q.includes('बढ़ा') ||
      q.includes('सुधार')) &&
    (/\b(margin|profit)\b/.test(q) ||
      q.includes('मार्जिन') ||
      q.includes('मुनाफा') ||
      q.includes('लाभ'))

  if (isImproveMargin) {
    return buildMarginImprovementResponse(language, liveContext)
  }

  const isTodaySales =
    /\btoday\b/.test(q) ||
    /\bsell\b/.test(q) ||
    /\bsold\b/.test(q) ||
    q.includes('आज') ||
    q.includes('बिक्री')

  if (isTodaySales) {
    return buildTodaySalesResponse(language, liveContext)
  }

  const isProfitOrDecrease =
    /\b(profit|decreasing|decrease|margin|revenue)\b/.test(q) ||
    q.includes('मुनाफा') ||
    q.includes('लाभ') ||
    q.includes('मार्जिन') ||
    q.includes('घट')

  if (isProfitOrDecrease) {
    return buildProfitDecreaseResponse(language, liveContext)
  }

  return buildUnsupportedResponse(language, liveContext)
}

export function generateCopilotReply(
  query: string,
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): CopilotMessage {
  const draft = matchDraftResponse(query, language, liveContext)

  return {
    id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: 'assistant',
    language,
    timestampLabel: formatCurrentTimeLabel(),
    ...draft,
  }
}

export function generateSimulatedCopilotReply(
  query: string,
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): CopilotMessage {
  return generateCopilotReply(query, language, liveContext)
}
