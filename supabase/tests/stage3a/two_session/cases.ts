// Stage 3A two-session cases: what happens when two requests meet at the same
// moment. This file only builds SQL text. It never connects to anything.

export type Profile = '3a' | 'combined'

export type Mode =
  | 'hold' // the first call finishes but stays uncommitted while the second one waits
  | 'abort' // like 'hold', but the first call is rolled back
  | 'beside' // the second call must finish while the first one is still uncommitted
  | 'gate' // a third session holds the product (or the reorder), so both calls are waiting half-way
  | 'reorder-gate' // hold the reorder and verify the waiting receipt has not locked its product
  | 'timeout' // the product (or the reorder) stays locked, so the first call must give up after 5 seconds

export interface Call {
  readonly as: 'owner' | 'postgres'
  readonly sql: string
  /** SQLSTATE the call must fail with; undefined means that it must succeed. */
  readonly fails?: string
  readonly hint?: string
  /** A line that a successful call must print. */
  readonly prints?: string
}

export interface TwoSessionCase {
  readonly name: string
  readonly mode: Mode
  /** What the third session holds in 'gate' and 'timeout'; the product when absent. */
  readonly gate?: 'reorder'
  /** SQL that creates the shop; setupSql() when absent. */
  readonly setup?: string
  readonly first: Call
  readonly second?: Call
  /** SQL conditions that must all be true at the end. */
  readonly expect: readonly string[]
}

export interface Ids {
  readonly user: string
  readonly business: string
  readonly rice: string
  readonly soap: string
  readonly reorder: string
  readonly key: string
  readonly otherKey: string
}

/** 16 hex digits: 64 random bits, new for every run. */
const RUN_TAG_RE = /^[0-9a-f]{16}$/

/** The start of every id of one run. The last 6 digits are the case and the row. */
export function idPrefix(runTag: string): string {
  if (!RUN_TAG_RE.test(runTag)) throw new Error('runTag must be 16 lower-case hex digits.')
  return `9a1e3a02-${runTag.slice(0, 4)}-4${runTag.slice(4, 7)}-8${runTag.slice(7, 10)}-${runTag.slice(10)}`
}

/** Every case has its own user, shop and products, so cases cannot disturb each other. */
export function idsFor(runTag: string, caseNumber: number): Ids {
  const prefix = idPrefix(runTag)
  if (!Number.isInteger(caseNumber) || caseNumber < 1 || caseNumber > 0xfff) {
    throw new Error('caseNumber must be between 1 and 4095.')
  }
  const id = (n: number) =>
    `${prefix}${caseNumber.toString(16).padStart(3, '0')}${n.toString(16).padStart(3, '0')}`
  return { user: id(1), business: id(2), rice: id(3), soap: id(4), reorder: id(5), key: id(6), otherKey: id(7) }
}

/** A transaction start that acts as the shop owner, or as postgres. */
export function beginAs(as: Call['as'], ids: Ids): string {
  if (as === 'postgres') return 'BEGIN;'
  return [
    'BEGIN;',
    `SET LOCAL request.jwt.claims = '{"sub":"${ids.user}","role":"authenticated"}';`,
    'SET LOCAL ROLE authenticated;',
  ].join('\n')
}

/**
 * Rice: cost 40, stock 10. Soap: cost 18.50, stock 5. One reorder is ready to be received.
 * postgres writes that reorder directly: it needs a known id, which queue_reorder_item cannot take.
 */
