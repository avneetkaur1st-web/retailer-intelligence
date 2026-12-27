import { plural, unitFor } from './plural.ts'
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
import { formatPaiseInr, formatQuantityMilli } from './money.ts'
import type { CopilotPeriod, CopilotPeriodParse } from './copilotIntent.ts'
import { planCopilotQuestion, type CopilotPlan, type CopilotSubject } from './copilotSubject.ts'
import type { ProductRecord } from '../types/inventory.ts'
import { todayInIndia } from './staffValidation.ts'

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
        `${item.productName} (${item.sku}): ${item.currentStock} ${unitFor(item.currentStock, item.unitLabel)}, ${item.unsoldDays} दिन से बिना बिका (लागत ${formatInr(item.currentStock * item.unitCost)})।`,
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
      `${item.productName} (${item.sku}): ${item.currentStock} ${unitFor(item.currentStock, item.unitLabel)}, ${item.unsoldDays} days unsold (${formatInr(item.currentStock * item.unitCost)} at cost; ${formatInr(item.currentStock * item.sellingPrice)} retail).`,
  )

  return {
    text: focusLockedCapital
      ? `For ${storeName}, ${plural(deadStockItems.length, 'dead-stock product')} ${deadStockItems.length === 1 ? 'holds' : 'hold'} ${formatInr(deadStockCostTotal)} at cost (${formatInr(deadStockRetailTotal)} at selling price).`
      : `Based on the ${thresholds.deadStockMinDaysUnsold}+ days unsold rule for ${storeName}, ${plural(deadStockItems.length, 'product')} ${deadStockItems.length === 1 ? 'is' : 'are'} currently classified as Dead Stock (${formatInr(deadStockCostTotal)} at cost):`,
    bullets,
    metrics: [
      { label: `Dead Stock (${plural(deadStockItems.length, 'SKU')} at cost)`, value: formatInr(deadStockCostTotal), tone: 'error' },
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
      metrics: [{ label: 'कम स्टॉक उत्पाद', value: plural(lowStockItems.length, 'SKU'), tone: 'warning' }],
      actionLink: { label: 'इन्वेंटरी में रीऑर्डर क्यू करें', to: '/inventory' },
    }
  }

  const bullets = lowStockItems.slice(0, 8).map(
    (item) =>
      `${item.productName} (${item.sku}): ${item.currentStock} ${unitFor(item.currentStock, item.unitLabel)} remaining (reorder threshold ≤ ${getEffectiveReorderThreshold(item, thresholds)} ${item.unitLabel}).`,
  )

  return {
    text: `In ${storeName}’s inventory, ${plural(lowStockItems.length, 'active product')} ${lowStockItems.length === 1 ? 'is at or below its' : 'are at or below their'} reorder threshold:`,
    bullets,
    metrics: [{ label: 'Low Stock SKUs', value: plural(lowStockItems.length, 'SKU'), tone: 'warning' }],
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
      `Cash locked in unsold stock: ${plural(deadStockItems.length, 'dead-stock SKU')} ${deadStockItems.length === 1 ? 'holds' : 'hold'} ${formatInr(deadStockCostTotal)} at cost.`,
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
      `Clearance opportunity: ${plural(deadStockItems.length, 'dead-stock SKU')} ${deadStockItems.length === 1 ? 'holds' : 'hold'} ${formatInr(deadStockCostTotal)} at cost.`,
    ],
    metrics: highestMarginItems.slice(0, 2).map((item) => ({
      label: item.productName,
      value: `${formatMarginPercent(calculateProfitMarginPercent(item.unitCost, item.sellingPrice))} margin`,
      tone: 'success',
    })),
    actionLink: { label: 'Sort Inventory by Margin', to: '/inventory' },
  }
}

function historyLink(language: CopilotLanguage, period: CopilotPeriod) {
  return {
    label: language === 'hi' ? 'बिक्री इतिहास देखें' : 'View Sales History',
    to: '/sales',
    search: `?from=${period.fromDate}&to=${period.toDate}`,
  }
}

