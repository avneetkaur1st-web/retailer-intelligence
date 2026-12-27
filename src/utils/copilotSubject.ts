// Which product a Co-Pilot question is about, and what must be read to answer
// it. A question that narrows to something we cannot identify is never answered
// with whole-shop figures.

import type { ProductRecord } from '../types/inventory.ts'
import {
  analyzeCopilotQuery,
  requiredSalesPeriods,
  type CopilotPeriod,
  type CopilotQueryAnalysis,
} from './copilotIntent.ts'
import { todayInIndia } from './staffValidation.ts'

export type CopilotSubject =
  | { readonly kind: 'store' }
  | { readonly kind: 'product'; readonly product: ProductRecord }
  | { readonly kind: 'ambiguous'; readonly products: readonly ProductRecord[] }
  /** The question narrows to words that match no product. */
  | { readonly kind: 'unknown'; readonly words: readonly string[] }

// Words a question about the whole shop is made of. Anything else is taken to
// be a filter (a product, customer, payment method…), so keep this list to words
// that can never narrow the figures.
const ORDINARY_WORDS = new Set(
  `a about after ago all also am an and any are around as at average be been before best between bill billing
  bills both boost bought business by can collect collected compare compared compares comparison could current daily date
  dates day days decrease decreased decreasing decline declined declining did do does doing done drop dropped dropping
  during each earn earned earning earnings entire exactly fall falling fast fell figure figures first for fourth from
  get give got grew gross grow had has have hello here hey hi high higher highest how i improve in increase increased
  increasing inr is it its just kindly know last least less like list look low lower lowest made make many margin margins
  may me mine money month monthly months more most moving mtd much my net new next now number of on only or our out
  overall past per performance please poor popular previous product products profit profits put quantity raise reduce
  reduced reducing report revenue rs rupees sale sales second seen sell selling sells shop should show shows since sku
  skus so sold stock store summary tell than that the their them then there these thin third this those through till to
  today todays top total totals turnover two unit units until up us value versus vs was we week weekly weeks were what
  when where which who whole why will with worst would yesterday yet you your amount items item pieces seller
  sellers far rate rates percent percentage
  aaj kal ka ki ke kitna kitni kitne hai hain hua hui hue mera meri mere bikri bika becha
  अपना अपनी अपने अब अभी आज आपका इस उधार उत्पाद और कब कम कमाई कमाया कल का की कुल के कैसे को कौन क्या क्यों खाता घट घटा घटी
  कितना कितनी कितने सा सी गया गई गए ज़्यादा ज्यादा तक तारीख तुलना था थी थे दिखाएं दिखाएँ दिखाओ दिन दिनों दुकान ने पर परसों पहला पहले पिछले पूरे
  प्रोडक्ट प्रॉफिट प्रति बढ़ाऊँ बढ़ाऊं बढ़ाएं बढ़ाने बढ़ा बताइए बताएं बताओ बिका बिकने बिकने बिके बिक्री बिल बीते बेचा बेस्ट
  महीने महीनों मार्जिन मासिक मुझे मुनाफा मुनाफ़ा में मेरा मेरी मेरे मैं मैंने रहा रही रहे लाभ वाला वाले वाली सकल सप्ताह
  सबसे सामान से सेल स्टॉक स्टोर हफ्ते हफ़्ते हम हमने हमारी हुआ हुई हुए हूँ है हैं हो होगा दूसरे तीसरे चौथे आखिरी`
    .split(/\s+/),
)

/** Numbers, dates, sizes and month or weekday names never name a product by themselves. */
const DATE_WORD =
  /^(\d{1,4}(st|nd|rd|th)?|\d+[./-]\d+([./-]\d+)?|january|jan|february|feb|march|mar|april|apr|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec|sunday|monday|tuesday|wednesday|thursday|friday|saturday|जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर|kg|g|gm|ml|l|ltr|litre|diwali|holi|festival|weekend|quarter|year|yearly|annual|tomorrow)$/

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/\u0964|\u0965/g, ' ')
    .split(/[^a-z0-9./\p{Script=Devanagari}-]+/u)
    .map((word) => word.replace(/^[./-]+|[./-]+$/g, ''))
    .flatMap((word) => (/^[\d./-]+$/.test(word) ? [word] : word.split(/[./-]+/)))
    .filter(Boolean)
}