export function setupSql(ids: Ids): string {
  return `BEGIN;
INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('${ids.user}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  '${ids.user}@ri-stage3a.example.test', '{"provider":"email","providers":["email"]}'::jsonb,
  '{"role":"retailer","full_name":"Test Stage 3A"}'::jsonb, now(), now());
INSERT INTO public.businesses (id, owner_user_id, store_name, legal_name, owner_name, business_category, city, state)
VALUES ('${ids.business}', '${ids.user}', 'Test Stage 3A', 'Test Stage 3A', 'Test Stage 3A', 'fmcg_kirana', 'Testville', 'Teststate');
INSERT INTO public.products (id, business_id, sku, product_name, category, unit_label, unit_cost, selling_price, current_stock)
VALUES ('${ids.rice}', '${ids.business}', 'TEST-RICE', 'Test Rice', 'Test Grocery', 'kg', 40, 55, 10),
       ('${ids.soap}', '${ids.business}', 'TEST-SOAP', 'Test Soap', 'Test Grocery', 'units', 18.50, 25, 5);
INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, created_by)
VALUES ('${ids.business}', '${ids.rice}', 'manual_adjustment', 10, 0, 10, 40, '${ids.user}'),
       ('${ids.business}', '${ids.soap}', 'manual_adjustment', 5, 0, 5, 18.50, '${ids.user}');
SET LOCAL request.jwt.claims = '{"sub":"${ids.user}","role":"authenticated"}';
INSERT INTO public.reorder_queue_items (id, business_id, product_id, suggested_quantity)
VALUES ('${ids.reorder}', '${ids.business}', '${ids.rice}', 3);
UPDATE public.reorder_queue_items SET status = 'ordered' WHERE id = '${ids.reorder}';
COMMIT;`
}

export const deleteAccountSql = (ids: Ids) => `DELETE FROM auth.users WHERE id = '${ids.user}';`
export const lockRiceSql = (ids: Ids) =>
  `BEGIN;\nSELECT 'locked' FROM public.products WHERE id = '${ids.rice}' FOR UPDATE;`
export const lockReorderSql = (ids: Ids) =>
  `BEGIN;\nSELECT 'locked' FROM public.reorder_queue_items WHERE id = '${ids.reorder}' FOR UPDATE;`
export const probeRiceSql = (ids: Ids) =>
  `BEGIN;\nSELECT 'product-free' FROM public.products WHERE id = '${ids.rice}' FOR UPDATE NOWAIT;\nROLLBACK;`

/** Require the requested schema, not the Stage 3B wrapper for legacy receiving. */
export function installedSql(profile: Profile): string {
  const core = `SELECT to_regprocedure('public.update_product_unit_cost(uuid,uuid,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.adjust_inventory_stock_v2(uuid,uuid,numeric,text,text)') IS NOT NULL
  AND to_regprocedure('public.import_inventory_batch_v2(uuid,uuid,jsonb,text,boolean)') IS NOT NULL
  AND to_regprocedure('public.guard_inventory_movement_insert()') IS NOT NULL
  AND to_regprocedure('public.receive_reorder_item(uuid,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.queue_reorder_item(uuid,uuid,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.amend_reorder_item(uuid,uuid,text,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.transition_reorder_item(uuid,uuid,text,text)') IS NOT NULL
  AND to_regclass('public.inventory_import_batches') IS NOT NULL
  AND to_regclass('public.product_cost_changes') IS NOT NULL
  AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'movement_seq' AND a.attidentity = 'a')`
  const receiptFunctions = `to_regprocedure('public.receive_reorder_item_v2(uuid,uuid,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.record_stock_receipt(uuid,uuid,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric)') IS NOT NULL
  AND to_regprocedure('public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric)') IS NOT NULL`
  if (profile === 'combined') return `${core} AND ${receiptFunctions} AND to_regclass('public.stock_receipts') IS NOT NULL AND to_regclass('public.product_purchase_units') IS NOT NULL AND to_regclass('public.inventory_units') IS NOT NULL;`
  return `${core}
  AND to_regclass('public.stock_receipts') IS NULL
  AND to_regclass('public.product_purchase_units') IS NULL
  AND to_regclass('public.inventory_units') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('stock_receipt_result','save_stock_receipt','record_stock_receipt','receive_reorder_item_v2'))
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE NOT a.attisdropped AND
    ((a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname = 'received_quantity') OR
     (a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'stock_receipt_id')));`
}
export const INSTALLED_SQL = installedSql('combined')

