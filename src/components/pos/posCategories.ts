import type { PosCatalogProduct } from '../../hooks/usePosCatalog.ts'

type WithCategory = Pick<PosCatalogProduct, 'category'>

/** The categories in the catalogue, A to Z, without blanks or repeats. */
export function listCategories(products: readonly WithCategory[]): readonly string[] {
  const names = new Set<string>()
  for (const product of products) {
    const name = product.category?.trim()
    if (name) names.add(name)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Products in one category; null means every product. */
export function filterByCategory<T extends WithCategory>(
  products: readonly T[],
  category: string | null,
): readonly T[] {
  return category === null
    ? products
    : products.filter((product) => product.category?.trim() === category)
}
