export function formatInr(amount: number): string {
  const rounded = Math.round(amount * 100) / 100
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  })}`
}

export function calculateProfitMarginPercent(
  unitCost: number,
  sellingPrice: number,
): number {
  if (sellingPrice <= 0) return 0
  return ((sellingPrice - unitCost) / sellingPrice) * 100
}

export function formatMarginPercent(marginPercent: number): string {
  return `${marginPercent.toFixed(1)}%`
}