const singular = (word: string) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word)
const isFilterWord = (word: string) => !ORDINARY_WORDS.has(word) && !DATE_WORD.test(word)

/**
 * The product a question names, and the question without that name (so that a
 * name such as "Popular Soap" or "Tea 250g" cannot change the intent or dates).
 */
export function findCopilotSubject(
  question: string,
  products: readonly ProductRecord[] | null,
): { readonly subject: CopilotSubject; readonly question: string } {
  const asked = words(question)
  const phrase = ` ${asked.join(' ')} `
  const catalogue = products ?? []

  // A full product name in the question settles it, longest first.
  const named = catalogue
    .map((product) => ({ product, name: words(product.productName).join(' ') }))
    .filter((item) => item.name && phrase.includes(` ${item.name} `))
    .sort((a, b) => b.name.length - a.name.length)
  if (named.length > 0) {
    const longest = named.filter((item) => item.name === named[0].name)
    const remaining = phrase.replace(` ${named[0].name} `, ' ').trim()
    const extra = words(remaining).filter(isFilterWord)
    const subject: CopilotSubject =
      extra.length > 0
        ? { kind: 'unknown', words: extra }
        : longest.length > 1
          ? { kind: 'ambiguous', products: longest.map((item) => item.product) }
          : { kind: 'product', product: named[0].product }
    return { subject, question: remaining }
  }

  const filters = asked.filter(isFilterWord)
  if (filters.length === 0) return { subject: { kind: 'store' }, question }
  const matches = catalogue.filter((product) => {
    const name = new Set(words(product.productName).map(singular))
    return filters.every((word) => name.has(singular(word)))
  })
  const remaining = asked.filter((word) => !filters.includes(word)).join(' ')
  if (matches.length === 1) return { subject: { kind: 'product', product: matches[0] }, question: remaining }
  if (matches.length > 1) return { subject: { kind: 'ambiguous', products: matches }, question: remaining }
  return { subject: { kind: 'unknown', words: filters }, question }
}

/** Intents whose answer changes when the question names a product. */
const PRODUCT_INTENTS = new Set(['sales', 'profit_amount', 'best_selling', 'margin_rank', 'profit_why', 'improve_margin'])

export interface CopilotPlan extends CopilotQueryAnalysis {
  readonly subject: CopilotSubject
  /** Dates to read before answering. */
  readonly periods: readonly CopilotPeriod[]
  /** Whether those dates' sale lines are needed as well as their totals. */
  readonly withProducts: boolean
}

export function planCopilotQuestion(
  question: string,
  products: readonly ProductRecord[] | null,
  today: string = todayInIndia(),
): CopilotPlan {
  const found = findCopilotSubject(question, products)
  const analysis = analyzeCopilotQuery(found.question, today)
  if (!PRODUCT_INTENTS.has(analysis.intent)) {
    const whole = analyzeCopilotQuery(question, today)
    return { ...whole, subject: { kind: 'store' }, periods: requiredSalesPeriods(whole, today), withProducts: false }
  }

  const { subject } = found
  if (subject.kind === 'ambiguous' || subject.kind === 'unknown') {
    return { ...analysis, subject, periods: [], withProducts: false }
  }
  if (subject.kind === 'store') {
    return {
      ...analysis,
      subject,
      periods: requiredSalesPeriods(analysis, today),
      withProducts: analysis.intent === 'best_selling',
    }
  }

  // One product. Sales need its sale lines. Profit needs them only when dates
  // are named; otherwise the answer is the margin at its current prices.
  const dated = analysis.period.kind === 'range' || analysis.period.kind === 'multi'
  const wantsSales = analysis.intent === 'sales' || analysis.intent === 'best_selling'
  const wantsProfit = analysis.intent !== 'improve_margin' && !wantsSales && dated
  const periods = wantsSales
    ? requiredSalesPeriods(analysis, today)
    : wantsProfit
      ? requiredSalesPeriods({ ...analysis, intent: 'profit_amount' }, today)
      : []
  return { ...analysis, subject, periods, withProducts: periods.length > 0 }
}
