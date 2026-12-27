// Deterministic reading of a Co-Pilot question: what is asked, and for which
// India calendar dates. No language model is involved. A date that cannot be
// read is reported as such; it is never replaced with today.

import { addDays, formatCalendarDate, isCalendarDate, todayInIndia } from './staffValidation.ts'

export interface CopilotPeriod {
  /** Inclusive India calendar dates. */
  readonly fromDate: string
  readonly toDate: string
  readonly labelEn: string
  readonly labelHi: string
}

export type CopilotPeriodParse =
  | { readonly kind: 'none' }
  | { readonly kind: 'range'; readonly period: CopilotPeriod }
  /** Two periods asked about together; the newer one is first. */
  | { readonly kind: 'multi'; readonly periods: readonly [CopilotPeriod, CopilotPeriod] }
  | { readonly kind: 'invalid'; readonly reason: 'future' | 'bad_date' | 'unsupported' | 'too_long' | 'multiple' }

export type CopilotIntent =
  | 'best_selling'
  | 'margin_rank'
  | 'locked_money'
  | 'dead_stock'
  | 'reorder'
  | 'improve_margin'
  | 'profit_why'
  | 'profit_amount'
  | 'sales'
  | 'unsupported'

export interface CopilotQueryAnalysis {
  readonly intent: CopilotIntent
  readonly period: CopilotPeriodParse
}

const MAX_DAYS = 366

const MONTHS: readonly (readonly string[])[] = [
  ['january', 'jan', 'जनवरी'],
  ['february', 'feb', 'फरवरी', 'फ़रवरी'],
  ['march', 'mar', 'मार्च'],
  ['april', 'apr', 'अप्रैल'],
  ['may', 'मई'],
  ['june', 'jun', 'जून'],
  ['july', 'jul', 'जुलाई'],
  ['august', 'aug', 'अगस्त'],
  ['september', 'sept', 'sep', 'सितंबर', 'सितम्बर'],
  ['october', 'oct', 'अक्टूबर', 'अक्तूबर'],
  ['november', 'nov', 'नवंबर', 'नवम्बर'],
  ['december', 'dec', 'दिसंबर', 'दिसम्बर'],
]

const MONTH_WORDS = MONTHS.flat().sort((a, b) => b.length - a.length)
const MONTH_RE = `(${MONTH_WORDS.join('|')})`
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function monthNumber(word: string): number {
  return MONTHS.findIndex((names) => names.includes(word)) + 1
}

const pad = (n: number) => String(n).padStart(2, '0')

function single(date: string, labelEn?: string, labelHi?: string): CopilotPeriodParse {
  const text = formatCalendarDate(date)
  return {
    kind: 'range',
    period: {
      fromDate: date,
      toDate: date,
      labelEn: labelEn ? `${labelEn} (${text})` : `on ${text}`,
      labelHi: labelHi ? `${labelHi} (${text})` : `${text} को`,
    },
  }
}

function span(fromDate: string, toDate: string, labelEn?: string, labelHi?: string): CopilotPeriodParse {
  if (fromDate > toDate) return { kind: 'invalid', reason: 'bad_date' }
  if (addDays(fromDate, MAX_DAYS - 1) < toDate) return { kind: 'invalid', reason: 'too_long' }
  const dates = `${formatCalendarDate(fromDate)} – ${formatCalendarDate(toDate)}`
  return {
    kind: 'range',
    period: {
      fromDate,
      toDate,
      labelEn: labelEn ? `${labelEn} (${dates})` : `from ${dates}`,
      labelHi: labelHi ? `${labelHi} (${dates})` : `${dates} के दौरान`,
    },
  }
}

interface FoundDate {
  readonly index: number
  readonly end: number
  /** null when the text looks like a date but is not one. */
  readonly date: string | null
  /** True when the question did not name a year. */
  readonly yearless: boolean
}

/** A date written without a year means the latest one that is not in the future. */
function dated(day: number, month: number, year: number | null, today: string): string | null {
  const currentYear = Number(today.slice(0, 4))
  let value = `${year ?? currentYear}-${pad(month)}-${pad(day)}`
  if (year === null && value > today) value = `${currentYear - 1}-${pad(month)}-${pad(day)}`
  return isCalendarDate(value) ? value : null
}

const RANGE_WORDS = '(?:-|–|—|to\\b|up ?to\\b|till\\b|until\\b|through\\b|and\\b|से(?=\\s|\\d))'

