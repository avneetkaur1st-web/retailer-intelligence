# Stage 9 functional database tests (DRAFT, not yet run)

Target: the **test project only** (`ri-stage9-test`, ref `wpqhaudrhvbulfejmvkk`, PostgreSQL 17).
These files must never be pointed at the live project.

## Layout

| Path | Purpose | Protection |
|---|---|---|
| `run_tests.sh` | Runner: `check`, `phase0`, `run [PATTERN]` | Reviewed by hand |
| `check_sql_safety.py` | Standard-library static checker | SHA-256 pinned |
| `test_check_sql_safety.py` | Checker self-tests (121) | SHA-256 pinned |
| `lib/preamble.sql` | Identity check, opens the transaction, arms guards | SHA-256 pinned |
| `lib/epilogue.sql` | Re-checks guards, then `ROLLBACK` | SHA-256 pinned |
| `lib/residue_check.sql` | Read-only proof that no `9a1e5000-…` rows remain | SHA-256 pinned |
| `phase0/phase0_readonly_checks.sql` | Read-only catalog checks P01–P34 | SHA-256 pinned |
| `lib/fixtures.sql` | Synthetic users, businesses, products (rolled back) | Static checker |
| `tests/*.sql` | T00 mechanism probe and tests A–F | Static checker |
| `expected_server_identity.txt` | Pinned system identifier of the test server (`UNSET` until Phase 0) | Read by runner |

Every SQL file the runner executes is either statically checked or SHA-256 pinned.

## Commands

| Command | Connects? | What it does |
|---|---|---|
| `./run_tests.sh check` | No | Verifies pins, runs checker self-tests, checks fixtures and every test file |
| `./run_tests.sh phase0` | Yes, read-only | Connection guard, then Phase 0 (P01–P34) |
| `./run_tests.sh run [PATTERN]` | Yes | Full guarded run (needs a pinned identity) |

`PATTERN` may contain only letters, digits, `_`, `*` and `?`. Matches must be regular
(non-symlink) files directly inside `tests/` named like `A01_name.sql`. T00 always runs first.

## Connection rules (checked before any connection)

* Only these variables may be set: `PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE PGSSLMODE PGSSLROOTCERT PGCONNECT_TIMEOUT PGAPPNAME PGCLIENTENCODING`.
  Any other `PG*` variable (`PGHOSTADDR`, `PGOPTIONS`, `PGSERVICE`, `PGSERVICEFILE`, `PGSYSCONFDIR`, `PGPASSWORD`, …) stops the runner.
* Host and user must be exactly one of these:
  * Direct: `PGHOST=db.wpqhaudrhvbulfejmvkk.supabase.co` with `PGUSER=postgres` (preferred).
  * Session pooler: `PGHOST=aws-N-<region>.pooler.supabase.com` with `PGUSER=postgres.wpqhaudrhvbulfejmvkk`.
* `PGPORT=5432`, `PGDATABASE=postgres`, all lower-case. IP addresses and socket paths are refused.
* `PGSSLMODE=verify-full` and `PGSSLROOTCERT=<Supabase CA certificate>`, so TLS proves the hostname.
* The live ref anywhere in the settings, in any letter case, stops the runner.
* `PGPASSFILE`:
  * mode 600 and not a symlink;
  * exactly one line, for exactly `host:5432:postgres:user`;
  * no wildcards and no other servers.

  The runner never prints its contents.
* `PGCLIENTENCODING=UTF8` is forced.

## Server identity (trust on first use)

1. Run `./run_tests.sh phase0`. Check P34 reports the server's `system_identifier` as INFO.
2. After confirming you are on the test project, write that number on the first line of
   `expected_server_identity.txt`.
3. From then on, `run` refuses while the file says `UNSET`. The preamble and every residue
   check compare the connected server's `system_identifier` with the pinned value and stop
   with `RTGRD` on any difference.

If `pg_control_system()` is not readable by `postgres`, P34 and the identity checks fail.
The runner cannot be used until that is resolved. It never skips the check.

## How one test runs

1. Trusted files, fixtures and the selected tests are copied into a read-only snapshot
   inside the private log directory.
2. Pins are re-verified on the snapshot and the checker runs on exactly those copies.
   Only snapshot files are executed.
3. One psql session (`-X`, `ON_ERROR_STOP=1`) runs
   `preamble.sql -> fixtures.sql -> <test> -> epilogue.sql`.
   All of it is one transaction that always ends in `ROLLBACK`.
   On any error psql exits and the server rolls the open transaction back.
