import { Link } from 'react-router-dom'

export type MarketIntelligenceTab = 'buyers' | 'competitors' | 'insights'

const TABS: readonly { readonly value: MarketIntelligenceTab; readonly label: string; readonly to: string }[] = [
  { value: 'buyers', label: 'Potential Buyers', to: '/market/buyers' },
  { value: 'competitors', label: 'Potential Competitors', to: '/market/competitors' },
  { value: 'insights', label: 'AI Market Insights', to: '/market/insights' },
]

export interface MarketIntelligenceTabsProps {
  readonly active: MarketIntelligenceTab
}

export function MarketIntelligenceTabs({ active }: MarketIntelligenceTabsProps) {
  return (
    <nav aria-label="Market Intelligence views" className="flex flex-wrap gap-gutter-lg">
      {TABS.map((tab) => {
        const isCurrent = tab.value === active
        return (
          <Link
            key={tab.value}
            to={tab.to}
            aria-current={isCurrent ? 'page' : undefined}
            className={`py-gutter-xs border-b-2 font-label text-label-lg whitespace-nowrap transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              isCurrent
                ? 'border-chocolate font-bold text-on-surface mi-tab-active'
                : 'border-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}
