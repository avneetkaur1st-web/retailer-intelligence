import type {
  InventoryItem,
  InventorySortOption,
  InventoryThresholds,
  StockStatusFilter,
} from '../types/inventory.ts'
import type { FilterOption } from '../components/ui/FilterPills.tsx'
import type { SelectOption } from '../components/ui/SelectInput.tsx'

/**
 * Fictional illustrative demo inventory dataset for "Shree Ganesh Supermart" (Pune, MH).
 * All SKU counts, unit costs, selling prices, aging days, and recovery tips are sample
 * frontend demo data and do not represent real store or ERP records.
 */

export const INVENTORY_DEMO_NOTICE =
  'Illustrative Demo Data — SKU stock quantities, unit costs, margins, and dead-stock aging figures for Shree Ganesh Supermart are fictional sample records.'

export const DEFAULT_INVENTORY_THRESHOLDS: InventoryThresholds = {
  defaultReorderThreshold: 15,
  deadStockMinDaysUnsold: 60,
  healthyBarMaxMultiplier: 4,
}

export const INITIAL_INVENTORY_ITEMS: readonly InventoryItem[] = [
  {
    sku: 'SKU-FMCG-104',
    productName: 'Fortune Sunlite Refined Oil 1L',
    category: 'Staples & Oils',
    currentStock: 14,
    unitLabel: 'units',
    unitCost: 131,
    sellingPrice: 148,
    reorderThreshold: 20,
    unsoldDays: 2,
  },
  {
    sku: 'SKU-DRY-208',
    productName: 'Amul Pasteurised Butter 500g',
    category: 'Dairy & Beverages',
    currentStock: 9,
    unitLabel: 'units',
    unitCost: 233,
    sellingPrice: 285,
    reorderThreshold: 15,
    unsoldDays: 1,
  },
  {
    sku: 'SKU-PKG-419',
    productName: "Haldiram's Royal Mithai Box 1kg",
    category: 'Packaged Foods',
    currentStock: 64,
    unitLabel: 'units',
    unitCost: 562,
    sellingPrice: 760,
    reorderThreshold: 15,
    unsoldDays: 92,
    recoveryTip:
      'Demo AI Tip: Bundle with ₹500+ grocery bills at 15% off to recover ~₹41,300 within 10 days.',
  },
  {
    sku: 'SKU-FMCG-012',
    productName: 'Aashirvaad Shudh Chakki Atta 10kg',
    category: 'Staples & Oils',
    currentStock: 86,
    unitLabel: 'bags',
    unitCost: 398,
    sellingPrice: 455,
    reorderThreshold: 20,
    unsoldDays: 1,
  },
  {
    sku: 'SKU-PKG-511',
    productName: 'Patanjali Honey Twin Pack 500g',
    category: 'Packaged Foods',
    currentStock: 82,
    unitLabel: 'units',
    unitCost: 328,
    sellingPrice: 420,
    reorderThreshold: 15,
    unsoldDays: 74,
    recoveryTip:
      'Demo AI Tip: Move to checkout counter end-cap or return 40 units to distributor under credit note.',
  },
  {
    sku: 'SKU-HOM-302',
    productName: 'Surf Excel Matic Top Load 2kg',
    category: 'Home Care',
    currentStock: 48,
    unitLabel: 'packs',
    unitCost: 359,
    sellingPrice: 430,
    reorderThreshold: 15,
    unsoldDays: 3,
  },
  {
    sku: 'SKU-DRY-115',
    productName: 'Tata Tea Gold Leaf Pack 500g',
    category: 'Dairy & Beverages',
    currentStock: 52,
    unitLabel: 'packs',
    unitCost: 224,
    sellingPrice: 275,
    reorderThreshold: 15,
    unsoldDays: 2,
  },
  {
    sku: 'SKU-FMCG-209',
    productName: 'Daawat Rozana Basmati Rice 5kg',
    category: 'Staples & Oils',
    currentStock: 38,
    unitLabel: 'bags',
    unitCost: 355,
    sellingPrice: 425,
    reorderThreshold: 12,
    unsoldDays: 4,
  },
  {
    sku: 'SKU-DRY-312',
    productName: 'Mother Dairy Classic Curd Cup 400g',
    category: 'Dairy & Beverages',
    currentStock: 11,
    unitLabel: 'units',
    unitCost: 32,
    sellingPrice: 40,
    reorderThreshold: 15,
    unsoldDays: 1,
  },
  {
    sku: 'SKU-HOM-418',
    productName: 'Lizol Disinfectant Citrus 2L',
    category: 'Home Care',
    currentStock: 10,
    unitLabel: 'bottles',
    unitCost: 248,
    sellingPrice: 340,
    reorderThreshold: 15,
    unsoldDays: 65,
    recoveryTip:
      'Demo AI Tip: Pair as a weekend Home Care combo with Surf Excel 2kg at ₹699 to clear slow stock.',
  },
]

export const STOCK_STATUS_FILTER_OPTIONS: readonly FilterOption<StockStatusFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'healthy', label: 'Healthy' },
  { value: 'low_stock', label: 'Low Stock' },
  { value: 'dead_stock', label: 'Dead Stock' },
]

export const INVENTORY_SORT_OPTIONS: readonly SelectOption<InventorySortOption>[] = [
  { value: 'default', label: 'Default Order' },
  { value: 'name-asc', label: 'Product name (A to Z)' },
  { value: 'name-desc', label: 'Product name (Z to A)' },
  { value: 'stock-asc', label: 'Current stock (low to high)' },
  { value: 'stock-desc', label: 'Current stock (high to low)' },
  { value: 'value-desc', label: 'Inventory value (high to low)' },
  { value: 'margin-desc', label: 'Profit margin (high to low)' },
]

export const SAMPLE_TALLY_IMPORT_CSV = [
  'Item Code,Particulars,Group,Closing Qty,Purchase Rate,MRP,UOM,Days Unsold',
  'SKU-DRY-410,Amul Taaza Toned Milk 1L,Dairy & Beverages,60,54,68,packs,1',
  'SKU-FMCG-104,Fortune Sunlite Refined Oil 1L,Staples & Oils,45,130,148,units,1',
  'SKU-PKG-605,Britannia Good Day Butter 600g,Packaged Foods,12,112,140,packs,5',
].join('\n')
