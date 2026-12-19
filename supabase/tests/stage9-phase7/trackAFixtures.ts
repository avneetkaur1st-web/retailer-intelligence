// Deterministic Track A persistent fixture definitions and guarded PostgreSQL
// seed SQL generator for Stage 9 Phase 7 Checkpoint 3B.
//
// Zero secrets or passwords live here. Every UUID strictly resides in the
// Phase 7 namespace (9a1e7...), completely disjoint from Phase 3 (9a1e5000-)
// and manual browser data ('delights').

import { buildPhase7Uuid } from './namespaceAndOwnership.ts'
import {
  EXPECTED_SERVER_IDENTITY,
  validateTestEntityIdentifier,
} from './safetyGuards.ts'

export type Phase7AccountAlias = 'u7a' | 'u7b' | 'u7i'
export type Phase7Role = 'retailer' | 'investor'

export interface Phase7AccountSpec {
  readonly alias: Phase7AccountAlias
  readonly email: string
  readonly role: Phase7Role
  readonly fullName: string
}

export interface TrackABusinessSpec {
  readonly alias: 'B7A' | 'B7B'
  readonly id: string
  readonly ownerAlias: 'u7a' | 'u7b'
  readonly storeName: string
  readonly legalName: string
  readonly ownerName: string
}

export interface TrackAProductSpec {
  readonly alias:
    | 'P7A_BULK'
    | 'P7A_SCARCE'
    | 'P7A_REV_1'
    | 'P7A_REV_2'
    | 'P7A_INACTIVE'
    | 'P7A_ZERO'
    | 'P7B_ITEM'
  readonly id: string
  readonly businessId: string
  readonly sku: string
  readonly productName: string
  readonly unitLabel: string
  readonly unitCost: string
  readonly sellingPrice: string
  readonly currentStock: string
  readonly hasInitialMovement: boolean
  readonly movementId: string | null
  readonly isActive: boolean
}

export const PHASE7_ACCOUNT_SPECS: readonly Phase7AccountSpec[] = [
  {
    alias: 'u7a',
    email: 'phase7-retailer-a@ri-phase7.example.test',
    role: 'retailer',
    fullName: 'Phase 7 Retailer A',
  },
  {
    alias: 'u7b',
    email: 'phase7-retailer-b@ri-phase7.example.test',
    role: 'retailer',
    fullName: 'Phase 7 Retailer B',
  },
  {
    alias: 'u7i',
    email: 'phase7-investor@ri-phase7.example.test',
    role: 'investor',
    fullName: 'Phase 7 Investor',
  },
]

export const TRACK_A_IMPORT_BATCH_ID = buildPhase7Uuid({
  track: 'a',
  runTag: 1,
  kind: '05',
  sequence: 1,
})

export const TRACK_A_BUSINESS_A_ID = buildPhase7Uuid({
  track: 'a',
  runTag: 1,
  kind: '02',
  sequence: 1,
})

export const TRACK_A_BUSINESS_B_ID = buildPhase7Uuid({
  track: 'a',
  runTag: 1,
  kind: '02',
  sequence: 2,
})

export const TRACK_A_BUSINESSES: readonly TrackABusinessSpec[] = [
  {
    alias: 'B7A',
    id: TRACK_A_BUSINESS_A_ID,
    ownerAlias: 'u7a',
    storeName: 'Phase 7 Store A',
    legalName: 'Phase 7 Store A Legal',
    ownerName: 'Phase 7 Retailer A',
  },
  {
    alias: 'B7B',
    id: TRACK_A_BUSINESS_B_ID,
    ownerAlias: 'u7b',
    storeName: 'Phase 7 Store B',
    legalName: 'Phase 7 Store B Legal',
    ownerName: 'Phase 7 Retailer B',
  },
]