/**
 * Writes the shared month (and year) of "1 to 15 December" or "December 1-15"
 * onto both days, so that each is read as a date of its own.
 */
function expandSharedMonth(q: string): string {
  const day = '(\\d{1,2})(?:st|nd|rd|th)?'
  const dayFirst = new RegExp(
    `(?<![\\d/.-])${day}\\s*(${RANGE_WORDS})\\s*(?:the )?${day}\\s+(?:of\\s+)?${MONTH_RE}(?![a-z])\\.?(,?\\s*\\d{4})?`,
    'g',
  )
  const monthFirst = new RegExp(
    `(?<![a-z])${MONTH_RE}(?![a-z])\\.?\\s+${day}\\s*(${RANGE_WORDS})\\s*(?:the )?${day}(?![\\d/]|\\s*${MONTH_RE}(?![a-z]))(,?\\s*\\d{4})?`,
    'g',
  )
  return q
    .replace(dayFirst, (_m, d1, sep, d2, month, year = '') => `${d1} ${month}${year} ${sep} ${d2} ${month}${year}`)
    .replace(monthFirst, (_m, month, d1, sep, d2, _other, year = '') => `${d1} ${month}${year} ${sep} ${d2} ${month}${year}`)
}

/** The dates written in the question, and the question with them blanked out. */
function findExplicitDates(q: string, today: string): { readonly found: FoundDate[]; readonly rest: string } {
  const found: FoundDate[] = []
  let rest = q
  const take = (re: RegExp, read: (m: RegExpMatchArray) => { date: string | null; yearless: boolean }) => {
    for (const match of rest.matchAll(re)) {
      found.push({ index: match.index, end: match.index + match[0].length, ...read(match) })
    }
    rest = rest.replace(re, (text) => ' '.repeat(text.length))
  }
  const year = (text: string | undefined) =>
    text === undefined ? null : text.length === 2 ? 2000 + Number(text) : Number(text)
  const read = (day: number, month: number, y: number | null) => ({ date: dated(day, month, y, today), yearless: y === null })

  take(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m) => read(Number(m[3]), Number(m[2]), Number(m[1])))
  // Indian order: day/month/year.
  take(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g, (m) => read(Number(m[1]), Number(m[2]), year(m[3])))
  take(/\b(\d{1,2})\/(\d{1,2})\b/g, (m) => read(Number(m[1]), Number(m[2]), null))
  take(
    new RegExp(`(?<![\\d])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?![a-z])\\.?(?:,?\\s*(\\d{4}))?`, 'g'),
    (m) => read(Number(m[1]), monthNumber(m[2]), year(m[3])),
  )
  take(
    new RegExp(`(?<![a-z])${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*(\\d{4}))?`, 'g'),
    (m) => read(Number(m[2]), monthNumber(m[1]), year(m[3])),
  )
  return { found: found.sort((a, b) => a.index - b.index), rest }
}

/** The two ends of a written range, giving a yearless end the other end's year. */
function rangeEnds(first: FoundDate, second: FoundDate): readonly [string, string] {
  let from = first.date!
  let to = second.date!
  const inYear = (date: string, year: number) => `${year}${date.slice(4)}`
  const yearOf = (date: string) => Number(date.slice(0, 4))
  if (first.yearless && second.yearless) {
    // Within one month the order typed does not matter.
    if (from.slice(5, 7) === to.slice(5, 7)) {
      to = inYear(to, yearOf(from))
      return from <= to ? [from, to] : [to, from]
    }
    to = inYear(to, yearOf(from))
    if (to < from) to = inYear(to, yearOf(from) + 1)
  } else if (first.yearless) {
    from = inYear(from, yearOf(to))
    if (from > to) from = inYear(from, yearOf(to) - 1)
  } else if (second.yearless) {
    to = inYear(to, yearOf(from))
    if (to < from) to = inYear(to, yearOf(from) + 1)
  }
  return from <= to ? [from, to] : [to, from]
}