/** Every place where a row of a two-session run can hold one of its ids. */
const ID_COLUMNS = [
  'auth.users.id',
  'public.profiles.id',
  'public.businesses.id',
  'public.products.id',
  'public.reorder_queue_items.id',
  'public.inventory_movements.idempotency_key',
  'public.inventory_import_batches.idempotency_key',
  'public.product_cost_changes.idempotency_key',
  'public.stock_receipts.idempotency_key',
  'public.sales.idempotency_key',
] as const

/** True only when no row anywhere uses an id of this run. */
export function unusedIdsSql(runTag: string, profile: Profile = 'combined'): string {
  const prefix = idPrefix(runTag)
  const used = ID_COLUMNS.filter((column) => profile === 'combined' || column !== 'public.stock_receipts.idempotency_key').map((column) => {
    const [schema, table, name] = column.split('.')
    return `EXISTS (SELECT 1 FROM ${schema}.${table} AS t WHERE t.${name}::text LIKE '${prefix}%')`
  })
  used.push(`EXISTS (SELECT 1 FROM auth.users AS t WHERE t.email LIKE '${prefix}%')`)
  return `SELECT NOT (${used.join('\n  OR ')});`
}

/** Rules that must hold after every case, whatever happened. */
export function alwaysTrue(ids: Ids, profile: Profile = 'combined'): readonly string[] {
  return [
    // Each stock movement continues from the one before it.
    `NOT EXISTS (SELECT 1 FROM (SELECT m.stock_before, lag(m.stock_after) OVER (PARTITION BY m.product_id ORDER BY m.movement_seq) AS previous
      FROM public.inventory_movements AS m WHERE m.business_id = '${ids.business}') AS h WHERE h.previous <> h.stock_before)`,
    // The product shows the stock of its last movement.
    `NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.business_id = '${ids.business}' AND p.current_stock IS DISTINCT FROM
      (SELECT m.stock_after FROM public.inventory_movements AS m WHERE m.product_id = p.id ORDER BY m.movement_seq DESC LIMIT 1))`,
    // Cost revision 1 is the starting cost. Each later one has one history row, and
    // the last row shows the current cost.
    `NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.business_id = '${ids.business}' AND (
      p.cost_revision <> (SELECT 1 + count(*) FROM public.product_cost_changes AS c WHERE c.product_id = p.id)
      OR p.unit_cost <> COALESCE((SELECT c.unit_cost_after FROM public.product_cost_changes AS c
        WHERE c.product_id = p.id ORDER BY c.cost_revision_after DESC LIMIT 1), p.unit_cost)))`,
    // Audit transitions form an exact chain and every imported change belongs to
    // the batch in the same business, even for a cost-only overwrite.
    `NOT EXISTS (SELECT 1 FROM public.product_cost_changes AS c
      WHERE c.business_id = '${ids.business}' AND (
        c.cost_revision_after <> c.cost_revision_before + 1
        OR (c.cost_revision_before > 1 AND NOT EXISTS (
          SELECT 1 FROM public.product_cost_changes AS prev WHERE prev.product_id = c.product_id
            AND prev.cost_revision_after = c.cost_revision_before AND prev.unit_cost_after = c.unit_cost_before))
        OR (c.change_source = 'inventory_import' AND NOT EXISTS (
          SELECT 1 FROM public.inventory_import_batches AS b WHERE b.id = c.source_reference_id AND b.business_id = c.business_id))))`,
    // Each reorder counts exactly its receipts, and each receipt has its own movement (combined only).
    ...(profile === 'combined' ? [`NOT EXISTS (SELECT 1 FROM public.reorder_queue_items AS q WHERE q.business_id = '${ids.business}' AND q.received_quantity <>
      (SELECT COALESCE(sum(s.quantity), 0) FROM public.stock_receipts AS s WHERE s.reorder_id = q.id))`,
    `NOT EXISTS (SELECT 1 FROM public.stock_receipts AS s LEFT JOIN public.inventory_movements AS m ON m.id = s.inventory_movement_id
      WHERE s.business_id = '${ids.business}' AND (m.stock_receipt_id IS DISTINCT FROM s.id OR m.reference_type IS DISTINCT FROM 'stock_receipt' OR m.reference_id IS DISTINCT FROM s.id OR m.quantity_delta <> s.quantity))`] : []),
  ]
}

