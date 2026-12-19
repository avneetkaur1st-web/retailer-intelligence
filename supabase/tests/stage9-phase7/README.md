# Stage 9 — Phase 7: Security, Idempotency & Concurrency Test Harness

**Target project ONLY:** `ri-stage9-test` (`wpqhaudrhvbulfejmvkk`).  
**Forbidden project:** live (`fsodvvnifhnnsdkblvhf`).  
**Status:** Checkpoint 2 (local safety architecture, dry-run harness, and local unit tests only).

---

## 1. Separation from Phase 3

The existing rolled-back Phase 3 suite in [../stage9/run_tests.sh](../stage9/run_tests.sh) remains completely unmodified and keeps all SHA-256-pinned SQL guards, commit tripwires (`rt_trip_fk`), synthetic `9a1e5000-` fixtures, and `residue_check.sql` guarantees intact.

Phase 7 lives in this separate directory (`supabase/tests/stage9-phase7/`) because multi-session locking, PostgreSQL `5s` `lock_timeout` (`55P03`), cross-transaction `COMMIT` replay visibility, and real Supabase Auth/PostgREST HTTP calls require separate database connections and committed test transactions.

---

## 2. Safety Architecture (Fail Closed)

Every guard in `safetyGuards.ts` must pass **before** any future Phase 7 live execution can open a connection:

1. **Project allowlist + live blocklist:**
   - Allows only PostgreSQL host `db.wpqhaudrhvbulfejmvkk.supabase.co` (`PGUSER=postgres`) or verified `aws-N-<region>.pooler.supabase.com` (`PGUSER=postgres.wpqhaudrhvbulfejmvkk`), and HTTPS API URL `https://wpqhaudrhvbulfejmvkk.supabase.co`.
   - Rejects any occurrence of the live project ref `fsodvvnifhnnsdkblvhf` (case-insensitive) across hosts, usernames, URLs, certificate paths, and credential paths.
2. **PostgreSQL `system_identifier` verification:**
   - Requires `pg_control_system().system_identifier === '7719508020808222182'` on every database connection prior to issuing write transactions.
3. **TLS & credential hygiene:**
   - Enforces `PGSSLMODE=verify-full` with an existing non-symlink `PGSSLROOTCERT`.
   - Enforces `PGPASSFILE` as a regular non-symlink file with mode `0600`, no wildcards, and exactly one matching `host:5432:postgres:user` entry.
   - Blocks reading or referencing `.env.local`.
   - Redacts passwords, JWTs, API keys, and connection secrets from all logs and run manifests.
4. **Protected namespaces & manual data:**
   - Rejects any ID matching Phase 3 `9a1e5000-` (preserving `residue_check.sql`).
   - Rejects any store named `delights` (case-insensitive) and any configured manual business IDs.
5. **Bounded execution timeouts:**
   - Requires explicit `connectTimeoutSeconds`, `statementTimeoutMs`, `lockTimeoutMs`, and `idleInTransactionSessionTimeoutMs`.

---

## 3. Persistent Test Data, Schema Ownership & Cleanup Strategy

Schema inspection of `002_stage7b_business_inventory.sql`, `003_stage8b_receive_reorder_rpc.sql`, and `004_stage9_sales_pos.sql` establishes exact ID ownership rules:

| Table | ID Supply Rule | Append-Only / Mutability | Phase 7 Tracing & Cleanup |
|---|---|---|---|
| `auth.users` / `public.profiles` | Explicit UUID via `postgres` (or Auth Admin UUID); requires `raw_user_meta_data.role` in `('retailer', 'investor')` | Mutable PII (`profiles` cascade via `ON DELETE CASCADE`) | Dedicated Phase 7 test accounts in `9a1e7...` / isolated test emails; **never** reuse manual browser user |
| `public.businesses` | `postgres` / `service_role` may supply explicit `id`; `authenticated` omits `id` (`gen_random_uuid()`). Max 1 active business per `owner_user_id` (`idx_businesses_active_owner_unique`) | Only `postgres` (`CURRENT_USER = 'postgres'`) may set `is_active = false, archived_at = now()` | Deterministic `9a1e7...` UUID per run; archived via `postgres` after verification |
| `public.products` | `postgres` / `service_role` may supply explicit `id`; `authenticated` omits `id` (`gen_random_uuid()`), and `current_stock` starts at `0` unless initialized by `postgres` or stock RPCs | `is_active` mutable; stock updated only by RPC/`postgres` | Deterministic `9a1e7...` UUIDs per test business; stays linked under archived business |
| `public.sales`, `public.sale_items`, `public.inventory_movements` | `id` (`v_sale_id`) and `invoice_seq`/`invoice_number` **always** generated server-side by `record_sale()` | **Strictly append-only triggers** (`trg_prevent_sales_mutation`, `trg_prevent_sale_items_mutation`, `prevent_movement_mutation`) forbid `UPDATE` and `DELETE` even as `postgres` | Caller supplies deterministic `p_idempotency_key` (`9a1e7...`) + structured `p_note` (`phase7|run=...|worker=...|case=...`); records remain permanently in `wpqhaudrhvbulfejmvkk` under archived Phase 7 businesses. **Append-only triggers are never disabled.** |

> **Important:** Archiving a business sets `is_active = false` and `archived_at = now()`, hiding it from active RLS and storefront UI, **but does not delete** committed `sales`, `sale_items`, `inventory_movements`, or `business_invoice_counters` rows.

---

## 4. Test Tracks (Planned Execution Phases)

- **Track A (`track_a_postgres`):** Multi-session PostgreSQL concurrency (same-business counter/stock race, cross-business non-blocking, real `5s` `55P03` lock timeout, post-`COMMIT` idempotency replay & `22023` conflict, dense invoice sequences, `ORDER BY p.id` deadlock immunity vs. inventory RPCs, cross-transaction timestamps & rollback isolation).
- **Track B (`track_b_postgrest`):** Real PostgREST & Supabase Auth JWT integration (retailer A/B + investor + anon sessions, real `recordSale` & `saleErrors.ts` HTTP/SQLSTATE/HINT contract checks, direct `/rest/v1/*` write rejection, cross-tenant RLS isolation, post-commit `useCheckout` retry & `checkStatus` reconciliation, Paid vs. Credit Khata persistence).

---

## 5. Worker Lifecycle & Ambiguous Commit Recovery

`workerAndRecovery.ts` prevents silent duplicate sales or stuck runs:
- Every run requires a globally unique `runId` and refuses to start if `Phase7RunRegistry` detects an existing `runId`, a `running` run, or any unresolved/ambiguous worker from an earlier interrupted run.
- Each worker receives a unique `workerId` and executes connection teardown inside a guaranteed `finally` block.
- If a checkout outcome is ambiguous (network drop, worker crash, or timeout while DB commit state is unknown), the worker records an `AmbiguousCommitRecord` with the **original `idempotencyKey` and `payloadHash`**, sets run status to `needs_manual_review`, and **forbids** generating a replacement key or retrying automatically without database proof.
