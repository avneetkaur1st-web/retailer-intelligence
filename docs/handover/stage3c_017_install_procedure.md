# Stage 3C: installing migration 017 (production wastage) in the test project

**Status: completed. Migration 017 was permanently installed in the test project on 22 December 2026, and all checks after installation passed.** Results, backup and archived shops are in the [completion record of 017](stage3c_017_completion_2026-12-23.md).

**Do not run steps 4 to 6 again.** The text below is kept as the procedure that was followed. The state and fingerprint it expects before installation no longer apply: after this installation the project was `installed017` with the fingerprint `a148b39e886a3866dd83b0479eafd089`. Migration 018 has been installed since then. Any further run of a connecting command needs separate approval. This procedure does not authorize any production installation.

**Target:** `ri-stage9-test`, project `wpqhaudrhvbulfejmvkk`, system identifier `7719508020808222182`.
**Never:** the production project `fsodvvnifhnnsdkblvhf`.

Use the Terminal session with the same connection settings as for 016: `PGHOST=db.wpqhaudrhvbulfejmvkk.supabase.co` and `PGUSER=postgres`. Nobody else may use or change the test project from step 4 until step 7 has finished, including the app and other test runs.

## Steps

Run one command at a time, from `supabase/tests/stage3a`. Continue only after its success line. After any other result, stop and do not retry.

| Step | Command | Connects | Success line |
| --- | --- | --- | --- |
| 1 | `./run_tests.sh check-017`, `./run_tests.sh check-regress-017`, then `./run_tests.sh guard-check` | No | `Local check passed` twice, `Connection settings accepted` |
| 2 | `./run_tests.sh status-017` | Read-only | `Migration state: installed3c. Definitions: 2c14d90a69067b0d0fdfe5ca291dbbec` |
| 3 | `./run_tests.sh run-017`, then `./run_tests.sh regress-017` | Yes, always rolled back | `7 passed, 0 skipped, of 7`, then `67 passed, 1 skipped, of 68` |
| 4 | `./run_tests.sh rehearse-017` | Yes, always rolled back | `REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED` |
| 5 | `./run_tests.sh backup-017` | Read-only | `BACKUP VERIFIED: <folder>` |
| 6 | `./run_tests.sh install-017 --i-accept-permanent-install "<folder>"` | **Yes, permanent** | `Installed 017 permanently` |
| 7 | The checks after installation, below | Yes | See below |

State names: `installed3c` means 013 to 016 without 017. `installed017` means that 017 is installed too. Only the `-017` commands look for 017. `status-3c` shows `installed3c` in both cases, so do not use it here.

If any file changes after step 3, for example to correct an error, start again at step 1.

## What protects each step

The `-017` commands run the same code as the commands that installed 016. The protections are:

- **Files:** every script and migration must match its pinned SHA-256. Everything runs from a read-only copy.
- **Identity:** settings that name the production project are refused, and so are other hosts, users and ports. Steps 2, 4, 5 and 6 also refuse the pooler. The first session is read-only and compares the server's system identifier before it looks at any table. The installation compares it again inside its transaction, before and after taking the locks.
- **State and definitions:** steps 4 to 6 need the state `installed3c` and the definitions that 016 left behind (`2c14d90a69067b0d0fdfe5ca291dbbec`). Step 3 needs the same as long as 017 is not installed.
- **Rehearsal:** runs the same list as the installation, between the Stage 9 preamble and its `ROLLBACK`. A tripwire makes any `COMMIT` fail. Separate read-only sessions then check that no test rows remain and that state and definitions are unchanged. Only a passed rehearsal is recorded, in `~/retailer-intelligence-backups/rehearsal-017.txt`.
- **Backup:** a new private folder outside every Git repository. It is reported as verified only if `pg_dump` gave no warning, the definitions stayed the same, and the archive is fully readable, contains the main tables, the login records and the objects of 016, and nothing of 017.
- **Installation:** refuses unless the rehearsal was for exactly these files and definitions, the backup started after it, and the backup is at most 60 minutes old with an unchanged SHA-256.
- **Only one attempt:** right before the installation starts, the runner writes `~/retailer-intelligence-backups/attempt-017.txt`. While that file exists, `rehearse-017`, `backup-017` and `install-017` refuse. The runner removes it only if PostgreSQL itself reported an error and the state is unchanged. After success, an uncertain result, a crash or a power cut it stays.

## Inside the transaction (steps 4 and 6 use the same list)

1. Limits: 5 seconds for each lock, 120 seconds for each statement, 60 seconds idle.
2. Identity, then the locks.
3. Identity and state again, under the locks: 013 to 016 complete, 017 absent.
4. Migration 017, whose exact text is pinned.
5. Comparison (T04): functions, triggers, tables, columns, constraints, indexes, policies and privileges must match 013 to 017.
6. The reference copy is removed. The state must now be `installed017`.

`psql --single-transaction` commits only if every item succeeded.

## After installation (step 7)

1. `./run_tests.sh status-017` must show `installed017`. Record the new definitions value.
2. `./run_tests.sh run-017`: the 7 tests of 017 on the installed schema, rolled back.
3. `./run_tests.sh regress-017`: all older tests on the installed schema, rolled back.
4. `node two_session/run.ts run-017 --i-accept-permanent-test-rows`: the 22 concurrency cases, last. **They commit test data and leave 22 archived shops**, so they need their own approval.

The definitions value after items 2 and 3 must still be the one recorded in item 1. Both commands check that by themselves after every test.

## If something goes wrong

| Message | Meaning | What to do |
| --- | --- | --- |
| `STOP: …` | Refused before any change | Read the reason |
| `STOP: an installation of 017 was already started` | An earlier attempt succeeded or has no confirmed result | Do not retry. Run only `status-017` and have its result reviewed |
| `REHEARSAL FAILED … rolled back` | Nothing changed | Find the cause in the log |
| `REHEARSAL NOT CONFIRMED`, `INCOMPLETE`, `STOPPED BY A GUARD` | No usable result | Do not retry and do not install. Have it reviewed |
| `BACKUP NOT COMPLETE` | The backup cannot be used | Do not install. Find the cause |
| `017 was NOT installed … PostgreSQL reported an error and rolled back` | PostgreSQL itself reported the failure, and the state is unchanged | Find the cause in the log |
| `NOT CONFIRMED — DO NOT RETRY` | The result is uncertain, whatever the state shows at that moment | Do not retry. Wait, run only `status-017`, and have its result reviewed |

If the connection is lost, the server may still finish or undo the installation. One look that does not show 017 proves nothing. If there is no result line at all, treat it as `NOT CONFIRMED`.

**`attempt-017.txt` may be removed by hand only after a review has established that 017 is absent and that no installation is still running on the server.** Never remove it just to try again.

**There is no uninstall command.** Undoing a completed installation would mean restoring the backup. A restore has never been tested, and it would lose every change made after the backup started. The backup contains login records, including password hashes. Do not upload or share it.