function monthSpan(year: number, month: number, today: string, labelEn?: string, labelHi?: string): CopilotPeriodParse {
  const from = `${year}-${pad(month)}-01`
  if (from > today) return { kind: 'invalid', reason: 'future' }
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`
  const last = addDays(next, -1)
  return span(from, last > today ? today : last, labelEn, labelHi)
}

const WEEK_ORDINALS: Readonly<Record<string, number>> = {
  first: 1, '1st': 1, पहले: 1, पहला: 1, second: 2, '2nd': 2, दूसरे: 2, third: 3, '3rd': 3, तीसरे: 3,
  fourth: 4, '4th': 4, चौथे: 4, last: 5, आखिरी: 5,
}

/** Week 1 is days 1–7 of the month, week 2 days 8–14, and so on; "last" is its final 7 days. */
function monthWeekSpan(year: number, month: number, week: number, today: string): CopilotPeriodParse {
  const monthStart = `${year}-${pad(month)}-01`
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`
  const from = week === 5 ? addDays(next, -7) : addDays(monthStart, (week - 1) * 7)
  if (from > today) return { kind: 'invalid', reason: 'future' }
  const end = week === 5 ? addDays(next, -1) : addDays(from, 6)
  return span(from, end > today ? today : end)
}

interface Mention {
  /** Identifies the period, so that two can be paired. */
  readonly key: string
  readonly parse: CopilotPeriodParse
}

const PAIRS: readonly (readonly [string, string])[] = [
  ['today', 'yesterday'],
  ['this week', 'last week'],
  ['this month', 'last month'],
]