4. `residue_check.sql` runs in a **separate read-only session** after every test,
   whatever the result. If it cannot confirm "clean", the run stops (GUARD).
5. On every exit path (normal end, FAIL, ERROR, GUARD, T00 failure, Ctrl-C), a final
   residue check runs in a separate session. If it cannot confirm "clean", exit code is 4.

Result per file:

* **PASS** requires all of the following:
  * psql exit code 0;
  * the `PASS FILE <name>` notice;
  * `RT_IDENTITY_OK`, `RT_PREAMBLE_OK` and `RT_EPILOGUE_OK`;
  * a clean residue check.

  An earlier error makes psql stop, so a skipped assertion cannot produce PASS.
* **FAIL**: an assertion raised SQLSTATE `P0004`.
* **GUARD**: SQLSTATE `RTGRD`, the tripwire `rt_trip_fk`, or residue not confirmed. The run stops.
* **ERROR**: anything else.

## Safety layers

1. **Static checker**. It is quote-aware, comment-aware and case-insensitive. Rules R1–R4 and D1–D7 are documented in `check_sql_safety.py`.
   * **Top level:** only `DO $tag$…$tag$`, `SET LOCAL ROLE authenticated|anon|service_role`, `RESET ROLE` and `SET LOCAL request.jwt.claims = '<literal>'` are allowed.
   * **Inside `DO` bodies**, a statement allowlist applies. Statements may only start with:
     * `PERFORM`, `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `WITH`;
     * `RAISE`, `RETURN`, `NULL`, `GET`, `ASSERT`, `EXIT`, `CONTINUE`;
     * an assignment;
     * control flow.
   * **Also rejected:**
     * transaction control, DDL, session `SET`/`RESET`, `EXECUTE`;
     * nested `DO` blocks and any dollar-quoted text inside a body;
     * `pg_settings` and `pg_file_settings`;
     * `set_config` except literal `rtest.*` names;
     * dblink, signalling, file access, advisory-lock and SQL-string functions (`query_to_xml*`, `cursor_to_xml*`, `ts_stat`, `ts_rewrite`), and `nextval`/`setval`;
     * `U&` Unicode escapes and `UESCAPE`;
     * backslashes, so no psql meta-commands;
     * any mention of the guard objects.
   * Rules apply to `"quoted identifiers"` as well as plain words.
2. **Fixture gate**: `fixtures.sql` refuses to write unless all of these hold:
   * the session default is read-only;
   * the transaction is read-write and was opened by an earlier statement;
   * its transaction id matches the one the preamble recorded.

   A missing or broken preamble therefore cannot let fixtures commit through autocommit.
3. **Server identity**: the pinned `system_identifier` is checked before the transaction opens.
4. **Commit tripwire**: a temporary deferred foreign key with one violating row. Any `COMMIT` or `PREPARE TRANSACTION` fails with 23503 and aborts everything.
5. **Read-only session default**: if the transaction ever ended early, later writes fail.
6. **Transaction id check** in the epilogue.
7. **Residue check** covers these tables:
   * `auth.users`, `profiles` (id or email);
   * `businesses` (id or owner);
   * `products` (id or business);
   * `inventory_movements` (id, business, product or creator);
   * `sales` (id, business, creator or key);
   * `sale_items`, `business_invoice_counters`, `reorder_queue_items`.

   It requires `postgres` with BYPASSRLS, so row security cannot hide rows.

## If T00 fails

The run stops (exit 3) after the final residue check. Do **not** create users through the
Auth Admin API or any other persistent route. Review the T00 log and decide explicitly.

## Remaining limitations

* `run_tests.sh` itself is not pinned. It holds the pins, so review changes to it by hand.
* The identity pin is trust-on-first-use. The first Phase 0 relies on the host rules and `verify-full` TLS.
* Phase 0 opens a read-only connection. It is the only step that runs before an identity is pinned.
* The PL/pgSQL statement allowlist is a lexical model, not a full parser.
  * An unusual but valid construct can be rejected, for example an `IF` condition containing a bare `CASE … THEN` without parentheses. This fails closed.
  * The global token rules apply everywhere, including expressions.
* Session-pooler disconnect behaviour cannot be verified locally, so prefer the direct host.
* Concurrency tests and replay after a real `COMMIT` need persistent data and separate approval (Phase 3).
