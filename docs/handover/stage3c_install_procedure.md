# Stage 3C: installing migration 016 in the test project

**Status: completed on 22 December 2026. Migration 016 is permanently installed in the test project, and all checks after installation passed.** Results, backup and archived shops are in the [Stage 3C completion record](stage3c_completion_2026-12-22.md).

**Do not run step 5 again.** The text below is kept as the procedure that was followed. The state and fingerprint it expects before installation no longer apply: after this installation the project was `installed3c` with the fingerprint `2c14d90a69067b0d0fdfe5ca291dbbec`. Migrations 017 and 018 have been installed since then. Any further run of a connecting command needs separate approval. This procedure does not authorize any production installation.

**Target:** `ri-stage9-test`, project `wpqhaudrhvbulfejmvkk`, system identifier `7719508020808222182`.
**Never:** the production project `fsodvvnifhnnsdkblvhf`.

Use the Terminal session with the same connection settings as the Stage 3B installation, with `PGHOST=db.wpqhaudrhvbulfejmvkk.supabase.co` and `PGUSER=postgres`. All four commands refuse every other address, including the pooler. Nobody else should use or change the test project during steps 3 to 6.

## Steps

Run one command at a time. Continue only after its success line. After any other result, stop. Do not retry.

| Step | Command, from `supabase/tests/stage3a` | Connects | Success line |
| --- | --- | --- | --- |
| 1 | `./run_tests.sh check-3c`, then `./run_tests.sh guard-check` | No | `Local check passed`, `Connection settings accepted` |
| 2 | `./run_tests.sh status-3c` | Read-only | `Migration state: installed. Definitions: cacc690d06d1749a18939ae35cdab3f2` |
| 3 | `./run_tests.sh rehearse-3c` | Yes, always rolled back | `REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED` |
| 4 | `./run_tests.sh backup-3c` | Read-only | `BACKUP VERIFIED: <folder>` |
| 5 | `./run_tests.sh install-3c --i-accept-permanent-install "<folder>"` | **Yes, permanent** | `Installed 016 permanently` |
| 6 | The checks after installation, below | Yes | See below |

In the state names, `installed` means 013 to 015 without 016, and `installed3c` means that 016 is installed too.

## What every connecting command checks first

1. All scripts and migrations match their pinned SHA-256 values. They run from a read-only copy.
2. Any `PG*` setting that names the production project is refused. So are other hosts, users, ports and databases, and any connection without `verify-full`.
3. The first database session is read-only and compares the server's system identifier before it looks at any table or definition. State and definitions are read only after that.
4. Steps 3, 4 and 5 need the state `installed`, and the same definitions fingerprint as in the last full `regress-3c`.

**What the fingerprint covers:** the definitions in the schema `public` (tables, columns, defaults, constraints, indexes, triggers, policies, rules, functions and privileges) and the list of schemas with their owners and privileges. **What it does not cover:** definitions inside other schemas such as `auth` and `storage`, roles, extensions, project settings, and the rows in any table.

`status-3c` shows the state and the fingerprint but does not judge them. Compare them with the table above.

## What step 5 also checks, before it connects

- **Rehearsal:** `rehearse-3c` writes `~/retailer-intelligence-backups/rehearsal-016.txt` only when it passed. A new attempt removes the old record first. Step 5 refuses unless that record names the same project, server, fingerprint, migration and script files, and unless the backup started after that rehearsal. The record is a local file against mistakes. It does not protect against someone who edits it on purpose.
- **Backup folder:** it must be directly inside `~/retailer-intelligence-backups/`, outside every Git repository, not a link, owned by you, and closed to other users (mode 700, no access list). The files in it must be private too.
- **Backup file:** at most 60 minutes old, the same SHA-256 as in `VERIFIED.txt`, and fully readable.

## Inside the transaction (steps 3 and 5 use the same list)