/** The sales of exactly these dates, or null. Another date's figures never stand in. */
function salesFor(period: CopilotPeriod, today: string, liveContext?: CopilotLiveContext) {
  for (const loaded of [liveContext?.periodSales, liveContext?.comparisonSales]) {
    if (loaded && loaded.fromDate === period.fromDate && loaded.toDate === period.toDate) return loaded
  }
  const todaySales = liveContext?.todaySales
  if (
    liveContext?.todaySalesStatus === 'ready' &&
    todaySales &&
    period.fromDate === period.toDate &&
    period.fromDate === today &&
    todaySales.istDate === today
  ) {
    return { ...todaySales, status: 'ready' as const, products: null }
  }
  return null
}

function buildNoDataResponse(
  language: CopilotLanguage,
  period: CopilotPeriod,
  error: string | null,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  return {
    text:
      language === 'hi'
        ? `${storeName} के लिए ${period.labelHi} की सत्यापित बिक्री अभी लोड नहीं हो सकी। मैं अनुमानित आंकड़े नहीं बनाऊँगा।`
        : `Verified sales for ${storeName} ${period.labelEn} are not available right now, so I will not guess a figure.`,
    bullets: error ? [error] : undefined,
    actionLink: historyLink(language, period),
  }
}

function buildInvalidDateResponse(
  language: CopilotLanguage,
  reason: Extract<CopilotPeriodParse, { kind: 'invalid' }>['reason'],
): ResponseDraft {
  const en = {
    future: 'That date is in the future, so there are no sales to report for it.',
    bad_date: 'I could not read that as a real calendar date, so I have not shown any figures.',
    unsupported: 'I could not work out which dates you mean, so I have not shown any figures.',
    too_long: 'I can total at most 366 days at a time, so I have not shown any figures.',
    multiple: 'I can report one date or range, or compare today with yesterday, this week with last week, or this month with last month. Your question names something else, so I have not shown any figures.',
  }[reason]
  const hi = {
    future: 'यह तारीख भविष्य की है, इसलिए इसकी कोई बिक्री नहीं है।',
    bad_date: 'यह सही तारीख नहीं लग रही, इसलिए मैंने कोई आंकड़ा नहीं दिखाया।',
    unsupported: 'मैं समझ नहीं सका कि आप किन तारीखों की बात कर रहे हैं, इसलिए मैंने कोई आंकड़ा नहीं दिखाया।',
    too_long: 'मैं एक बार में अधिकतम 366 दिन जोड़ सकता हूँ।',
    multiple: 'मैं एक तारीख या अवधि बता सकता हूँ, या आज-कल, इस-पिछले हफ्ते और इस-पिछले महीने की तुलना कर सकता हूँ। इसलिए मैंने कोई आंकड़ा नहीं दिखाया।',
  }[reason]
  return {
    text: language === 'hi' ? hi : en,
    bullets: [
      language === 'hi'
        ? 'ऐसे पूछें: "कल की बिक्री", "25 दिसंबर 2026", "पिछले 7 दिन" या "पिछले महीने"।'
        : 'Try: "yesterday", "25 December 2026", "last 7 days" or "last month".',
    ],
    actionLink: { label: language === 'hi' ? 'बिक्री इतिहास देखें' : 'View Sales History', to: '/sales' },
  }
}