const riceItem = (cost: number, stock: number) =>
  `'[{"sku":"TEST-RICE","productName":"Test Rice","category":"Test Grocery","unitLabel":"kg","unitCost":"${cost}","sellingPrice":"55","currentStock":"${stock}"}]'::jsonb`

type Sql = (ids: Ids) => string
const adjustV2 = (product: 'rice' | 'soap', delta: number, key: 'key' | 'otherKey' = 'key'): Sql => (i) =>
  `SELECT public.adjust_inventory_stock_v2('${i[key]}', '${i[product]}', ${delta}, 'restock', 'Two sessions');`
const importV2 = (cost: number, stock: number): Sql => (i) =>
  `SELECT public.import_inventory_batch_v2('${i.business}', '${i.key}', ${riceItem(cost, stock)}, 'overwrite', false);`
const costV2 = (product: 'rice' | 'soap', cost: number): Sql => (i) =>
  `SELECT public.update_product_unit_cost('${i[product]}', '${i.key}', ${cost}, 'Two sessions');`
const receive = (quantity: number, key: 'key' | 'otherKey' = 'key'): Sql => (i) =>
  `SELECT public.receive_reorder_item_v2('${i[key]}', '${i.reorder}', ${quantity}, 'Two sessions');`
const receiptOf = (quantity: number, key: 'key' | 'otherKey' = 'key'): Sql => (i) =>
  `SELECT public.record_stock_receipt('${i[key]}', '${i.rice}', ${quantity}, 'Two sessions');`
const queueRice: Sql = (i) =>
  `SELECT public.queue_reorder_item('${i.business}', '${i.rice}', 4, 'Two sessions');`
const amendTo = (quantity: number): Sql => (i) =>
  `SELECT public.amend_reorder_item('${i.business}', '${i.reorder}', 'ordered', ${quantity}, 'Two sessions');`
const cancel: Sql = (i) =>
  `SELECT public.transition_reorder_item('${i.business}', '${i.reorder}', 'ordered', 'cancelled');`

/** Every function that must take its locks in the same order as an account deletion. */
export const LOCKING_FUNCTIONS: Readonly<Record<string, Sql>> = {
  adjust_inventory_stock: (i) => `SELECT public.adjust_inventory_stock('${i.rice}', 3, 'restock', 'Two sessions');`,
  receive_reorder_item: (i) => `SELECT public.receive_reorder_item('${i.reorder}', 3, NULL);`,
  adjust_inventory_stock_v2: adjustV2('rice', 3),
  import_inventory_batch_v2: importV2(41, 13),
  update_product_unit_cost: costV2('rice', 41),
  queue_reorder_item: queueRice,
  amend_reorder_item: amendTo(5),
  transition_reorder_item: cancel,
  receive_reorder_item_v2: receive(3),
  record_stock_receipt: receiptOf(3),
}
const KEEP_STOCK = ['update_product_unit_cost', 'queue_reorder_item', 'amend_reorder_item', 'transition_reorder_item']
/** These change only the reorder and never wait for its product. */
const LOCK_ONLY_REORDER = ['amend_reorder_item', 'transition_reorder_item']