export const TRACK_A_PRODUCTS: readonly TrackAProductSpec[] = [
  {
    alias: 'P7A_BULK',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 1 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-RICE-BULK',
    productName: 'Phase 7 Bulk Rice',
    unitLabel: 'kg',
    unitCost: '40.00',
    sellingPrice: '55.00',
    currentStock: '100.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 1 }),
    isActive: true,
  },
  {
    alias: 'P7A_SCARCE',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 2 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-SCARCE-OIL',
    productName: 'Phase 7 Scarce Oil',
    unitLabel: 'litre',
    unitCost: '80.00',
    sellingPrice: '100.00',
    currentStock: '10.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 2 }),
    isActive: true,
  },
  {
    alias: 'P7A_REV_1',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 3 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-REV-ONE',
    productName: 'Phase 7 Concurrent Item One',
    unitLabel: 'units',
    unitCost: '20.00',
    sellingPrice: '30.00',
    currentStock: '50.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 3 }),
    isActive: true,
  },
  {
    alias: 'P7A_REV_2',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 4 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-REV-TWO',
    productName: 'Phase 7 Concurrent Item Two',
    unitLabel: 'units',
    unitCost: '25.00',
    sellingPrice: '35.00',
    currentStock: '50.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 4 }),
    isActive: true,
  },
  {
    alias: 'P7A_INACTIVE',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 5 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-ARCHIVED',
    productName: 'Phase 7 Archived Product',
    unitLabel: 'units',
    unitCost: '10.00',
    sellingPrice: '15.00',
    currentStock: '5.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 5 }),
    isActive: false,
  },
  {
    alias: 'P7A_ZERO',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 6 }),
    businessId: TRACK_A_BUSINESS_A_ID,
    sku: 'P7-OUT-STOCK',
    productName: 'Phase 7 Out of Stock Product',
    unitLabel: 'units',
    unitCost: '10.00',
    sellingPrice: '15.00',
    currentStock: '0.000',
    hasInitialMovement: false,
    movementId: null,
    isActive: true,
  },
  {
    alias: 'P7B_ITEM',
    id: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '03', sequence: 7 }),
    businessId: TRACK_A_BUSINESS_B_ID,
    sku: 'P7B-SUGAR',
    productName: 'Phase 7 Store B Sugar',
    unitLabel: 'kg',
    unitCost: '30.00',
    sellingPrice: '42.00',
    currentStock: '100.000',
    hasInitialMovement: true,
    movementId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '06', sequence: 7 }),
    isActive: true,
  },
]

export function sqlTextLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function assertSafeUuid(id: string, requirePhase7Prefix: boolean, label: string): string {
  const check = validateTestEntityIdentifier({ id, requirePhase7Prefix })
  if (!check.ok) {
    throw new Error(`${label}: ${check.reasons.join(' ')}`)
  }
  return id.trim().toLowerCase()
}

export interface ResolvedPhase7UserIds {
  readonly u7a: string
  readonly u7b: string
  readonly u7i: string
}

/**
 * Generates an atomic guarded PostgreSQL script verifying the isolated test
 * server identity (7719508020808222182) and seeding Track A's 2 businesses,
 * 7 products, and 6 initial_import inventory movements (0 for P7A_ZERO).
 */