export function parseCopilotPeriod(query: string, today: string = todayInIndia()): CopilotPeriodParse {
  const q = expandSharedMonth(query.toLowerCase().replace(/\s+/g, ' ').trim())
  const has = (re: RegExp) => re.test(q)
  const invalid = (reason: 'future' | 'bad_date' | 'unsupported' | 'too_long' | 'multiple'): CopilotPeriodParse => ({
    kind: 'invalid',
    reason,
  })

  const [currentYear, currentMonth] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const previousMonth = currentMonth === 1 ? 12 : currentMonth - 1
  const previousMonthYear = currentMonth === 1 ? currentYear - 1 : currentYear
  // Weeks start on Monday.
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))

  const explicit = findExplicitDates(q, today)
  let rest = explicit.rest

  const mentions: Mention[] = []
  /** Records every phrase the pattern finds, then blanks it so that it is read once. */
  const take = (re: RegExp, read: (m: RegExpMatchArray) => Mention) => {
    const global = new RegExp(re.source, 'g')
    for (const match of rest.matchAll(global)) mentions.push(read(match))
    rest = rest.replace(global, (text) => ' '.repeat(text.length))
  }
  const fixed = (key: string, parse: CopilotPeriodParse) => () => ({ key, parse })

  // A week of a month, before "last week" and month names can claim its words.
  const monthOf = (name: string, year: string | undefined): readonly [number, number] => {
    if (/last month|previous month|पिछले महीने/.test(name)) return [previousMonthYear, previousMonth]
    const month = monthNumber(name)
    if (month === 0) return [currentYear, currentMonth]
    return [year ? Number(year) : month > currentMonth ? currentYear - 1 : currentYear, month]
  }
  const ordinal = '(first|1st|second|2nd|third|3rd|fourth|4th|last)'
  const monthName = `(this month|the month|current month|last month|previous month|इस महीने|पिछले महीने|${MONTH_WORDS.join('|')})`
  const weekMention = (word: string, name: string, year: string | undefined): Mention => {
    const [y, m] = monthOf(name, year)
    const week = WEEK_ORDINALS[word]
    return { key: `week ${week} of ${y}-${m}`, parse: monthWeekSpan(y, m, week, today) }
  }
  take(
    new RegExp(`\\b${ordinal} week (?:of|in) (?:the month of )?${monthName}(?![a-z])(?:,? (\\d{4}))?`),
    (m) => weekMention(m[1], m[2], m[3]),
  )
  take(
    new RegExp(`(?<![a-z])${monthName}(?:'s)?(?: (\\d{4}))? ${ordinal} week\\b`),
    (m) => weekMention(m[3], m[1], m[2]),
  )
  take(
    new RegExp(`${monthName} के (पहले|पहला|दूसरे|तीसरे|चौथे|आखिरी) (?:हफ्ते|हफ़्ते|सप्ताह)`),
    (m) => weekMention(m[2], m[1], undefined),
  )

  take(/\bday before yesterday\b|परसों/, fixed('day before', single(addDays(today, -2), 'the day before yesterday', 'परसों')))
  take(/\byesterday'?s?\b|(?<=^|\s)कल(?=$|[\s?।,])/, fixed('yesterday', single(addDays(today, -1), 'yesterday', 'कल')))
  if (has(/\btomorrow\b|\bnext (week|month|year)\b/)) return invalid('future')
  take(/\b(\d{1,3}) days? ago\b|(\d{1,3}) दिन पहले/, (m) => {
    const days = Number(m[1] ?? m[2])
    return { key: `${days} days ago`, parse: single(addDays(today, -days)) }
  })
  take(/\b(?:last|past|previous) (\d{1,4}) days?\b|(?:पिछले|बीते) (\d{1,4}) दिन(?:ों)?/, (m) => {
    const days = Number(m[1] ?? m[2])
    const parse =
      days < 1
        ? invalid('bad_date')
        : days > MAX_DAYS
          ? invalid('too_long')
          : span(addDays(today, -(days - 1)), today, `in the last ${days} days`, `पिछले ${days} दिनों में`)
    return { key: `last ${days} days`, parse }
  })
  if (!has(/\b(reorder|restock|buy|order|purchase)\b/)) {
    take(/\bthis week'?s?\b|\bcurrent week\b|इस (?:हफ्ते|सप्ताह)/, fixed('this week', span(monday, today, 'this week', 'इस हफ्ते')))
  }
  take(
    /\b(?:last|previous) week'?s?\b|पिछले (?:हफ्ते|सप्ताह)/,
    fixed('last week', span(addDays(monday, -7), addDays(monday, -1), 'last week', 'पिछले हफ्ते')),
  )
  const lastMonth = () => monthSpan(previousMonthYear, previousMonth, today, 'last month', 'पिछले महीने')
  const thisMonth = () => monthSpan(currentYear, currentMonth, today, 'this month', 'इस महीने')
  take(/\b(?:last|previous) month'?s?\b|पिछले महीने/, () => ({ key: 'last month', parse: lastMonth() }))
  take(/\b(?:this|current) month'?s?\b|\bmonthly\b|\bmonth to date\b|\bmtd\b|इस महीने|मासिक/, () => ({
    key: 'this month',
    parse: thisMonth(),
  }))

  // Month names. "may" and "mar" are ordinary words unless something dates them.
  let uncuedMonth = false
  take(
    new RegExp(`(?:\\b(in|for|of|during) )?(?<![a-z\\u0900-\\u097F])${MONTH_RE}(?![a-z\\u0900-\\u097F])(?: (\\d{4}))?( (?:में|की|का)(?![\\u0900-\\u097F]))?`),
    (m) => {
      const [, cue, name, year, hindiCue] = m
      if ((name === 'may' || name === 'mar') && !cue && !year && !hindiCue) return { key: 'word', parse: { kind: 'none' } }
      const [y, month] = monthOf(name, year)
      if (!cue && !year && !hindiCue) uncuedMonth = true
      if (y === currentYear && month === currentMonth) return { key: 'this month', parse: thisMonth() }
      if (y === previousMonthYear && month === previousMonth) return { key: 'last month', parse: lastMonth() }
      return { key: `${y}-${month}`, parse: monthSpan(y, month, today) }
    },
  )
  take(/\btoday'?s?\b|आज/, fixed('today', single(today, 'today', 'आज')))
  take(new RegExp(`(?:\\b(on|last) )?\\b(${WEEKDAYS.join('|')})\\b`), (m) => {
    const wanted = WEEKDAYS.indexOf(m[2])
    const now = new Date(`${today}T00:00:00Z`).getUTCDay()
    return {
      key: m[2],
      parse: m[1] ? single(addDays(today, -(((now - wanted + 6) % 7) + 1))) : invalid('unsupported'),
    }
  })

  const named = mentions.filter((mention) => mention.key !== 'word')
  const dates = explicit.found
  // Words that point at a further time which was not read above.
  const leftOver = dates.length === 2 ? rest.replace(/\b(between|from)\b/g, ' ') : rest
  // Includes a day range with no month, a bare year, and parts such as "first 10 days".
  const unread = /\b(ago|last|since|between|before|after|onwards|quarter|year|yearly|annual|diwali|holi|festival|weekend|week|month|months|days|half)\b|\bon (the )?\d{1,2}(st|nd|rd|th)?\b|\bfrom \d|\b\d{1,2}(st|nd|rd|th)? ?(to|-|–|से) ?\d{1,2}\b|\b(19|20)\d{2}\b/.test(
    leftOver.replace(/\bthis week'?s?\b/g, ' ').replace(/\bsince\b/g, ' '),
  )
  const since = has(/\bsince\b/) || q.includes(' से अब तक')

  if (dates.length > 0) {
    if (dates.some((item) => item.date === null)) return invalid('bad_date')
    if (unread) return invalid('unsupported')
    if (dates.length === 1) {
      const date = dates[0].date!
      if (date > today) return invalid('future')
      const others = named.map((mention) => mention.key)
      const toNow = others.length === 1 && (others[0] === 'today' || others[0] === 'yesterday') &&
        has(/\b(from|to|till|until|through|since)\b| से /)
      if (toNow) return span(date, others[0] === 'today' ? today : addDays(today, -1))
      if (others.length > 0) return invalid('multiple')
      if (since) return span(date, today, 'since that date', 'उस तारीख से')
      if (has(/\b(before|after|until|till)\b/)) return invalid('unsupported')
      return single(date)
    }
    if (dates.length > 2 || named.length > 0) return invalid('multiple')
    const [first, second] = dates
    const between = q.slice(first.end, second.index).trim().replace(/\s*the$/, '')
    const joined = /^(?:-|–|—|to|up ?to|till|until|through|से)$/.test(between) || (between === 'and' && has(/\bbetween\b/))
    if (!joined) return invalid('multiple')
    const [from, to] = rangeEnds(first, second)
    if (to > today) return invalid('future')
    return span(from, to)
  }

  if (named.length > 2) return invalid('multiple')
  if (named.length === 2) {
    if (unread) return invalid('unsupported')
    for (const [newer, older] of PAIRS) {
      const a = named.find((mention) => mention.key === newer)?.parse
      const b = named.find((mention) => mention.key === older)?.parse
      if (a?.kind === 'range' && b?.kind === 'range') return { kind: 'multi', periods: [a.period, b.period] }
    }
    return invalid('multiple')
  }
  if (named.length === 1) {
    const [{ key, parse }] = named
    if (unread) return invalid('unsupported')
    if (parse.kind !== 'range') return parse
    if (since && key !== 'today') return span(parse.period.fromDate, today, 'since then', 'तब से')
    // A month named without "in", "for" or a year is not certainly a date.
    if (uncuedMonth) return invalid('unsupported')
    return parse
  }

  // Words that point at a time which this reader does not understand.
  if (unread || since) return invalid('unsupported')
  return { kind: 'none' }
}

export function classifyCopilotIntent(query: string): CopilotIntent {
  const q = query.trim().toLowerCase()
  const has = (re: RegExp) => re.test(q)
  const any = (...words: string[]) => words.some((word) => q.includes(word))

  const profit = has(/\b(profit|profits|margin|margins|earning|earnings|earned|earn)\b/) || any('मुनाफा', 'मुनाफ़ा', 'लाभ', 'मार्जिन', 'कमाई', 'कमाया')
  const improving = has(/\b(improve|increase|boost|raise|grow)\b/) || any('बढ़ा', 'सुधार')
  const asksWhy = has(/\bwhy\b|\b(decreas\w*|declin\w*|drop\w*|falling|fell|reduc\w*)\b/) || any('घट', 'क्यों')
  const asksForStock = has(/\b(re-?order\w*|re-?stock\w*|low[- ]stock|out[- ]of[- ]stock|running (low|out))\b/) || any('रीऑर्डर', 'कम स्टॉक')

  // "Which products have low margin?" is about margins, not about low stock.
  const ranked = has(/\b(low|lower|lowest|thin|poor|least|worst|high|higher|highest|best|top|most)\b/) || any('सबसे', 'कम', 'ज्यादा', 'ज़्यादा')
  const aboutProducts = has(/\b(products?|items?|skus?|stock)\b/) || any('प्रोडक्ट', 'उत्पाद', 'सामान') ||
    has(/\b(low|lowest|high|highest)[- ](profit[- ])?margins?\b/)
  if (profit && ranked && aboutProducts && !improving && !asksWhy && !asksForStock) return 'margin_rank'

  if (
    has(/\bbest[- ]?sell(ing|ers?)\b|\btop[- ]?sell(ing|ers?)\b|\bmost[- ]sold\b|\bpopular\b|\bfast[- ]moving\b/) ||
    has(/\bsell(s|ing)? (the )?(most|best)\b|\bsold (the )?most\b|\btop (\d+ )?(selling )?(products?|items?)\b/) ||
    any('सबसे ज्यादा बिक', 'सबसे ज़्यादा बिक', 'बिकने वाले')
  ) {
    return 'best_selling'
  }

  const stockContext = has(/\b(unsold|dead[- ]stock|stock|inventory|aging)\b/) || any('स्टॉक', 'बिना बिके', 'बिना बिका')
  if (
    has(/\blocked\b/) ||
    (has(/\b(money|capital)\b/) && stockContext) ||
    any('फंसा', 'पूंजी') ||
    (q.includes('पैसा') && stockContext)
  ) {
    return 'locked_money'
  }
  if (
    has(/\bdead[- ]stock\b|\bunsold\b|\baging\b|\bslow[- ]moving\b|\bnot (been )?(selling|sold)\b/) ||
    any('डेड स्टॉक', 'डेड-स्टॉक', 'बिना बिके', 'बिना बिका')
  ) {
    return 'dead_stock'
  }

  if (
    has(/\bre-?order(ed|ing)?\b|\blow[- ]stock\b|\bre-?stock(ed|ing)?\b|\bout[- ]of[- ]stock\b/) ||
    has(/\b(running|run|runs|getting|going) (very )?(low|out)\b|\blow (on|in) (stock|inventory|supply|supplies)\b/) ||
    has(/\bfinishing (soon|up|fast)\b/) ||
    has(/\b(stock|inventory|products?|items?)\b.{0,30}\b(low|finishing|finished|ending)\b|\b(low|finishing) (stock|products?|items?|inventory)\b/) ||
    has(/\b(should|need|have) (i )?(to )?(re)?(order|buy|purchase|stock up)\b/) ||
    any('रीऑर्डर', 'कम स्टॉक', 'स्टॉक कम', 'खत्म होने', 'ख़त्म होने', 'कम बचा', 'कम हो रहा', 'मंगाना')
  ) {
    return 'reorder'
  }

  if (profit && improving) return 'improve_margin'
  if (profit && (has(/\b(why|decreas\w*|declin\w*|drop\w*|falling|fell|reduc\w*|low)\b/) || any('घट', 'क्यों', 'कम हो'))) {
    return 'profit_why'
  }
  if (profit) return 'profit_amount'

  // Advice and causes are not figures, and there is no worst-seller ranking.
  if (improving || asksWhy) return 'unsupported'
  if (has(/\b(least|worst|slowest|lowest)\b/) && has(/\b(sold|sell|selling|seller)\b/)) return 'unsupported'

  if (
    has(/\b(sales?|sell|sold|revenue|turnover|bills?|billing)\b/) ||
    any('बिक्री', 'बिका', 'बेचा', 'बिके') ||
    has(/\bhow much (money )?did (i|we) (make|collect)\b/) ||
    (has(/\b(compare[ds]?|comparison|vs|versus)\b|तुलना/) && has(/\b(today|yesterday|week|month)\b|आज|कल|महीने|हफ्ते/)) ||
    q.includes('आज')
  ) {
    return 'sales'
  }
  if (has(/\btoday\b/)) return 'sales'

  return 'unsupported'
}

export function analyzeCopilotQuery(query: string, today: string = todayInIndia()): CopilotQueryAnalysis {
  return { intent: classifyCopilotIntent(query), period: parseCopilotPeriod(query, today) }
}

/**
 * The dates whose sales must be read to answer; empty when the answer needs no
 * sales (or the date in the question cannot be used).
 */
export function requiredSalesPeriods(
  analysis: CopilotQueryAnalysis,
  today: string = todayInIndia(),
): readonly CopilotPeriod[] {
  const { intent, period } = analysis
  if (period.kind === 'invalid') return []
  if (intent !== 'sales' && intent !== 'profit_amount' && intent !== 'best_selling') return []
  if (period.kind === 'range') return [period.period]
  if (period.kind === 'multi') return period.periods
  // No date named: a stated default, never silently one day for another.
  const fallback =
    intent === 'profit_amount'
      ? monthSpan(Number(today.slice(0, 4)), Number(today.slice(5, 7)), today, 'this month', 'इस महीने')
      : intent === 'best_selling'
        ? span(addDays(today, -29), today, 'in the last 30 days', 'पिछले 30 दिनों में')
        : span(addDays(today, -6), today, 'in the last 7 days', 'पिछले 7 दिनों में')
  return fallback.kind === 'range' ? [fallback.period] : []
}

export function requiredSalesPeriod(
  analysis: CopilotQueryAnalysis,
  today: string = todayInIndia(),
): CopilotPeriod | null {
  return requiredSalesPeriods(analysis, today)[0] ?? null
}