export function buildCases(runTag: string, profile: Profile = 'combined'): ReadonlyArray<{ readonly ids: Ids; readonly test: TwoSessionCase }> {
  const list: Array<{ ids: Ids; test: TwoSessionCase }> = []
  const add = (build: (i: Ids) => TwoSessionCase) => {
    const ids = idsFor(runTag, list.length + 1)
    list.push({ ids, test: build(ids) })
  }
  const owner = (sql: string, fails?: string, hint?: string): Call => ({ as: 'owner', sql, fails, hint })
  const stock = (i: Ids, product: 'rice' | 'soap', value: number) =>
    `(SELECT p.current_stock = ${value} FROM public.products AS p WHERE p.id = '${i[product]}')`
  const movements = (i: Ids, count: number) =>
    `(SELECT count(*) = ${count} FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}')`
  const history = (i: Ids, product: 'rice' | 'soap', rows: string) =>
    `(SELECT COALESCE(string_agg(concat_ws(' ', c.unit_cost_before, c.unit_cost_after, c.change_source), ', ' ORDER BY c.cost_revision_after), '') = '${rows}'
      FROM public.product_cost_changes AS c WHERE c.product_id = '${i[product]}')`
  const reorder = (i: Ids, status: string, received: number) =>
    `(SELECT q.status = '${status}' AND q.received_quantity = ${received} FROM public.reorder_queue_items AS q WHERE q.id = '${i.reorder}')`
  const noUserLeft = (i: Ids) =>
    `NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = '${i.user}')
      AND (SELECT b.owner_user_id IS NULL AND NOT b.is_active FROM public.businesses AS b WHERE b.id = '${i.business}')
      AND (SELECT bool_and(m.created_by IS NULL) FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}')
      AND NOT EXISTS (SELECT 1 FROM public.product_cost_changes AS c WHERE c.business_id = '${i.business}' AND c.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.inventory_import_batches AS b WHERE b.business_id = '${i.business}' AND b.created_by IS NOT NULL)
      ${profile === 'combined' ? `AND NOT EXISTS (SELECT 1 FROM public.stock_receipts AS s WHERE s.business_id = '${i.business}' AND s.created_by IS NOT NULL)` : ''}
      AND (SELECT bool_and(q.queued_by IS NULL) FROM public.reorder_queue_items AS q WHERE q.business_id = '${i.business}')`

  // --- A cost edit and an import at the same time
  add((i) => ({
    name: 'cost edit first, import second', mode: 'hold', first: owner(costV2('rice', 45)(i)), second: owner(importV2(50, 12)(i)),
    expect: [history(i, 'rice', '40.00 45.00 update_product_unit_cost, 45.00 50.00 inventory_import'), stock(i, 'rice', 12)],
  }))
  add((i) => ({
    name: 'import first, cost edit second', mode: 'hold', first: owner(importV2(50, 12)(i)), second: owner(costV2('rice', 45)(i)),
    expect: [history(i, 'rice', '40.00 50.00 inventory_import, 50.00 45.00 update_product_unit_cost'), stock(i, 'rice', 12)],
  }))

  // --- The same request sent twice: the second one must be a replay
  const replay = (sql: string): Call => ({
    ...owner(sql.replace(/^SELECT (.*);$/s, "SELECT 'replayed=' || (($1)->>'replayed');")), prints: 'replayed=true',
  })
  add((i) => ({
    name: 'same stock adjustment twice', mode: 'hold', first: owner(adjustV2('rice', 3)(i)), second: replay(adjustV2('rice', 3)(i)),
    expect: [stock(i, 'rice', 13), movements(i, 3)],
  }))
  add((i) => ({
    name: 'same import twice', mode: 'hold', first: owner(importV2(41, 13)(i)), second: replay(importV2(41, 13)(i)),
    expect: [stock(i, 'rice', 13), movements(i, 3), history(i, 'rice', '40.00 41.00 inventory_import')],
  }))
  add((i) => ({
    name: 'same cost edit twice', mode: 'hold', first: owner(costV2('rice', 41)(i)), second: replay(costV2('rice', 41)(i)),
    expect: [history(i, 'rice', '40.00 41.00 update_product_unit_cost')],
  }))

  // --- One key used for two products: the second request must be refused
  add((i) => ({
    name: 'same key, stock of two products', mode: 'hold', first: owner(adjustV2('rice', 3)(i)),
    second: owner(adjustV2('soap', 3)(i), '22023', 'idempotency_key_conflict'),
    expect: [stock(i, 'rice', 13), stock(i, 'soap', 5), movements(i, 3)],
  }))
  add((i) => ({
    name: 'same key, cost of two products', mode: 'hold', first: owner(costV2('rice', 41)(i)),
    second: owner(costV2('soap', 41)(i), '22023', 'idempotency_key_conflict'),
    expect: [history(i, 'rice', '40.00 41.00 update_product_unit_cost'), history(i, 'soap', '')],
  }))

  // --- Two different stock changes: neither may be lost
  add((i) => ({
    name: 'two different stock adjustments', mode: 'hold', first: owner(adjustV2('rice', 3)(i)), second: owner(adjustV2('rice', 4, 'otherKey')(i)),
    expect: [stock(i, 'rice', 17), movements(i, 4)],
  }))
  add((i) => ({
    name: 'sale first, stock adjustment second', mode: 'hold',
    first: owner(`SELECT public.record_sale('${i.business}', '${i.otherKey}', 'cash', '[{"product_id":"${i.rice}","quantity":"2"}]'::jsonb);`),
    second: owner(adjustV2('rice', 3)(i)),
    expect: [stock(i, 'rice', 11), movements(i, 4)],
  }))

  // --- Queueing, amending and cancelling at the same time as something else
  const conflict = (sql: string): Call => ({
    ...owner(sql.replace(/^SELECT (.*);$/s, "SELECT 'conflict=' || (($1) IS NULL)::text;")), prints: 'conflict=true',
  })
  const deliver = (quantity: number): Sql => profile === 'combined'
    ? receive(quantity)
    : (i) => `SELECT public.receive_reorder_item('${i.reorder}', ${quantity}, NULL);`
  const archive: Sql = (i) => `UPDATE public.products SET is_active = false WHERE id = '${i.rice}';`
  const active = (i: Ids, value: boolean) =>
    `(SELECT p.is_active = ${value} FROM public.products AS p WHERE p.id = '${i.rice}')`
  const queued = (i: Ids, count: number) =>
    `(SELECT count(*) = ${count} FROM public.reorder_queue_items AS q WHERE q.business_id = '${i.business}' AND q.status = 'queued')`
  const saved = (i: Ids, status: string, quantity: number, note: string | null) =>
    `(SELECT q.status = '${status}' AND q.suggested_quantity = ${quantity} AND q.note IS NOT DISTINCT FROM ${note === null ? 'NULL' : `'${note}'`}
      FROM public.reorder_queue_items AS q WHERE q.id = '${i.reorder}')`
  add((i) => ({
    name: 'same product queued twice', mode: 'hold', first: owner(queueRice(i)), second: owner(queueRice(i), '23505'),
    expect: [queued(i, 1), saved(i, 'ordered', 3, null)],
  }))
  add((i) => ({
    name: 'queueing first, archiving the product second', mode: 'hold', first: owner(queueRice(i)), second: owner(archive(i)),
    expect: [queued(i, 1), active(i, false)],
  }))
  add((i) => ({
    name: 'archiving the product first, queueing second', mode: 'hold', first: owner(archive(i)), second: owner(queueRice(i), '23503'),
    expect: [queued(i, 0), active(i, false)],
  }))
  add((i) => ({
    name: 'amending first, receipt second', mode: 'hold', first: owner(amendTo(5)(i)), second: owner(deliver(5)(i)),
    expect: [saved(i, 'received', 5, 'Two sessions'), stock(i, 'rice', 15), movements(i, 3)],
  }))
  add((i) => ({
    name: 'receipt first, amending second', mode: 'hold', first: owner(deliver(3)(i)), second: conflict(amendTo(5)(i)),
    expect: [saved(i, 'received', 3, null), stock(i, 'rice', 13), movements(i, 3)],
  }))
  add((i) => ({
    name: 'complete receipt first, cancelling second', mode: 'hold', first: owner(deliver(3)(i)), second: conflict(cancel(i)),
    expect: [saved(i, 'received', 3, null), stock(i, 'rice', 13), movements(i, 3)],
  }))
  add((i) => ({
    name: 'cancelling twice', mode: 'hold', first: owner(cancel(i)), second: conflict(cancel(i)),
    expect: [saved(i, 'cancelled', 3, null), stock(i, 'rice', 10), movements(i, 2)],
  }))
  add((i) => ({
    name: 'amending first, cancelling second', mode: 'hold', first: owner(amendTo(5)(i)), second: owner(cancel(i)),
    expect: [saved(i, 'cancelled', 5, 'Two sessions'), stock(i, 'rice', 10), movements(i, 2)],
  }))
  add((i) => ({
    name: 'cancelling first, amending second', mode: 'hold', first: owner(cancel(i)), second: conflict(amendTo(5)(i)),
    expect: [saved(i, 'cancelled', 3, null), stock(i, 'rice', 10), movements(i, 2)],
  }))

  // --- Two deliveries of one reorder of 3 at the same time (015 only)
  if (profile === 'combined') {
    add((i) => ({
      name: 'same receipt twice', mode: 'hold', first: owner(receive(3)(i)), second: replay(receive(3)(i)),
      expect: [stock(i, 'rice', 13), movements(i, 3), reorder(i, 'received', 3)],
    }))
    add((i) => ({
      name: 'two receipts that complete the reorder', mode: 'hold', first: owner(receive(2)(i)), second: owner(receive(1, 'otherKey')(i)),
      expect: [stock(i, 'rice', 13), movements(i, 4), reorder(i, 'received', 3)],
    }))
    add((i) => ({
      name: 'two receipts that are too much together', mode: 'hold', first: owner(receive(2)(i)), second: owner(receive(2, 'otherKey')(i), '22023'),
      expect: [stock(i, 'rice', 12), movements(i, 3), reorder(i, 'ordered', 2)],
    }))
    add((i) => ({
      name: 'complete receipt first, another receipt second', mode: 'hold', first: owner(receive(3)(i)), second: owner(receive(1, 'otherKey')(i), '22023'),
      expect: [stock(i, 'rice', 13), movements(i, 3), reorder(i, 'received', 3)],
    }))
    add((i) => ({
      name: 'receipt first, cancelling the reorder second', mode: 'hold', first: owner(receive(2)(i)),
      second: owner(cancel(i)),
      expect: [stock(i, 'rice', 12), movements(i, 3), reorder(i, 'cancelled', 2)],
    }))
    add((i) => ({
      name: 'cancelling the reorder first, receipt second', mode: 'hold',
      first: owner(cancel(i)), second: owner(receive(2)(i), '22023'),
      expect: [stock(i, 'rice', 10), movements(i, 2), reorder(i, 'cancelled', 0)],
    }))
    add((i) => ({
      name: 'receipt with a reorder first, receipt without one second', mode: 'hold', first: owner(receive(2)(i)), second: owner(receiptOf(4, 'otherKey')(i)),
      expect: [stock(i, 'rice', 16), movements(i, 4), reorder(i, 'ordered', 2)],
    }))
    add((i) => ({
      name: 'cost edit first, receipt second', mode: 'hold', first: owner(costV2('rice', 45)(i)),
      second: owner(`SELECT public.receive_reorder_item_v2('${i.otherKey}', '${i.reorder}', 2, NULL, NULL, 60);`),
      expect: [stock(i, 'rice', 12), `(SELECT s.unit_cost_snapshot = 60 AND s.unit_cost_before=45 AND s.unit_cost_after=47.50 AND s.cost_revision_before=2 AND s.cost_revision_snapshot = 3 FROM public.stock_receipts AS s WHERE s.business_id = '${i.business}')`,
        `(SELECT count(*)=1 FROM public.product_cost_changes c WHERE c.business_id='${i.business}' AND c.change_source='stock_receipt' AND c.unit_cost_after=47.50)`],
    }))

  } else {
    const legacyReceive = LOCKING_FUNCTIONS.receive_reorder_item
    const legacyStatus = (i: Ids, status: string) =>
      `(SELECT q.status = '${status}' FROM public.reorder_queue_items AS q WHERE q.id = '${i.reorder}')`
    add((i) => ({
      name: 'legacy receipt waits on reorder without owning product', mode: 'reorder-gate',
      first: owner(legacyReceive(i)), expect: [stock(i, 'rice', 13), movements(i, 3), legacyStatus(i, 'received')],
    }))
    add((i) => ({
      name: 'legacy receipt owns reorder before waiting on product', mode: 'gate', first: owner(legacyReceive(i)),
      second: { as: 'postgres', sql: `SELECT id FROM public.reorder_queue_items WHERE id = '${i.reorder}' FOR UPDATE;` },
      expect: [stock(i, 'rice', 13), movements(i, 3), legacyStatus(i, 'received')],
    }))
    add((i) => ({
      name: 'legacy receipt twice', mode: 'hold', first: owner(legacyReceive(i)), second: owner(legacyReceive(i), '22023'),
      expect: [stock(i, 'rice', 13), movements(i, 3), legacyStatus(i, 'received')],
    }))
    add((i) => ({
      name: 'cancelling reorder first, legacy receipt second', mode: 'hold', first: owner(cancel(i)), second: owner(legacyReceive(i), '22023'),
      expect: [stock(i, 'rice', 10), movements(i, 2), legacyStatus(i, 'cancelled')],
    }))
    add((i) => ({
      name: 'legacy receipt first, sale second', mode: 'hold', first: owner(legacyReceive(i)),
      second: owner(`SELECT public.record_sale('${i.business}', '${i.otherKey}', 'cash', '[{"product_id":"${i.rice}","quantity":"2"}]'::jsonb);`),
      expect: [stock(i, 'rice', 11), movements(i, 4), legacyStatus(i, 'received')],
    }))
    add((i) => ({
      name: 'legacy receipt first, import second', mode: 'hold', first: owner(legacyReceive(i)), second: owner(importV2(50, 12)(i)),
      expect: [stock(i, 'rice', 12), movements(i, 4), legacyStatus(i, 'received'), history(i, 'rice', '40.00 50.00 inventory_import')],
    }))
    add((i) => ({
      name: 'same import key with conflicting payload', mode: 'hold', first: owner(importV2(41, 13)(i)),
      second: owner(importV2(42, 14)(i), '22023', 'idempotency_key_conflict'),
      expect: [stock(i, 'rice', 13), movements(i, 3), history(i, 'rice', '40.00 41.00 inventory_import')],
    }))
  }
  const lockingFunctions = Object.entries(LOCKING_FUNCTIONS).filter(([name]) =>
    profile === 'combined' || (name !== 'receive_reorder_item_v2' && name !== 'record_stock_receipt'))

  // --- Account deletion against every function, in both orders
  for (const [name, sql] of lockingFunctions) {
    const changesStock = !KEEP_STOCK.includes(name)
    const gate = LOCK_ONLY_REORDER.includes(name) ? 'reorder' as const : undefined
    add((i) => ({
      name: `account deletion first, ${name} second`, mode: 'hold',
      first: { as: 'postgres', sql: deleteAccountSql(i) }, second: owner(sql(i), '42501'),
      expect: [noUserLeft(i), stock(i, 'rice', 10), movements(i, 2), history(i, 'rice', '')],
    }))
    add((i) => ({
      name: `${name} first, account deletion second`, mode: 'gate', gate,
      first: owner(sql(i)), second: { as: 'postgres', sql: deleteAccountSql(i) },
      expect: [noUserLeft(i), stock(i, 'rice', changesStock ? 13 : 10), movements(i, changesStock ? 3 : 2)],
    }))
  }

  // --- A lock that is not released: give up after 5 seconds and change nothing
  for (const [name, sql] of lockingFunctions) {
    add((i) => ({
      name: `${name} gives up after 5 seconds`, mode: 'timeout', first: owner(sql(i), '55P03'),
      gate: LOCK_ONLY_REORDER.includes(name) ? 'reorder' : undefined,
      expect: [stock(i, 'rice', 10), movements(i, 2), history(i, 'rice', ''), saved(i, 'ordered', 3, null), queued(i, 0)],
    }))
  }
  return list
}