function buildPeriodResponse(
  language: CopilotLanguage,
  intent: 'sales' | 'profit_amount',
  period: CopilotPeriod,
  today: string,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  if (!liveContext?.businessId) return buildTodaySalesResponse(language, liveContext)
  const data = salesFor(period, today, liveContext)
  if (!data || data.status !== 'ready') {
    return buildNoDataResponse(language, period, data?.status === 'unavailable' ? data.error : null, liveContext)
  }
  const storeName = liveContext.storeName?.trim() || 'your active store'
  const revenue = formatPaiseInr(data.totalRevenuePaise)
  const profit = typeof data.grossProfitPaise === 'bigint' ? formatPaiseInr(data.grossProfitPaise) : null
  const bills = `${data.saleCount} ${data.saleCount === 1 ? 'bill' : 'bills'}`
  const marginTenths =
    profit !== null && data.totalRevenuePaise > 0n
      ? Number((data.grossProfitPaise * 1000n) / data.totalRevenuePaise) / 10
      : null
  const margin = marginTenths === null ? '—' : `${marginTenths.toFixed(1)}%`
  const hi = language === 'hi'
  const asksProfit = intent === 'profit_amount'

  return {
    text: asksProfit
      ? hi
        ? `${storeName} का ${period.labelHi} का सकल लाभ (gross profit) ${profit ?? 'उपलब्ध नहीं'} है।`
        : `${storeName}’s gross profit ${period.labelEn} is ${profit ?? 'not available'}.`
      : hi
        ? `${storeName} की ${period.labelHi} की कुल बिक्री ${revenue} है (${data.saleCount} बिल)।`
        : `${storeName} sold ${revenue} ${period.labelEn} across ${bills}.`,
    bullets: hi
      ? [
          `प्राप्त भुगतान: ${formatPaiseInr(data.paidAmountPaise)}`,
          `उधार (खाता): ${formatPaiseInr(data.creditAmountPaise)}`,
          ...(asksProfit
            ? ['सकल लाभ = बिक्री − बेचे गए माल की लागत। वेतन और खर्च घटाने के बाद का शुद्ध परिचालन लाभ स्टाफ रिपोर्ट में है।']
            : []),
        ]
      : [
          `Paid amount collected: ${formatPaiseInr(data.paidAmountPaise)}`,
          `Credit (khata) amount: ${formatPaiseInr(data.creditAmountPaise)}`,
          ...(asksProfit
            ? ['Gross profit is revenue minus the cost of goods sold. It is not net operating profit, which also takes off salaries and operating expenses (see Staff reports).']
            : []),
        ],
    metrics: [
      { label: hi ? 'बिक्री (revenue)' : 'Revenue', value: revenue, tone: 'default' },
      ...(profit ? [{ label: hi ? 'सकल लाभ' : 'Gross profit', value: profit, tone: 'success' as const }] : []),
      ...(asksProfit ? [{ label: hi ? 'सकल मार्जिन' : 'Gross margin', value: margin, tone: 'default' as const }] : []),
      { label: hi ? 'सत्यापित बिल' : 'Verified bills', value: String(data.saleCount), tone: 'default' },
    ],
    actionLink: asksProfit
      ? { label: hi ? 'स्टाफ रिपोर्ट खोलें' : 'Open profit reports', to: '/staff/reports' }
      : historyLink(language, period),
  }
}

function buildBestSellingResponse(
  language: CopilotLanguage,
  period: CopilotPeriod,
  today: string,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const storeName = liveContext?.storeName?.trim() || 'your active store'
  const data = salesFor(period, today, liveContext)
  if (data?.status === 'unavailable') return buildNoDataResponse(language, period, data.error, liveContext)
  if (!data || data.products === null) {
    if (language === 'hi') {
      return {
        text: `${storeName} के लिए प्रति-उत्पाद (per-SKU) बिक्री रैंकिंग अभी लोड नहीं है, इसलिए मैं काल्पनिक रैंकिंग नहीं बनाऊँगा।`,
        actionLink: historyLink(language, period),
      }
    }
    return {
      text: `Per-SKU unit sales rankings are not loaded for ${storeName}, so I will not invent best-seller rankings. You can inspect verified bills in Sales History.`,
      actionLink: historyLink(language, period),
    }
  }
  if (data.products.length === 0) {
    return {
      text:
        language === 'hi'
          ? `${storeName} में ${period.labelHi} कोई बिक्री दर्ज नहीं हुई, इसलिए कोई रैंकिंग नहीं है।`
          : `${storeName} recorded no sales ${period.labelEn}, so there is nothing to rank.`,
      actionLink: historyLink(language, period),
    }
  }
  return {
    text:
      language === 'hi'
        ? `${storeName} के ${period.labelHi} सबसे ज़्यादा बिकने वाले उत्पाद (बेची गई इकाइयों के अनुसार):`
        : `${storeName}’s best-selling products ${period.labelEn}, ranked by units sold:`,
    bullets: data.products
      .slice(0, 5)
      .map((item, index) => `${index + 1}. ${item.productName}: ${formatQuantityMilli(item.quantityMilli).replace(/\.?0+$/, '')} ${unitFor(Number(item.quantityMilli) / 1000, item.unitLabel)}`),
    actionLink: historyLink(language, period),
  }
}