export function buildTrackASeedSql(users: ResolvedPhase7UserIds): string {
  const u7a = assertSafeUuid(users.u7a, false, 'u7a')
  const u7b = assertSafeUuid(users.u7b, false, 'u7b')
  const u7i = assertSafeUuid(users.u7i, false, 'u7i')

  if (new Set([u7a, u7b, u7i]).size !== 3) {
    throw new Error('u7a, u7b, and u7i must be three distinct user UUIDs.')
  }

  for (const biz of TRACK_A_BUSINESSES) {
    const bizCheck = validateTestEntityIdentifier({
      id: biz.id,
      businessName: biz.storeName,
      requirePhase7Prefix: true,
    })
    if (!bizCheck.ok) {
      throw new Error(`Invalid business ${biz.alias}: ${bizCheck.reasons.join(' ')}`)
    }
  }

  for (const prod of TRACK_A_PRODUCTS) {
    assertSafeUuid(prod.id, true, prod.alias)
    if (prod.hasInitialMovement) {
      if (prod.movementId === null) {
        throw new Error(`Product ${prod.alias} with positive stock must specify movementId.`)
      }
      assertSafeUuid(prod.movementId, true, `${prod.alias}.movementId`)
    } else if (prod.movementId !== null || prod.currentStock !== '0.000') {
      throw new Error(`Product ${prod.alias} must have 0.000 stock and null movementId.`)
    }
  }

  const businessValues = TRACK_A_BUSINESSES.map((biz) => {
    const ownerId = biz.ownerAlias === 'u7a' ? u7a : u7b
    return `(${sqlTextLiteral(biz.id)}, ${sqlTextLiteral(ownerId)}, ${sqlTextLiteral(biz.storeName)}, ${sqlTextLiteral(biz.legalName)}, ${sqlTextLiteral(biz.ownerName)}, 'fmcg_kirana', 'Testville', 'Teststate', true, NULL)`
  }).join(',\n    ')

  const productValues = TRACK_A_PRODUCTS.map(
    (p) =>
      `(${sqlTextLiteral(p.id)}, ${sqlTextLiteral(p.businessId)}, ${sqlTextLiteral(p.sku)}, ${sqlTextLiteral(p.productName)}, 'Phase 7 Grocery', ${sqlTextLiteral(p.unitLabel)}, ${p.unitCost}, ${p.sellingPrice}, ${p.currentStock}, ${p.isActive ? 'true' : 'false'})`,
  ).join(',\n    ')

  const positiveProducts = TRACK_A_PRODUCTS.filter((p) => p.hasInitialMovement)
  const movementValues = positiveProducts
    .map((p) => {
      const creatorId = p.businessId === TRACK_A_BUSINESS_A_ID ? u7a : u7b
      return `(${sqlTextLiteral(p.movementId!)}, ${sqlTextLiteral(p.businessId)}, ${sqlTextLiteral(p.id)}, 'initial_import', ${p.currentStock}, 0, ${p.currentStock}, ${p.unitCost}, ${sqlTextLiteral(TRACK_A_IMPORT_BATCH_ID)}, 'Phase 7 Track A initial stock', ${sqlTextLiteral(creatorId)})`
    })
    .join(',\n    ')

  return `-- Stage 9 Phase 7 Checkpoint 3B: Track A Persistent Fixtures
-- Safe idempotent seed for isolated test project ONLY (${EXPECTED_SERVER_IDENTITY}).
BEGIN READ WRITE;

SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';

DO $seed$
DECLARE
  c_expected_sysid constant text := ${sqlTextLiteral(EXPECTED_SERVER_IDENTITY)};
  c_u7a constant uuid := ${sqlTextLiteral(u7a)};
  c_u7b constant uuid := ${sqlTextLiteral(u7b)};
  c_u7i constant uuid := ${sqlTextLiteral(u7i)};
  c_b7a constant uuid := ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)};
  c_b7b constant uuid := ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)};
  c_zero_prod constant uuid := ${sqlTextLiteral(TRACK_A_PRODUCTS.find((p) => p.alias === 'P7A_ZERO')!.id)};
  v_sysid text;
  v_profile_count integer;
  v_biz_count integer;
  v_prod_count integer;
  v_mv_count integer;
  v_zero_mv integer;
  v_zero_stock numeric(12,3);
  v_sales_count integer;
  v_counter_count integer;
  v_mismatch_count integer;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'ABORT: Track A seeding requires role postgres, got %', current_user;
  END IF;

  SELECT c.system_identifier::text INTO v_sysid FROM pg_catalog.pg_control_system() AS c;
  IF v_sysid IS DISTINCT FROM c_expected_sysid THEN
    RAISE EXCEPTION 'ABORT: system_identifier mismatch (expected %, got %)', c_expected_sysid, v_sysid;
  END IF;

  -- Confirm all 3 Phase 7 profiles exist with expected roles.
  SELECT pg_catalog.count(*)
  INTO v_profile_count
  FROM public.profiles AS pf
  WHERE (pf.id = c_u7a AND pf.role = 'retailer')
     OR (pf.id = c_u7b AND pf.role = 'retailer')
     OR (pf.id = c_u7i AND pf.role = 'investor');

  IF v_profile_count <> 3 THEN
    RAISE EXCEPTION 'ABORT: expected 3 verified Phase 7 profiles before seeding Track A, found %', v_profile_count;
  END IF;

  -- Ensure U7A and U7B do not already own a different active business.
  IF EXISTS (
    SELECT 1 FROM public.businesses AS b
    WHERE ((b.owner_user_id = c_u7a AND b.id <> c_b7a) OR (b.owner_user_id = c_u7b AND b.id <> c_b7b))
      AND b.is_active = true
  ) THEN
    RAISE EXCEPTION 'ABORT: U7A or U7B already owns another active business.';
  END IF;

  INSERT INTO public.businesses (
    id, owner_user_id, store_name, legal_name, owner_name,
    business_category, city, state, is_active, archived_at
  )
  VALUES
    ${businessValues}
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.products (
    id, business_id, sku, product_name, category, unit_label,
    unit_cost, selling_price, current_stock, is_active
  )
  VALUES
    ${productValues}
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.inventory_movements (
    id, business_id, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_snapshot, reference_id, note, created_by
  )
  VALUES
    ${movementValues}
  ON CONFLICT (id) DO NOTHING;

  SELECT pg_catalog.count(*) INTO v_biz_count
  FROM public.businesses AS b
  WHERE (b.id = c_b7a AND b.owner_user_id = c_u7a AND b.is_active = true)
     OR (b.id = c_b7b AND b.owner_user_id = c_u7b AND b.is_active = true);

  SELECT pg_catalog.count(*) INTO v_prod_count
  FROM public.products AS p
  WHERE p.business_id IN (c_b7a, c_b7b);

  SELECT pg_catalog.count(*) INTO v_mv_count
  FROM public.inventory_movements AS m
  WHERE m.business_id IN (c_b7a, c_b7b)
    AND m.movement_type = 'initial_import';

  SELECT p.current_stock INTO v_zero_stock
  FROM public.products AS p
  WHERE p.id = c_zero_prod;

  SELECT pg_catalog.count(*) INTO v_zero_mv
  FROM public.inventory_movements AS m
  WHERE m.product_id = c_zero_prod;

  SELECT pg_catalog.count(*) INTO v_sales_count
  FROM public.sales AS s
  WHERE s.business_id IN (c_b7a, c_b7b);

  SELECT pg_catalog.count(*) INTO v_counter_count
  FROM public.business_invoice_counters AS c
  WHERE c.business_id IN (c_b7a, c_b7b);

  SELECT pg_catalog.count(*) INTO v_mismatch_count
  FROM public.products AS p
  WHERE p.business_id IN (c_b7a, c_b7b)
    AND p.current_stock <> COALESCE(
      (SELECT pg_catalog.sum(m.quantity_delta) FROM public.inventory_movements AS m WHERE m.product_id = p.id),
      0
    );

  IF v_biz_count <> 2 OR v_prod_count <> 7 OR v_mv_count <> 6
     OR v_zero_stock IS DISTINCT FROM 0.000 OR v_zero_mv <> 0
     OR v_sales_count <> 0 OR v_counter_count <> 0 OR v_mismatch_count <> 0 THEN
    RAISE EXCEPTION 'ABORT: Track A seed invariant failed (biz=%, prod=%, mv=%, zero_stock=%, zero_mv=%, sales=%, counters=%, mismatch=%)',
      v_biz_count, v_prod_count, v_mv_count, v_zero_stock, v_zero_mv, v_sales_count, v_counter_count, v_mismatch_count;
  END IF;

  RAISE NOTICE 'PHASE7_TRACK_A_SEED_OK businesses=% products=% initial_imports=% sales=% counters=%',
    v_biz_count, v_prod_count, v_mv_count, v_sales_count, v_counter_count;
END
$seed$;

COMMIT;
`
}