1. Limits: 5 seconds for each lock, 120 seconds for each statement, 60 seconds idle.
2. Identity again, before any lock. Then the locks.
3. Identity and state again, under the locks: 013 to 015 complete, 016 absent.
4. Migration 016, whose exact text is pinned.
5. Comparison (T03): functions, triggers, tables, columns, constraints, indexes, policies and privileges must match 013 to 016.
6. The reference copy is removed. The state must now be `installed3c`.

- **Rehearsal:** the list runs between the Stage 9 preamble and its `ROLLBACK`. A tripwire makes any `COMMIT` fail. Afterwards, separate read-only sessions check that no test rows remain, and that the state and the definitions fingerprint are unchanged.
- **Installation:** `psql --single-transaction` commits only if every item succeeded.

## Backup (step 4)

Take it after a passed rehearsal and directly before step 5. Step 5 refuses a backup that started more than 60 minutes ago, so do not run long tests in between.

`backup-3c` creates a new folder under `~/retailer-intelligence-backups/`. It reports success only if:

- `pg_dump` ended normally with no warnings or errors;
- the state and the definitions fingerprint were the same before and after the dump;
- `pg_restore` could read the whole archive;
- the archive contains the main tables with their data, the login records and the 013 to 015 functions, and nothing from 016.

It then writes the SHA-256, project, server and time to `VERIFIED.txt`. Step 5 recalculates the SHA-256, compares `VERIFIED.txt` and reads the whole archive again before it connects.

**The backup is one moment in time.** It holds the rows as they were when `pg_dump` started. The fingerprint does not look at rows, so no check notices rows that were added, changed or deleted after that moment, and the backup does not contain those changes. Restoring it would lose them. This is why:

- nobody may use the test project from step 3 until step 6 has finished, including the app and other test runs;
- step 5 follows step 4 directly; the 60 minutes are an upper limit, not a target;
- if anyone may have changed data after the backup started, run `backup-3c` again before step 5.

The file contains login records, including password hashes. Do not upload or share it. These checks show that the file is complete and readable. They do not show that a restore works.

## After installation (step 6)

1. `./run_tests.sh status-3c` must show `installed3c`. Record the new definitions value.
2. `./run_tests.sh run-3c`: the eight Stage 3C tests on the installed 016, rolled back.
3. `./run_tests.sh regress-3c`: the older tests on the installed 016, rolled back.
4. `node two_session/run.ts run-3c --i-accept-permanent-test-rows`: the 19 concurrency cases, last. They leave 19 archived shops.

Keep this order. `K07_production_account_deletion` counts only the records of its own test shop. It also creates records in a second shop, to show that other shops, such as the archived ones from item 4, do not affect it. The corrected test passed on the installed 016 on 22 December 2026, before item 4 was run.

## If something goes wrong

| Message | Meaning | What to do |
| --- | --- | --- |
| `STOP: …` | Refused before any change | Read the reason |
| `REHEARSAL FAILED … rolled back` | Nothing changed | Find the cause in the log |
| `016 was NOT installed … PostgreSQL reported an error and rolled back` | PostgreSQL itself reported the failure, and the state is unchanged | Find the cause in the log |
| `NOT CONFIRMED — DO NOT RETRY`, `INCOMPLETE` | The result is uncertain, whatever the state shows at that moment | Do not retry. Wait, run only `status-3c`, and have its result reviewed |

**Lost connection:** the server may still finish or undo the installation after the connection is gone. One look that does not show 016 proves nothing, so the result is `NOT CONFIRMED`.

**Ctrl-C or a closed Terminal during step 5:** the runner still reads the state once and reports `Installed`, `NOT installed` or `NOT CONFIRMED`. It never starts the installation again. The same line is in `summary.txt` in the log folder. If there is no result line at all, for example after a power cut, treat it as `NOT CONFIRMED`.

There is no uninstall command. Undoing a completed installation would mean restoring the backup, which has never been tested.