function buildSubjectProblemResponse(
  language: CopilotLanguage,
  subject: Extract<CopilotSubject, { kind: 'ambiguous' | 'unknown' }>,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const hi = language === 'hi'
  if (subject.kind === 'ambiguous') {
    return {
      text: hi
        ? 'एक से ज़्यादा उत्पाद मिलते हैं। कृपया पूरा नाम लिखें।'
        : 'More than one product matches. Ask again with the full product name.',
      bullets: subject.products.slice(0, 8).map((item) => `${item.productName} (${item.sku})`),
    }
  }
  const words = subject.words.join(' ')
  const noInventory = !liveContext?.products
  return {
    text: hi
      ? `“${words}” किसी उत्पाद से मेल नहीं खाता, इसलिए मैंने पूरी दुकान के आंकड़े नहीं दिखाए।`
      : noInventory
        ? `Your inventory has not loaded, so I cannot narrow the figures to “${words}”, and I have not shown whole-shop figures instead.`
        : `I could not match “${words}” to a product, so I have not shown whole-shop figures instead.`,
    bullets: [
      hi
        ? 'मैं पूरी दुकान या एक उत्पाद के आंकड़े बता सकता हूँ। ग्राहक या भुगतान के फ़िल्टर बिक्री इतिहास में हैं।'
        : 'I report the whole shop or one product at a time. Customer and payment filters are in Sales History.',
    ],
    actionLink: { label: hi ? 'बिक्री इतिहास देखें' : 'View Sales History', to: '/sales' },
  }
}

const marginOf = (item: { readonly unitCost: number; readonly sellingPrice: number }) =>
  formatMarginPercent(calculateProfitMarginPercent(item.unitCost, item.sellingPrice))

function buildCurrentMarginResponse(language: CopilotLanguage, product: ProductRecord): ResponseDraft {
  const hi = language === 'hi'
  const name = product.productName
  if (!(product.sellingPrice > 0) || !(product.unitCost > 0)) {
    return {
      text: hi
        ? `${name} का मार्जिन नहीं निकाला जा सकता: लागत और बिक्री मूल्य दोनों ज़रूरी हैं।`
        : `The margin on ${name} cannot be worked out: it needs both a unit cost and a selling price.`,
      actionLink: { label: hi ? 'इन्वेंटरी देखें' : 'Open Inventory', to: '/inventory' },
    }
  }
  const each = formatInr(product.sellingPrice - product.unitCost)
  return {
    text: hi
      ? `${name} का मौजूदा कीमत पर मार्जिन ${marginOf(product)} है।`
      : `${name} has a ${marginOf(product)} margin at its current prices.`,
    bullets: [
      hi
        ? `बिक्री मूल्य ${formatInr(product.sellingPrice)}, लागत ${formatInr(product.unitCost)}, प्रति इकाई लाभ ${each}।`
        : `Selling price ${formatInr(product.sellingPrice)}, unit cost ${formatInr(product.unitCost)}, so ${each} gross profit on each one.`,
    ],
    metrics: [{ label: hi ? 'मार्जिन' : 'Margin', value: marginOf(product), tone: 'default' }],
    actionLink: { label: hi ? 'इन्वेंटरी देखें' : 'Open Inventory', to: '/inventory' },
  }
}

/** One product's units, billed value and gross profit for each period asked about. */
function buildProductPeriodResponse(
  language: CopilotLanguage,
  product: ProductRecord,
  periods: readonly CopilotPeriod[],
  today: string,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const hi = language === 'hi'
  const rows: { period: CopilotPeriod; quantity: bigint; unit: string; revenue: bigint | null; cost: bigint | null }[] = []
  for (const period of periods) {
    const data = salesFor(period, today, liveContext)
    if (!data || data.status !== 'ready' || data.products === null) {
      return buildNoDataResponse(language, period, data?.status === 'unavailable' ? data.error : null, liveContext)
    }
    const sold = data.products.find((item) => item.productId === product.id)
    rows.push({
      period,
      quantity: sold?.quantityMilli ?? 0n,
      unit: sold?.unitLabel || product.unitLabel,
      revenue: sold ? sold.revenuePaise : 0n,
      cost: sold ? sold.costPaise : 0n,
    })
  }
  const describe = (row: (typeof rows)[number]) => {
    const quantity = `${formatQuantityMilli(row.quantity).replace(/\.?0+$/, '') || '0'} ${row.unit}`
    if (row.quantity === 0n) {
      return hi ? `${row.period.labelHi}: कोई बिक्री नहीं` : `${row.period.labelEn}: none sold`
    }
    if (row.revenue === null || row.cost === null) {
      return hi ? `${row.period.labelHi}: ${quantity}` : `${row.period.labelEn}: ${quantity} sold`
    }
    const profit = formatPaiseInr(row.revenue - row.cost)
    return hi
      ? `${row.period.labelHi}: ${quantity}, बिक्री ${formatPaiseInr(row.revenue)}, सकल लाभ ${profit}`
      : `${row.period.labelEn}: ${quantity} sold, ${formatPaiseInr(row.revenue)} revenue, ${profit} gross profit`
  }
  return {
    text: hi ? `${product.productName} की बिक्री:` : `Sales of ${product.productName} only:`,
    bullets: rows.map(describe),
    actionLink: historyLink(language, periods[0]),
  }
}

/** Two periods side by side, with their sum and the change from the older one. */
function buildComparisonResponse(
  language: CopilotLanguage,
  intent: 'sales' | 'profit_amount',
  [newer, older]: readonly [CopilotPeriod, CopilotPeriod],
  today: string,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  if (!liveContext?.businessId) return buildTodaySalesResponse(language, liveContext)
  const a = salesFor(newer, today, liveContext)
  const b = salesFor(older, today, liveContext)
  if (!a || a.status !== 'ready' || !b || b.status !== 'ready') {
    const failed = !a || a.status !== 'ready' ? newer : older
    const data = failed === newer ? a : b
    return buildNoDataResponse(language, failed, data?.status === 'unavailable' ? data.error : null, liveContext)
  }
  const hi = language === 'hi'
  const asksProfit = intent === 'profit_amount'
  const pick = (data: typeof a) => (asksProfit ? data.grossProfitPaise : data.totalRevenuePaise)
  const change = pick(a) - pick(b)
  const size = formatPaiseInr(change < 0n ? -change : change)
  const what = asksProfit ? (hi ? 'सकल लाभ' : 'gross profit') : hi ? 'बिक्री' : 'sales'
  const days = (period: CopilotPeriod) =>
    Math.round((Date.parse(period.toDate) - Date.parse(period.fromDate)) / 86_400_000) + 1
  const line = (period: CopilotPeriod, data: typeof a) =>
    hi
      ? `${period.labelHi}: बिक्री ${formatPaiseInr(data.totalRevenuePaise)}, ${data.saleCount} बिल, सकल लाभ ${formatPaiseInr(data.grossProfitPaise)}`
      : `${period.labelEn}: ${formatPaiseInr(data.totalRevenuePaise)} revenue, ${data.saleCount} ${data.saleCount === 1 ? 'bill' : 'bills'}, ${formatPaiseInr(data.grossProfitPaise)} gross profit`
  return {
    text: hi
      ? change === 0n
        ? `दोनों अवधियों में ${what} बराबर है।`
        : `${newer.labelHi} ${what} ${older.labelHi} से ${size} ${change > 0n ? 'ज़्यादा' : 'कम'} है।`
      : change === 0n
        ? `Your ${what} ${newer.labelEn} ${asksProfit ? 'is' : 'are'} the same as ${older.labelEn}.`
        : `Your ${what} ${newer.labelEn} ${asksProfit ? 'is' : 'are'} ${size} ${change > 0n ? 'higher' : 'lower'} than ${older.labelEn}.`,
    bullets: [
      line(newer, a),
      line(older, b),
      hi ? `दोनों मिलाकर ${what}: ${formatPaiseInr(pick(a) + pick(b))}` : `Both together: ${formatPaiseInr(pick(a) + pick(b))} ${what}`,
      ...(days(newer) !== days(older)
        ? [
            hi
              ? `ध्यान दें: पहली अवधि में ${days(newer)} दिन और दूसरी में ${days(older)} दिन हैं।`
              : `Note: the first period covers ${days(newer)} ${days(newer) === 1 ? 'day' : 'days'} and the second ${days(older)}.`,
          ]
        : []),
    ],
    actionLink: historyLink(language, newer),
  }
}

function buildMarginRankResponse(
  language: CopilotLanguage,
  highest: boolean,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const hi = language === 'hi'
  const priced = (liveContext?.products ?? [])
    .filter((item) => item.isActive && item.sellingPrice > 0 && item.unitCost > 0)
    .sort((a, b) => {
      const difference =
        calculateProfitMarginPercent(a.unitCost, a.sellingPrice) - calculateProfitMarginPercent(b.unitCost, b.sellingPrice)
      return highest ? -difference : difference
    })
  if (priced.length === 0) {
    return {
      text: hi
        ? 'मार्जिन निकालने के लिए उत्पादों की लागत और बिक्री मूल्य चाहिए।'
        : 'No active product has both a unit cost and a selling price, so margins cannot be ranked.',
      actionLink: { label: hi ? 'इन्वेंटरी देखें' : 'Open Inventory', to: '/inventory' },
    }
  }
  return {
    text: hi
      ? `${highest ? 'सबसे ज़्यादा' : 'सबसे कम'} मार्जिन वाले उत्पाद (मौजूदा कीमत पर):`
      : `Your ${highest ? 'highest' : 'lowest'}-margin products at current prices:`,
    bullets: priced.slice(0, 5).map((item, index) => `${index + 1}. ${item.productName}: ${marginOf(item)}`),
    actionLink: { label: hi ? 'इन्वेंटरी देखें' : 'Open Inventory', to: '/inventory' },
  }
}

function buildProductResponse(
  language: CopilotLanguage,
  plan: CopilotPlan,
  product: ProductRecord,
  today: string,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  if (plan.periods.length === 0) return buildCurrentMarginResponse(language, product)
  return buildProductPeriodResponse(language, product, plan.periods, today, liveContext)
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
        'आप किसी तारीख या अवधि की बिक्री और सकल लाभ, सबसे ज़्यादा बिकने वाले उत्पाद, डेड स्टॉक, कम स्टॉक रीऑर्डर, या मार्जिन के बारे में पूछ सकते हैं।',
      ],
    }
  }

  return {
    text: `I can only answer questions grounded in ${storeName}’s available verified sales and inventory data. Your question falls outside the data available here, so I will not invent figures.`,
    bullets: [
      'Supported topics: sales and gross profit for a date or period, best-selling products, dead-stock aging & locked cost, low-stock reorder candidates, and SKU profit margins.',
    ],
  }
}

function matchDraftResponse(
  query: string,
  language: CopilotLanguage,
  liveContext?: CopilotLiveContext,
): ResponseDraft {
  const today = liveContext?.todayIst ?? todayInIndia()
  const plan = planCopilotQuestion(query, liveContext?.products ?? null, today)
  const { intent, period, subject } = plan
  const asksAboutSales = intent === 'sales' || intent === 'profit_amount' || intent === 'best_selling'

  if (subject.kind === 'ambiguous' || subject.kind === 'unknown') {
    return buildSubjectProblemResponse(language, subject, liveContext)
  }
  if (period.kind === 'invalid' && (asksAboutSales || intent === 'unsupported' || subject.kind === 'product')) {
    return buildInvalidDateResponse(language, period.reason)
  }
  if (subject.kind === 'product') {
    return buildProductResponse(language, plan, subject.product, today, liveContext)
  }
  if (period.kind === 'multi') {
    if (intent === 'best_selling') return buildInvalidDateResponse(language, 'multiple')
    if (intent === 'sales' || intent === 'profit_amount') {
      return buildComparisonResponse(language, intent, period.periods, today, liveContext)
    }
  }
  if (intent === 'margin_rank') {
    const lowest = /\b(low|lower|lowest|thin|poor|least|worst)\b|कम/i.test(query)
    return buildMarginRankResponse(language, !lowest, liveContext)
  }

  const salesPeriod = plan.periods[0]
  if (intent === 'best_selling' && salesPeriod) {
    return buildBestSellingResponse(language, salesPeriod, today, liveContext)
  }
  if ((intent === 'sales' || intent === 'profit_amount') && salesPeriod) {
    const isToday = salesPeriod.fromDate === today && salesPeriod.toDate === today
    const loaded = liveContext?.periodSales
    if (intent === 'sales' && isToday && !(loaded && loaded.fromDate === today && loaded.toDate === today)) {
      return buildTodaySalesResponse(language, liveContext)
    }
    return buildPeriodResponse(language, intent, salesPeriod, today, liveContext)
  }

  switch (intent) {
    case 'locked_money':
    case 'dead_stock':
      return buildDeadStockResponse(language, intent === 'locked_money', liveContext)
    case 'reorder':
      return buildReorderResponse(language, liveContext)
    case 'improve_margin':
      return buildMarginImprovementResponse(language, liveContext)
    case 'profit_why':
      return buildProfitDecreaseResponse(language, liveContext)
    default:
      return buildUnsupportedResponse(language, liveContext)
  }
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
