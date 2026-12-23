#!/bin/bash
# =============================================================================
# Stage 3A and 3B database tests for migrations 013 to 015 (ri-stage9-test ONLY).
#
#   ./run_tests.sh check-3a       LOCAL ONLY: 013–014-only pins, tests and attestation
#   ./run_tests.sh run-3a [PATTERN] CONNECTS to TEST project; 013–014 ONLY, rolled back
#   ./run_tests.sh status-3a      CONNECTS to TEST project; READ-ONLY identity and state
#   ./run_tests.sh install-3a --i-accept-permanent-install
#                                 CONNECTS to TEST project and COMMITS 013 and 014
#   ./run_tests.sh rehearse-3b    CONNECTS to TEST project; install-3b's steps, ALWAYS rolled back
#   ./run_tests.sh install-3b --i-accept-permanent-install
#                                 CONNECTS to TEST project and COMMITS 015
#   ./run_tests.sh check          LOCAL ONLY: combined 013–015 pins and static checks
#   ./run_tests.sh selftest       LOCAL ONLY: runner self-tests; never connects
#   ./run_tests.sh guard-check    LOCAL ONLY: connection settings; never connects
#   ./run_tests.sh run [PATTERN]  CONNECTS to the TEST project; everything is rolled back
#   ./run_tests.sh check-3c       LOCAL ONLY: pins and static checks of 016 and its tests
#   ./run_tests.sh run-3c [PATTERN] CONNECTS to TEST project; 016 and ../stage3c, rolled back
#   ./run_tests.sh check-regress-3c LOCAL ONLY: the same checks for the tests of regress-3c
#   ./run_tests.sh regress-3c [PATTERN] CONNECTS to TEST project; OLDER tests on 016, rolled back
#   ./run_tests.sh status-3c      CONNECTS to TEST project; READ-ONLY identity, state and definitions
#   ./run_tests.sh rehearse-3c    CONNECTS to TEST project; install-3c's steps, ALWAYS rolled back
#   ./run_tests.sh backup-3c      CONNECTS to TEST project; READ-ONLY; writes and checks a new backup
#   ./run_tests.sh install-3c --i-accept-permanent-install BACKUP_FOLDER
#                                 CONNECTS to TEST project and COMMITS 016
#   ./run_tests.sh check-017      LOCAL ONLY: pins and static checks of 017 and its tests
#   ./run_tests.sh run-017 [PATTERN] CONNECTS to TEST project; 017 and ../stage3c/tests_017, rolled back
#   ./run_tests.sh status-017     CONNECTS to TEST project, read-only: identity, state with 017, definitions
#   ./run_tests.sh rehearse-017   CONNECTS to TEST project; the steps of install-017, always rolled back
#   ./run_tests.sh backup-017     CONNECTS to TEST project, read-only: a new backup for install-017
#   ./run_tests.sh install-017 --i-accept-permanent-install FOLDER
#                                 CONNECTS to TEST project and COMMITS 017
#   ./run_tests.sh check-regress-017 LOCAL ONLY: the same checks for the tests of regress-017
#   ./run_tests.sh regress-017 [PATTERN] CONNECTS to TEST project; ALL OLDER tests on 017, rolled back
#   ./run_tests.sh check-018      LOCAL ONLY: pins and static checks of 018 and its tests
#   ./run_tests.sh run-018 [PATTERN] CONNECTS to TEST project; 018 and ../stage3c/tests_018, rolled back
#   ./run_tests.sh status-018     CONNECTS to TEST project, read-only: identity, state with 018, definitions
#   ./run_tests.sh rehearse-018   CONNECTS to TEST project; the steps of install-018, always rolled back
#   ./run_tests.sh backup-018     CONNECTS to TEST project, read-only: a new backup for install-018
#   ./run_tests.sh install-018 --i-accept-permanent-install FOLDER
#                                 CONNECTS to TEST project and COMMITS 018
#   ./run_tests.sh check-regress-018 LOCAL ONLY: the same checks for the tests of regress-018
#   ./run_tests.sh regress-018 [PATTERN] CONNECTS to TEST project; ALL OLDER tests on 018, rolled back
#   ./run_tests.sh check-019      LOCAL ONLY: pins and static checks of 005 to 012, 019 and its tests
#   ./run_tests.sh run-019 [PATTERN] CONNECTS to TEST project; 005 to 012, 019 and ../stage3c/tests_019, rolled back
#   ./run_tests.sh status-019     CONNECTS to TEST project, read-only: identity, state with 005 to 012 and 019, definitions
#   ./run_tests.sh rehearse-019   CONNECTS to TEST project; the steps of install-019, always rolled back
#   ./run_tests.sh backup-019     CONNECTS to TEST project, read-only: a new backup for install-019
#   ./run_tests.sh install-019 --i-accept-permanent-install FOLDER
#                                 CONNECTS to TEST project and COMMITS 005 to 012 and 019
#   ./run_tests.sh check-regress-019 LOCAL ONLY: the same checks for the tests of regress-019
#   ./run_tests.sh regress-019 [PATTERN] CONNECTS to TEST project; ALL OLDER tests on 019, rolled back
#
# PATTERN may contain only letters, digits, _ * ?  (default: all tests).
# Connection settings are those of ../stage10/run_tests.sh (see its header).
#
# Every test is ONE psql session and ONE transaction that ends in ROLLBACK:
#   stage9 preamble -> [rollback DDL gate, 3a absent or 3b only3a] -> stage9 fixtures
#   -> [before_013, M* tests only]
#   -> [013 body] -> [014 body] -> [015 body, combined profile ONLY] -> test -> stage9 epilogue
# The bodies are the migrations without their BEGIN;/COMMIT; lines. Migrations that
# support/state.sql reports as already installed are left out; M* tests are SKIPPED
# when 013 is installed, because they need a database without it.
# After every test, and on exit, separate read-only sessions check that no test
# row remains and that the installed state is unchanged.
# run-3a also compares the installed definitions with 013 and 014 (T01, written by
# support/attestation.py from the pinned files) and runs the Stage 9 sales tests.
# install-3a, install-3b, install-3c, install-017, install-018 and install-019 are the only commands that commit. install-3a needs the state "absent", checks the
# server identity and absence again inside the transaction, attests the installed
# definitions, removes the reference schema, then commits both migrations or neither.
# install-3b does the same for 015 alone. It needs the state "only3a"; it checks the
# identity before and after taking its locks, the state after the locks and again just
# before COMMIT, and compares the result with 013 to 015 (support/attestation_3b.py).
# There is no uninstall.
# rehearse-3b runs the same steps between the Stage 9 preamble and epilogue: that
# transaction ends in ROLLBACK, and the preamble's tripwire makes any COMMIT fail.
# Separate read-only sessions then check that the database is unchanged.
# rehearse-3c and install-3c do the same for 016 alone. They need the state "installed"
# (013 to 015 without 016) and definitions whose fingerprint is the one regress-3c was
# tested on; they compare the result with 013 to 016 (support/attestation_3c.py).
# All four accept only the direct address of the test project, no pooler. install-3c also
# needs a passed rehearse-3c with the same files and definitions, and after it a backup-3c
# that is at most 60 minutes old, in a private folder outside every Git repository.
# install-3b and install-3c report "NOT installed" only when PostgreSQL reported an error.
# After a lost connection or an interruption the result is NOT CONFIRMED; nothing retries.
# run-3c needs the state "installed" and never installs 016. Each of its sessions is
#   preamble -> rollback DDL gate 3c -> fixtures -> [016 body] -> test -> epilogue
# In the state "installed3c" (016 installed) it leaves out that gate and the 016 body.
# and after each one the fingerprint of all definitions must also be unchanged.
# regress-3c is run-3c with other tests: those of "run" plus the Stage 9 sales tests.
# It leaves out the R* refusal checks, which are about 013 to 015 themselves.
# run-017 and regress-017 work like run-3c and regress-3c, one migration later. In the state
# "installed3c" they need exactly the definitions that 016 left behind, and each session is
#   preamble -> rollback DDL gate 017 -> fixtures -> 017 body -> test -> epilogue
# In the state "installed017" they leave out that gate and the 017 body.
# regress-017 also runs the tests of 016.
# rehearse-017, backup-017 and install-017 are the same code as the -3c commands, for 017
# (state "installed3c", comparison with 013 to 017 by support/attestation_017.py). install-017
# also writes attempt-017.txt before it starts. While that file exists, rehearse-017,
# backup-017 and install-017 refuse. The runner removes it only when PostgreSQL itself
# reported an error and the state is unchanged.
# The -018 commands are the -017 commands, one migration later: they need the state
# "installed017" (or, for run-018 and regress-018, "installed018") with exactly the definitions
# that 017 left behind, compare with 013 to 018 (support/attestation_018.py) and write
# attempt-018.txt. regress-018 also runs the tests of 017.
# 019 needs Stage 10. Every session of run-019 and regress-019 loads 005 to 012 before the
# fixtures (as ../stage10/run_tests.sh does) and 019 after them. They need the state "installed018"
# with exactly the definitions that 018 left behind, or later "installed019". regress-019 also
# runs the tests of 018. run-019 without a pattern also
# checks that 019 refuses to run without 012 and a second time.
# status-019, rehearse-019, backup-019 and install-019 work like the -018 commands, with these
# differences. install-019 executes nine migrations, 005 to 012 and then 019, in ONE transaction:
# all or none. It never executes 013 to 018. They are compared instead: support/kept_019.sql gives
# one value for every older definition and one for every older row. Both must be the same before and
# after the nine migrations inside the transaction, before and after a rehearsal, in the backup and
# at the start of the installation, and once more after the COMMIT. The new objects are compared
# with 005 to 012 and 019 (support/attestation_019.py). install-019 writes attempt-019.txt.
# Everything runs from a read-only snapshot whose pins are verified first.
# =============================================================================
set -u
umask 077

HERE="$(cd "$(dirname "$0")" && pwd -P)"
TESTS_ROOT="$(cd "$HERE/.." && pwd -P)"
REPO_SUPABASE="$(cd "$HERE/../.." && pwd -P)"
STAGE9="$TESTS_ROOT/stage9"
IDENTITY_FILE="$STAGE9/expected_server_identity.txt"
MIGRATION_002="$REPO_SUPABASE/migrations/002_stage7b_business_inventory.sql"
MIGRATION_004="$REPO_SUPABASE/migrations/004_stage9_sales_pos.sql"
MIGRATION_013="$REPO_SUPABASE/migrations/013_stage3a_inventory_hardening.sql"
MIGRATION_014="$REPO_SUPABASE/migrations/014_stage3a_import_batches_cost_rpcs.sql"
MIGRATION_015="$REPO_SUPABASE/migrations/015_stage3b_stock_receipts.sql"
MIGRATION_016="$REPO_SUPABASE/migrations/016_stage3c_recipes_production.sql"
MIGRATION_017="$REPO_SUPABASE/migrations/017_stage3c_production_wastage.sql"
MIGRATION_018="$REPO_SUPABASE/migrations/018_stage3c_production_corrections.sql"
MIGRATION_019="$REPO_SUPABASE/migrations/019_stage3c_profit_report_v2.sql"
STAGE3C="$TESTS_ROOT/stage3c"

EXPECTED_REF="wpqhaudrhvbulfejmvkk"
FORBIDDEN_REF="fsodvvnifhnnsdkblvhf"
EXPECTED_SYSID="7719508020808222182"
DIRECT_HOST="db.${EXPECTED_REF}.supabase.co"
POOLER_USER="postgres.${EXPECTED_REF}"
PSQL="${PSQL:-/opt/homebrew/opt/libpq@17/bin/psql}"
PY="${PYTHON:-/usr/bin/python3}"

# ---- SHA-256 pins. Update ONLY after reviewing a change to the file. ----------
# Shared, unchanged Stage 9 and Stage 10 files:
PIN_PREAMBLE="5758ba7a559c595d33ea133e49c06fb57d3e1d904781206c02d380d57541a61a"
PIN_EPILOGUE="2a05bb013206e94032cbf979e4753e0bb7abffebf80b0945a937ed410b90e2bf"
PIN_RESIDUE="7b0ed0e0533c074750b01e7279172ea69d35111ff472963c530be08c9b7d758c"
PIN_CHECKER="b651acbb0ada334b8ee50f9bb8924341ca69c52b2f398dd9f5ec44d7ee9bb58d"
PIN_CHECKER_TESTS="c9f3ee20414dfbcd28242d29cd0bef38d6e5abe2ac21ab1269298275bdd6a52e"
PIN_REDACT="29e5d1db69e2cabcdfe39dc4fb7410b75e0051ae5324df3b30a1696cae7e203f"
# Stage 3A and 3B files. The migration pins do not authorize database execution.
PIN_STATE="899535a6acee1e246977d5fb84aed6bc1c54062e8cac3c9d71c30d4121473b0c"
PIN_ATTESTATION="746aaed055427e843acfc52aa7e845d185adaaccd4a2f223c7b6dedc1833ead8"
PIN_TAMPER="a226779e17732f58b24d001309630101cb40b48284fb962e98ff92b63c38d68b"
PIN_INSTALL_GATE="1dcf217acb0f55ce4fd9a5b7037948bae4529c09b0ba5fc9ff2252165e572d17"
PIN_ROLLBACK_DDL_GATE="40bbe2738ebd4777569a24ba61478229670874475a15fbb279468a6087621d6e"
PIN_ROLLBACK_DDL_GATE_3B="7c39d404eabf230ac0fb7030f4a0d6e162dd6976665d7db82ea61e7a6c46d201"
PIN_INSTALL_FINISH="faf0f1eb4555ca36f49983df3f91ff8f25198c3db2e65f51e95580841d024efe"
PIN_C02="00e56b9da88f1c9e98e3a01617775570bd7461800f69c19d21f5d9043e75d852"
PIN_C04="994b8cba2ed91efd1169be90929057511e8df9c77f2ebb7252f17cc6315d4608"
PIN_C05="5ffdad5d78bcadacfe2a56e8b8154724bb06601ddbe635a1c1f7fdcaf9611f9f"
PIN_G05="7e5e3c07d7e7753fe5de91392189fd0a1aaeaa1449cdb45d8f39a7034cc5a509"
PIN_MIGRATION_002="eb62f163f57c2115d4a5d0714e61373d69398735d60b28ba72b909543be2620b"
PIN_MIGRATION_004="d7f0af09b6e27a1bead018959ae79021719e2835bc1f72f4d40bb1dfa67b00ea"
PIN_MIGRATION_013="9ff5c96391294187e805b4f08b31950ee78e3b37ade7c4926d8f577b93c51c09"
PIN_MIGRATION_014="4be5a7a0487eec7c3825659c30d98a1e2e0eb0bbdf0322c9839fc333ee4de58f"
PIN_CATALOG_FINGERPRINT="29a72752314805bcd3a99c1c5f07be77ab0365dad511e4317aef1b28d0b3fb1d"
PIN_ATTESTATION_3B="94cf0c2843b6d362849a193af3dfd5633e62d3f4b4436938b84a56d2fcbbe933"
PIN_INSTALL_GATE_3B="2cde68f0cebf48b86836c8cf2c24b41ef127b5dec2d7f9a8ef515b36960a26e2"
PIN_INSTALL_CHECK_3B="96374d9feb9f13aee7b731ed2ed524275c7a1cfb22cd878f444ab773938bfb4e"
PIN_INSTALL_FINISH_3B="52f3abfcfb21c8f2b7dbd4b439f2ff1e4a76a7a9787bc3725d626acfe0cddb8a"
# Migration 015 without its BEGIN;/COMMIT; lines: exactly what install-3b executes.
PIN_MIGRATION_015_BODY="31451294efb53d799b300ccdcf96e0893dfe68c3db9cb66abe5457005932a503"
# Stage 3C, used by the -3c commands only.
PIN_STATE_3C="5ab1fe171485f559c8d41d4996ddff079301cd58ce917518822c42dd1a499c17"
PIN_ATTESTATION_3C="a3766aa757e3dc78387c7a710613b410aac1db4fab5cae6c37a92ee68c8fdf1c"
PIN_INSTALL_GATE_3C="ac698a5ab12eb062e0e8659e93e412c38e266e97a2d706f862d0ac9f0312b625"
PIN_INSTALL_CHECK_3C="38827560717d0ee5d5fe0d681c1b78a00d7dc5a1357befa9d681a14d222d26b4"
PIN_INSTALL_FINISH_3C="ca919c39c2fe27fbc4f1ecab91d426dcc701dd013adee18fbd571a280863f04c"
# Migration 016 without its BEGIN;/COMMIT; lines: exactly what install-3c executes.
PIN_MIGRATION_016_BODY="23d4c7ef36f2a7a845934177d6d43e8c651d1f7dbb5d845d4be29db793fd9dd7"
# The definitions of the test project in all 61 readings of the last regress-3c (22 December 2026, 016 absent).
EXPECTED_CATALOG_3C="cacc690d06d1749a18939ae35cdab3f2"
BACKUP_MAX_AGE=3600
# The definitions of the test project after 016 was installed (22 December 2026, 017 absent).
EXPECTED_CATALOG_017="2c14d90a69067b0d0fdfe5ca291dbbec"
PIN_MIGRATION_017="5e3360080913d137fe1fca93f458411fca6b50b1d762555b53f372e53213b447"
PIN_ROLLBACK_DDL_GATE_017="d4a993622e2e69669133d36e8d4bfd4b2c5686b9bbb0a634d3b6ada976e522c2"
PIN_ROLLBACK_DDL_GATE_3C="fbcc454d37a7d61bd51116aadd8d0616b59e6032707cefa6f9366366d1121d88"
PIN_STATE_017="8b678d0b68b50c46bb54c64738a9a728be545e2ba6d157dfca77d52fd391a4de"
PIN_ATTESTATION_017="1da77c811aa74de6c9d29bf7e0496f5db81cc9d7d89ae7a48e25b075314bdf06"
PIN_INSTALL_GATE_017="26bfe6eab7850fe130039b3e08cce9667604f4d9919d5246cbf077349e3ea079"
PIN_INSTALL_CHECK_017="ac12dcad18e6fb8d518c0f30dd88efad2a848974ec266c0203aaf655934dfe5d"
PIN_INSTALL_FINISH_017="a17e7d3590a97015ebe50be78f8bb54bcb8fc080b304594e040fd6b35e9664eb"
# Migration 017 without its BEGIN;/COMMIT; lines: exactly what install-017 executes.
PIN_MIGRATION_017_BODY="510f41d0d839f6559d594ed3ee3df4589ff18dc5e7c3971e1f1e7bc20e740f78"
# The definitions of the test project after 017 was installed (22 December 2026, 018 absent).
EXPECTED_CATALOG_018="a148b39e886a3866dd83b0479eafd089"
PIN_MIGRATION_018="acb9098f41eb7cc88e5410008212784f978774d641819d040230fb38e7c2dda5"
PIN_ROLLBACK_DDL_GATE_018="de88c587a5ce01bbac9c7adfdb5c008c825ec21898b536cdac24eb3faa401f95"
PIN_STATE_018="de43d3d5e4057fb6696aa16831755557dbb736899cb7e875b8d833c02fc6a5c4"
PIN_ATTESTATION_018="5abcbfda91a413cdd723e85f4cc3f701335d32be5b5699a55d307db93b5e2e0d"
PIN_INSTALL_GATE_018="6ea7f057b752baf12a9f3d69d14f5c4fbfa404160b387eaca032ea077120df6f"
PIN_INSTALL_CHECK_018="3f5a0bd100e8013e25d5b96b7c0d2e82181f9c92522a8173f3207fa52cf913f0"
PIN_INSTALL_FINISH_018="0b2e56c434a2dcf58a17a16b37750af3c8b9f59c3f4bd8aa3a7d011a608ad508"
# Migration 018 without its BEGIN;/COMMIT; lines: exactly what install-018 executes.
PIN_MIGRATION_018_BODY="6f03640598f233a6da4ed4001bac48d59a618c320ab4de380ff65cd866a9b6e2"
# The definitions of the test project after 018 was installed (23 December 2026; 005 to 012 and 019 absent).
EXPECTED_CATALOG_019="f8bf71e1733efa2c9d81211ef7c2aaa2"
PIN_MIGRATION_019="da7210b55e05489f1d814ecdf3a9e8753ef60f3b1750a3e62c68ec6d953d2d82"
PIN_ROLLBACK_DDL_GATE_019="a71f9188f9c30f738319792ab84dacbbc8c3211be38f6f113de027ef7aa1f690"
PIN_STATE_019="05790cb3cbab760b5395615bbcc743e61b771a55ea10e8698bb5b06ddb94eb09"
# Stage 10, needed by 019: NUMBER|FILE|PIN. The pins are those of ../stage10/run_tests.sh.
STAGE10_MIGRATIONS="005|005_stage10_employees_payroll.sql|f5153eb9d421ef66bae4f3f6b4eaddcec755bd18b2c2d3abadb46b797796a53e
006|006_stage10_employee_functions.sql|9c6bfa7913f98561e3357ec37904d087ff23497ced5b0e85394ce4791a273254
007|007_stage10_attendance_functions.sql|c715225a7ce238a7cb1aea3a98e6458c289cc9a3b2eac3dbb9419ec196a1d290
008|008_stage10_payroll_functions.sql|bd3336c8be0673d20c3a8727bdd15b9af5c3ab9e7a17c8ba14ea6f32aae3303c
009|009_stage10_salary_payments.sql|7f675d2f5c2da8fabc3d5197f19de846be6948fdf3ae75ca3a7d05e64af972a5
010|010_stage10_staff_expenses.sql|f3ac28c7ab056e92cec7cb8d34931dea1403e249bec0fb50ff5308f718770667
011|011_stage10_anonymization.sql|40b2a99559fbae7910c6f8536c1dcf0258716f3b03fa766d4a977573aa5e203c
012|012_stage10_report_watermark.sql|b1d737e3c304c69fc1d422cf74d92df656dc6855cf71e84e955852e192b132a3"
# What install-019 executes, in this order: NUMBER|PIN of the file without its BEGIN;/COMMIT; lines.
MIGRATION_019_BODIES="005|d119026ce2284c7c41ef974f6f757a998b0a3e2d7d7bcf9ca6533990626730c9
006|e333aed28441f06077830f32b2120cea1f3469335dd47833d25ec99829a30ecb
007|71701fd42339531497f5bd833e87c6cfed12a6b500225ddb30180cbf225ef156
008|4a51b8fe6ea316383bcdf5fa320f917e747d03f353f3778c2791f0f0c3bb2641
009|9c56f27ea308bae7d9ec53ac5425b1f5ee5544c226d93d9b52293fcfe41a6efb
010|06a625ea6d6b6c40a381625b972ef963d307ffdce8c9e69115a30a8429940415
011|613a055a624a4a6784e23e408f882df083e802bcb8d0a9d83d582029d3e229fd
012|3cd8ea3c383f4fbc3c560333ca0c3524bc286d0d62f8a43e9c93e738dafa4794
019|1cfb5b742421e247074149152869df5e3c7da3dca607dbf2b1df017f8445fb04"
PIN_ATTESTATION_019="30be821c4ca658952ee043a40e55d97a2a211b04db3f8139e1a847e3b2a95b2a"
PIN_INSTALL_GATE_019="7922dc4e2ce557e435a8df13afb9cc760c132eb0d795412211f0e3829add856d"
PIN_INSTALL_CHECK_019="0fdb2873a0358bf872e806f965b967df3b71ff456ed604a97482849f07f9b122"
PIN_INSTALL_FINISH_019="0cbb8e22e523dfa2f1449e9499f2384b571658a25277ec2eb61f8e7baec19eef"
PIN_KEPT_019="2fe265e6eea38f383dbae5f500c01edbbd1a1670e2b60c3a9955d1c4fe0186b2"
PIN_MIGRATION_016="31dafef50edc9662e7f9a00c9e17b0a1d23e224d2173c6283539e9f6681c0146"
PIN_MIGRATION_015="09dcfadb484fca60726673e2a6c25ef474454ade076b4c82d6f1d8e755c090bc"

TEST_NAME_RE='^[A-Z][0-9][0-9]_[A-Za-z0-9_]+\.sql$'
RT_ARMED=0
LOGDIR=""
SNAP=""
SYSID=""
START_STATE=""
START_CATALOG=""
PROFILE="combined"
case "${1:-}" in check-3a|run-3a|status-3a|install-3a) PROFILE="3a";; check-3c|run-3c|check-regress-3c|regress-3c|status-3c|rehearse-3c|backup-3c|install-3c|check-017|run-017|check-regress-017|regress-017|status-017|rehearse-017|backup-017|install-017|check-018|run-018|check-regress-018|regress-018|status-018|rehearse-018|backup-018|install-018|check-019|run-019|check-regress-019|regress-019|status-019|rehearse-019|backup-019|install-019) PROFILE="3c";; esac
REGRESS=0
case "${1:-}" in check-regress-3c|regress-3c|check-regress-017|regress-017|check-regress-018|regress-018|check-regress-019|regress-019) REGRESS=1;; esac
WITH_017=0
case "${1:-}" in *-017|*-018|*-019) WITH_017=1;; esac
WITH_018=0
case "${1:-}" in *-018|*-019) WITH_018=1;; esac
WITH_019=0
case "${1:-}" in *-019) WITH_019=1;; esac
# What the status, rehearse, backup and install commands of 016 (-3c), 017, 018 and 019 differ in.
# WHAT: the migrations that are installed, for the messages. NEW: the name of the files.
SUF="3c"; STAGE="3C"; NEW="016"; RANGE="013 to 016"; ATTEST="T03_attestation_3c"
BEFORE="installed"; BEFORE_TEXT="013 to 015 installed, 016 absent"; AFTER="installed3c"
BASE_CATALOG="$EXPECTED_CATALOG_3C"; PIN_FILE="$PIN_MIGRATION_016"; PIN_BODY="$PIN_MIGRATION_016_BODY"; ATTEMPT_NAME=""
if [ "$WITH_017" = "1" ]; then
  SUF="017"; STAGE="017"; NEW="017"; RANGE="013 to 017"; ATTEST="T04_attestation_017"
  BEFORE="installed3c"; BEFORE_TEXT="013 to 016 installed, 017 absent"; AFTER="installed017"
  BASE_CATALOG="$EXPECTED_CATALOG_017"; PIN_FILE="$PIN_MIGRATION_017"; PIN_BODY="$PIN_MIGRATION_017_BODY"; ATTEMPT_NAME="attempt-017.txt"
fi
if [ "$WITH_018" = "1" ]; then
  SUF="018"; STAGE="018"; NEW="018"; RANGE="013 to 018"; ATTEST="T05_attestation_018"
  BEFORE="installed017"; BEFORE_TEXT="013 to 017 installed, 018 absent"; AFTER="installed018"
  BASE_CATALOG="$EXPECTED_CATALOG_018"; PIN_FILE="$PIN_MIGRATION_018"; PIN_BODY="$PIN_MIGRATION_018_BODY"; ATTEMPT_NAME="attempt-018.txt"
fi
if [ "$WITH_019" = "1" ]; then
  SUF="019"; STAGE="019"; NEW="019"; RANGE="005 to 012 and 019"; ATTEST="T06_attestation_019"
  BEFORE="installed018"; BEFORE_TEXT="013 to 018 installed, 005 to 012 and 019 absent"; AFTER="installed019"
  BASE_CATALOG="$EXPECTED_CATALOG_019"; PIN_FILE="$PIN_MIGRATION_019"; PIN_BODY="$MIGRATION_019_BODIES"; ATTEMPT_NAME="attempt-019.txt"
fi
WHAT="$NEW"; WAS="was"
if [ "$WITH_019" = "1" ]; then WHAT="$RANGE"; WAS="were"; fi
NEXT="run-$SUF"
START_KEPT=""

die() { echo "STOP: $*" >&2; exit 2; }

usage() {
  echo "STOP: missing or unknown command. Usage:" >&2
  sed -n '3,52p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

case "$PSQL" in /*) ;; *) die "PSQL must be an absolute path";; esac
case "$PY" in /*) ;; *) die "PYTHON must be an absolute path";; esac
[ -x "$PY" ] || die "python3 not found at $PY (set PYTHON=...)"

sha256_of() {
  "$PY" -I -B -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
}

# verify_pin FILE EXPECTED_HASH
verify_pin() {
  local f="$1" want="$2" got
  [ -L "$f" ] && die "$f is a symlink; refusing"
  [ -f "$f" ] || die "$f is missing"
  case "$want" in __PIN_*|UNSET) die "pin for $(basename "$f") has not been set in run_tests.sh";; esac
  got="$(sha256_of "$f")" || die "cannot hash $f"
  [ "$got" = "$want" ] || die "$f does not match its pinned SHA-256 (got $got); review the change and update the pin"
}

# The single list of trusted files: SOURCE|NAME IN SNAPSHOT|PIN
trusted_files() {
  cat <<EOF
$STAGE9/lib/preamble.sql|preamble.sql|$PIN_PREAMBLE
$STAGE9/lib/epilogue.sql|epilogue.sql|$PIN_EPILOGUE
$STAGE9/lib/residue_check.sql|residue_check.sql|$PIN_RESIDUE
$STAGE9/check_sql_safety.py|check_sql_safety.py|$PIN_CHECKER
$STAGE9/test_check_sql_safety.py|test_check_sql_safety.py|$PIN_CHECKER_TESTS
$TESTS_ROOT/stage10/lib/redact.py|redact.py|$PIN_REDACT
$HERE/support/state.sql|state.sql|$PIN_STATE
$HERE/support/attestation.py|attestation.py|$PIN_ATTESTATION
$HERE/support/attestation_tamper.sql|attestation_tamper.sql|$PIN_TAMPER
$HERE/support/install_gate.sql|install_gate.sql|$PIN_INSTALL_GATE
$HERE/support/rollback_ddl_gate.sql|rollback_ddl_gate.sql|$PIN_ROLLBACK_DDL_GATE
$HERE/support/install_finish.sql|install_finish.sql|$PIN_INSTALL_FINISH
$MIGRATION_002|migration_002.sql|$PIN_MIGRATION_002
$HERE/pinned_tests/C02_cost_history_bypass.sql|tests/C02_cost_history_bypass.sql|$PIN_C02
$HERE/tests/C04_cost_history_mismatch.sql|tests/C04_cost_history_mismatch.sql|$PIN_C04
$HERE/pinned_tests/C05_future_revision.sql|tests/C05_future_revision.sql|$PIN_C05
$MIGRATION_013|migration_013.sql|$PIN_MIGRATION_013
$MIGRATION_014|migration_014.sql|$PIN_MIGRATION_014
EOF
  if [ "$PROFILE" != "3a" ]; then
    printf '%s\n' "$HERE/pinned_tests/G05_receipt_links.sql|tests/G05_receipt_links.sql|$PIN_G05" \
      "$MIGRATION_015|migration_015.sql|$PIN_MIGRATION_015" \
      "$MIGRATION_004|migration_004.sql|$PIN_MIGRATION_004" \
      "$HERE/support/rollback_ddl_gate_3b.sql|rollback_ddl_gate_3b.sql|$PIN_ROLLBACK_DDL_GATE_3B" \
      "$HERE/support/catalog_fingerprint.sql|catalog_fingerprint.sql|$PIN_CATALOG_FINGERPRINT" \
      "$HERE/support/attestation_3b.py|attestation_3b.py|$PIN_ATTESTATION_3B" \
      "$HERE/support/install_gate_3b.sql|install_gate_3b.sql|$PIN_INSTALL_GATE_3B" \
      "$HERE/support/install_check_3b.sql|install_check_3b.sql|$PIN_INSTALL_CHECK_3B" \
      "$HERE/support/install_finish_3b.sql|install_finish_3b.sql|$PIN_INSTALL_FINISH_3B"
  fi
  if [ "$PROFILE" = "3c" ]; then
    printf '%s\n' "$MIGRATION_016|migration_016.sql|$PIN_MIGRATION_016" \
      "$HERE/support/rollback_ddl_gate_3c.sql|rollback_ddl_gate_3c.sql|$PIN_ROLLBACK_DDL_GATE_3C" \
      "$HERE/support/state_3c.sql|state_3c.sql|$PIN_STATE_3C" \
      "$HERE/support/attestation_3c.py|attestation_3c.py|$PIN_ATTESTATION_3C" \
      "$HERE/support/install_gate_3c.sql|install_gate_3c.sql|$PIN_INSTALL_GATE_3C" \
      "$HERE/support/install_check_3c.sql|install_check_3c.sql|$PIN_INSTALL_CHECK_3C" \
      "$HERE/support/install_finish_3c.sql|install_finish_3c.sql|$PIN_INSTALL_FINISH_3C"
  fi
  if [ "$WITH_017" = "1" ]; then
    printf '%s\n' "$MIGRATION_017|migration_017.sql|$PIN_MIGRATION_017" \
      "$HERE/support/rollback_ddl_gate_017.sql|rollback_ddl_gate_017.sql|$PIN_ROLLBACK_DDL_GATE_017" \
      "$HERE/support/state_017.sql|state_017.sql|$PIN_STATE_017" \
      "$HERE/support/attestation_017.py|attestation_017.py|$PIN_ATTESTATION_017" \
      "$HERE/support/install_gate_017.sql|install_gate_017.sql|$PIN_INSTALL_GATE_017" \
      "$HERE/support/install_check_017.sql|install_check_017.sql|$PIN_INSTALL_CHECK_017" \
      "$HERE/support/install_finish_017.sql|install_finish_017.sql|$PIN_INSTALL_FINISH_017"
  fi
  if [ "$WITH_018" = "1" ]; then
    printf '%s\n' "$MIGRATION_018|migration_018.sql|$PIN_MIGRATION_018" \
      "$HERE/support/rollback_ddl_gate_018.sql|rollback_ddl_gate_018.sql|$PIN_ROLLBACK_DDL_GATE_018" \
      "$HERE/support/state_018.sql|state_018.sql|$PIN_STATE_018" \
      "$HERE/support/attestation_018.py|attestation_018.py|$PIN_ATTESTATION_018" \
      "$HERE/support/install_gate_018.sql|install_gate_018.sql|$PIN_INSTALL_GATE_018" \
      "$HERE/support/install_check_018.sql|install_check_018.sql|$PIN_INSTALL_CHECK_018" \
      "$HERE/support/install_finish_018.sql|install_finish_018.sql|$PIN_INSTALL_FINISH_018"
  fi
  if [ "$WITH_019" = "1" ]; then
    local n file pin
    while IFS='|' read -r n file pin; do
      printf '%s\n' "$REPO_SUPABASE/migrations/$file|migration_$n.sql|$pin"
    done <<< "$STAGE10_MIGRATIONS"
    printf '%s\n' "$MIGRATION_019|migration_019.sql|$PIN_MIGRATION_019" \
      "$HERE/support/rollback_ddl_gate_019.sql|rollback_ddl_gate_019.sql|$PIN_ROLLBACK_DDL_GATE_019" \
      "$HERE/support/state_019.sql|state_019.sql|$PIN_STATE_019" \
      "$HERE/support/attestation_019.py|attestation_019.py|$PIN_ATTESTATION_019" \
      "$HERE/support/install_gate_019.sql|install_gate_019.sql|$PIN_INSTALL_GATE_019" \
      "$HERE/support/install_check_019.sql|install_check_019.sql|$PIN_INSTALL_CHECK_019" \
      "$HERE/support/install_finish_019.sql|install_finish_019.sql|$PIN_INSTALL_FINISH_019" \
      "$HERE/support/kept_019.sql|kept_019.sql|$PIN_KEPT_019"
  fi
}

verify_trusted() {
  local src name pin
  while IFS='|' read -r src name pin; do verify_pin "$src" "$pin"; done < <(trusted_files)
  migration_form 013 "$MIGRATION_013" "$PIN_MIGRATION_013"
  migration_form 014 "$MIGRATION_014" "$PIN_MIGRATION_014"
  if [ "$PROFILE" != "3a" ]; then migration_form 015 "$MIGRATION_015" "$PIN_MIGRATION_015"; fi
  if [ "$PROFILE" = "3c" ]; then migration_form 016 "$MIGRATION_016" "$PIN_MIGRATION_016"; fi
  if [ "$WITH_017" = "1" ]; then migration_form 017 "$MIGRATION_017" "$PIN_MIGRATION_017"; fi
  if [ "$WITH_018" = "1" ]; then migration_form 018 "$MIGRATION_018" "$PIN_MIGRATION_018"; fi
  if [ "$WITH_019" = "1" ]; then
    local n file
    while IFS='|' read -r n file pin; do migration_form "$n" "$REPO_SUPABASE/migrations/$file" "$pin"; done <<< "$STAGE10_MIGRATIONS"
    migration_form 019 "$MIGRATION_019" "$PIN_MIGRATION_019"
  fi
}

# migration_form NUMBER FILE PIN  -> dies unless the file has the expected wrapper,
# no other transaction control, and its pinned SHA-256 (same rules as Stage 10).
migration_form() {
  local n="$1" file="$2" pin="$3" n_begin n_commit last
  [ -L "$file" ] && die "migration $n is a symlink; refusing"
  [ -f "$file" ] || die "migration $n is not a regular file"
  # Same wrapper as migrations 002-004: exactly one 'BEGIN;' line and one
  # 'COMMIT;' line, COMMIT last. The runner removes only those two lines so the
  # body runs inside the rolled-back test transaction.
  n_begin="$(grep -c -x 'BEGIN;' "$file")"
  n_commit="$(grep -c -x 'COMMIT;' "$file")"
  [ "$n_begin" = "1" ] || die "migration $n must contain exactly one 'BEGIN;' line (found $n_begin)"
  [ "$n_commit" = "1" ] || die "migration $n must contain exactly one 'COMMIT;' line (found $n_commit)"
  last="$(grep -v '^[[:space:]]*$' "$file" | tail -n 1)"
  [ "$last" = "COMMIT;" ] || die "migration $n must end with its 'COMMIT;' line"
  # Any other transaction control or psql meta-command is refused. (The commit
  # tripwire in lib/preamble.sql is the backstop if this check is ever bypassed.)
  if grep -i -E -q '^[[:space:]]*(COMMIT|ROLLBACK|ABORT|END[[:space:]]+(TRANSACTION|WORK)|START[[:space:]]+TRANSACTION|PREPARE[[:space:]]+TRANSACTION|SAVEPOINT|RELEASE)([[:space:]]|;|$)' \
       <(grep -v -x 'COMMIT;' "$file"); then
    die "migration $n contains transaction control besides its single BEGIN;/COMMIT; wrapper"
  fi
  if grep -q '^[[:space:]]*\\' "$file"; then
    die "migration $n contains a psql meta-command (a line starting with a backslash)"
  fi
  if tr 'A-Z' 'a-z' < "$file" | grep -q "$FORBIDDEN_REF"; then
    die "migration $n mentions the LIVE project ref; refusing"
  fi
  verify_pin "$file" "$pin"
}

# expand_tests_3c PATTERN  -> sets TEST_FILES (K00, W00 for 017, X00 for 018 or Y00 for 019 first; then the matching tests, sorted)
expand_tests_3c() {
  local f name matched=0 dir="$STAGE3C/tests" first="K00_production_objects.sql"
  if [ "$WITH_017" = "1" ]; then dir="$STAGE3C/tests_017"; first="W00_wastage_objects.sql"; fi
  if [ "$WITH_018" = "1" ]; then dir="$STAGE3C/tests_018"; first="X00_correction_objects.sql"; fi
  if [ "$WITH_019" = "1" ]; then dir="$STAGE3C/tests_019"; first="Y00_report_objects.sql"; fi
  for f in "$STAGE3C" "$dir"; do
    [ ! -L "$f" ] && [ -d "$f" ] || die "missing or symlinked stage3c test directory"
  done
  TEST_FILES=("$dir/$first")
  while IFS= read -r name; do
    [[ "${name%.sql}" == $1 ]] || continue
    matched=1
    [ "$name" = "$first" ] || TEST_FILES+=("$dir/$name")
  done < <(for f in "$dir"/*.sql; do basename "$f"; done | LC_ALL=C sort)
  [ "$matched" = "1" ] || die "no Stage 3C tests match '$1'"
  for f in "${TEST_FILES[@]}"; do
    name="$(basename "$f")"
    [[ "$name" =~ $TEST_NAME_RE ]] || die "unexpected test file name: $name"
    [ -L "$f" ] && die "$name is a symlink; refusing"
    [ -f "$f" ] || die "$name is missing or not a regular file"
  done
}

# expand_tests PATTERN  -> sets TEST_FILES (T00 first, then matches, sorted)
expand_tests() {
  local pattern="$1" f name
  [[ "$pattern" =~ ^[A-Za-z0-9_*?]+$ ]] \
    || die "pattern '$pattern' may contain only letters, digits, _ * ? (no paths, dots or brackets)"
  if [ "$PROFILE" = "3c" ] && [ "$REGRESS" = "0" ]; then expand_tests_3c "$pattern"; return; fi
  for f in "$HERE/tests" "$HERE/pinned_tests" "$HERE/support"; do
    [ -L "$f" ] && die "$f is a symlink; refusing"
    [ -d "$f" ] || die "$f is missing"
  done
  local first="$HERE/tests/T00_installed_objects.sql"
  if [ "$PROFILE" = "3a" ]; then
    [ ! -L "$HERE/only3a" ] && [ -d "$HERE/only3a" ] || die "missing or symlinked only3a directory"
    first="$HERE/only3a/T00_installed_objects.sql"
  fi
  TEST_FILES=("$first")
  shopt -s nullglob
  while IFS= read -r name; do
    [ "$name" = "T00_installed_objects.sql" ] && continue
    if [ "$PROFILE" = "3a" ]; then
      case "$name" in G01_reorder_receipts.sql|G02_stock_receipt.sql|G03_receipt_access.sql|G04_receipt_failures.sql|G05_receipt_links.sql) continue;; esac
      case "$name" in D01_account_deletion.sql|S04_append_only.sql) TEST_FILES+=("$HERE/only3a/$name"); continue;; esac
    fi
    if [ -e "$HERE/tests/$name" ] || [ -L "$HERE/tests/$name" ]; then TEST_FILES+=("$HERE/tests/$name"); else TEST_FILES+=("$HERE/pinned_tests/$name"); fi
  done < <(
    for f in "$HERE"/tests/$pattern.sql "$HERE"/pinned_tests/$pattern.sql; do
      # nullglob does not remove unmatched literal paths. Retain dangling
      # symlinks so the existing validation below can reject them.
      [ -e "$f" ] || [ -L "$f" ] || continue
      basename "$f"
    done | LC_ALL=C sort
  )
  shopt -u nullglob
  if [ "$PROFILE" = "3a" ] || [ "$REGRESS" = "1" ]; then
    # All Stage 9 sales tests, on top of 013 and 014 (regress-3c: 013 to 016). T00 there only probes the wrapper.
    [ ! -L "$STAGE9/tests" ] && [ -d "$STAGE9/tests" ] || die "missing or symlinked stage9/tests directory"
    while IFS= read -r name; do
      if [[ "$name" == $pattern && "$name" != "T00_mechanism_probe" ]]; then TEST_FILES+=("$STAGE9/tests/$name.sql"); fi
    done < <(for f in "$STAGE9"/tests/*.sql; do basename "$f" .sql; done | LC_ALL=C sort)
    if [ "$WITH_017" = "1" ]; then
      [ ! -L "$STAGE3C/tests" ] && [ -d "$STAGE3C/tests" ] || die "missing or symlinked stage3c/tests directory"
      while IFS= read -r name; do
        if [[ "$name" == $pattern ]]; then TEST_FILES+=("$STAGE3C/tests/$name.sql"); fi
      done < <(for f in "$STAGE3C"/tests/*.sql; do basename "$f" .sql; done | LC_ALL=C sort)
    fi
    if [ "$WITH_018" = "1" ]; then
      [ ! -L "$STAGE3C/tests_017" ] && [ -d "$STAGE3C/tests_017" ] || die "missing or symlinked stage3c/tests_017 directory"
      while IFS= read -r name; do
        if [[ "$name" == $pattern ]]; then TEST_FILES+=("$STAGE3C/tests_017/$name.sql"); fi
      done < <(for f in "$STAGE3C"/tests_017/*.sql; do basename "$f" .sql; done | LC_ALL=C sort)
    fi
    if [ "$WITH_019" = "1" ]; then
      [ ! -L "$STAGE3C/tests_018" ] && [ -d "$STAGE3C/tests_018" ] || die "missing or symlinked stage3c/tests_018 directory"
      while IFS= read -r name; do
        if [[ "$name" == $pattern ]]; then TEST_FILES+=("$STAGE3C/tests_018/$name.sql"); fi
      done < <(for f in "$STAGE3C"/tests_018/*.sql; do basename "$f" .sql; done | LC_ALL=C sort)
    fi
    if [ "${#TEST_FILES[@]}" -eq 1 ] && [[ T00_installed_objects != $pattern ]]; then
      [ "$REGRESS" = "0" ] || die "no Stage 3A/3B or Stage 9 tests match '$pattern'"
      die "no Stage 3A-only tests match '$pattern' (receipt tests require the combined profile)"
    fi
  elif [ "${#TEST_FILES[@]}" -eq 1 ]; then
    # Preserve rejection of nonexistent exact names in the combined profile.
    # Its existing wildcard behavior and the mandatory T00 remain unchanged.
    case "$pattern" in T00_installed_objects|*\**|*\?*) ;; *) die "no Stage 3A/3B tests match '$pattern'";; esac
  fi
  for f in "${TEST_FILES[@]}"; do
    name="$(basename "$f")"
    [[ "$name" =~ $TEST_NAME_RE ]] || die "unexpected test file name: $name"
    [ -L "$f" ] && die "$name is a symlink; refusing"
    [ -f "$f" ] || die "$name is missing or not a regular file"
    case "$f" in
      "$HERE/pinned_tests/"*) case "$name" in C02_cost_history_bypass.sql|C05_future_revision.sql|G05_receipt_links.sql) ;; *) die "$name has no pin; refusing";; esac;;
    esac
  done
}

# static_check CHECKER_DIR FILE...  The pinned_tests files C02, C05 and G05 are left out (C04 is pinned AND checked).
static_check() {
  local c="$1" f; shift
  local -a list=()
  for f in "$@"; do
    case "$(basename "$f")" in C02_cost_history_bypass.sql|C05_future_revision.sql|G05_receipt_links.sql) ;; *) list+=("$f");; esac
  done
  echo "== Static safety check (Stage 9 checker, read-only)"
  "$PY" -I -B "$c/test_check_sql_safety.py" >/dev/null 2>&1 || die "checker self-tests failed"
  "$PY" -I -B "$c/check_sql_safety.py" "${list[@]}" || die "static safety check rejected at least one file"
}

# attestation DIR FILE  -> writes the T01 SQL built from the migrations in DIR (names as in the snapshot)
attestation() {
  "$PY" -I -B "$1/attestation.py" "$1/migration_013.sql" "$1/migration_014.sql" "$1/migration_002.sql" > "$2" \
    || die "the schema attestation cannot be written from the migrations"
}

# Every PG* value (and PSQL) is checked for the live ref, in any letter case.
no_live_ref_anywhere() {
  local v lc
  for v in $(compgen -e | grep '^PG' || true); do
    lc="$(printf '%s' "${!v}" | tr 'A-Z' 'a-z')"
    case "$lc" in *"$FORBIDDEN_REF"*) die "$v names the LIVE project; refusing";; esac
  done
  lc="$(printf '%s' "$PSQL" | tr 'A-Z' 'a-z')"
  case "$lc" in *"$FORBIDDEN_REF"*) die "PSQL path names the LIVE project; refusing";; esac
}

# connection_guard: validates every setting. Never connects. Prints no credential.
connection_guard() {
  local v perm counts ok bad
  for v in $(compgen -e | grep '^PG' || true); do
    case "$v" in
      PGHOST|PGPORT|PGUSER|PGDATABASE|PGPASSFILE|PGSSLMODE|PGSSLROOTCERT|PGCONNECT_TIMEOUT|PGAPPNAME|PGCLIENTENCODING) ;;
      *) die "environment variable $v is not allowed (it could redirect or alter the connection)";;
    esac
  done
  no_live_ref_anywhere
  for v in PGHOST PGPORT PGUSER PGDATABASE PGPASSFILE PGSSLMODE PGSSLROOTCERT; do
    [ -n "${!v:-}" ] || die "$v must be set"
  done
  for v in PGHOST PGUSER PGDATABASE; do
    [ "${!v}" = "$(printf '%s' "${!v}" | tr 'A-Z' 'a-z')" ] || die "$v must be lower-case"
  done
  if [ "$PGHOST" = "$DIRECT_HOST" ]; then
    [ "$PGUSER" = "postgres" ] || die "direct connection requires PGUSER=postgres"
  elif [[ "$PGHOST" =~ ^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$ ]]; then
    [ "$PGUSER" = "$POOLER_USER" ] || die "pooler connection requires PGUSER=$POOLER_USER"
  else
    die "PGHOST must be exactly $DIRECT_HOST or a Supabase session pooler host (no IPs, sockets or other hosts)"
  fi
  [ "$PGPORT" = "5432" ] || die "PGPORT must be 5432"
  [ "$PGDATABASE" = "postgres" ] || die "PGDATABASE must be postgres"

  [ "$PGSSLMODE" = "verify-full" ] || die "PGSSLMODE must be verify-full"
  [ -L "$PGSSLROOTCERT" ] && die "PGSSLROOTCERT must not be a symlink"
  [ -f "$PGSSLROOTCERT" ] || die "PGSSLROOTCERT file does not exist"

  [ -L "$PGPASSFILE" ] && die "PGPASSFILE must not be a symlink"
  [ -f "$PGPASSFILE" ] || die "PGPASSFILE does not exist"
  # Credentials must live outside the repository.
  case "$(cd "$(dirname "$PGPASSFILE")" && pwd -P)/" in
    "$REPO_SUPABASE/"*|"$(cd "$REPO_SUPABASE/.." && pwd -P)/"*)
      die "PGPASSFILE must be outside the project folder";;
  esac
  if perm="$(stat -f '%Lp' "$PGPASSFILE" 2>/dev/null)" && [[ "$perm" =~ ^[0-7]+$ ]]; then
    :   # BSD/macOS stat
  else
    perm="$(stat -c '%a' "$PGPASSFILE" 2>/dev/null || echo unknown)"   # GNU stat
  fi
  [ "$perm" = "600" ] || die "PGPASSFILE must have mode 600 (has $perm)"
  # Every non-comment line must be exactly host:port:db:user for this target
  # (no wildcards, no other servers). Only counts are produced; nothing is printed.
  counts="$(awk -F: -v h="$PGHOST" -v p="$PGPORT" -v d="$PGDATABASE" -v u="$PGUSER" '
      /^[[:space:]]*(#|$)/ { next }
      { if ($1 == h && $2 == p && $3 == d && $4 == u) ok++; else bad++ }
      END { printf "%d %d", ok + 0, bad + 0 }' "$PGPASSFILE")"
  ok="${counts% *}"; bad="${counts#* }"
  [ "$bad" = "0" ] || die "PGPASSFILE has $bad line(s) for other or wildcard targets; use a file with only the test project entry"
  [ "$ok" = "1" ] || die "PGPASSFILE must contain exactly one entry for $PGHOST:5432:postgres:$PGUSER"

  export PGCONNECT_TIMEOUT=15
  export PGAPPNAME="ri-stage3a-tests"
  export PGCLIENTENCODING="UTF8"

  [ -x "$PSQL" ] || die "psql not found at $PSQL (set PSQL=...)"
  v="$("$PSQL" --version | awk '{print $NF}')"
  [ "${v%%.*}" -ge 15 ] 2>/dev/null || die "psql 15+ required (found $v)"
}

read_identity() {
  [ -L "$IDENTITY_FILE" ] && die "expected_server_identity.txt must not be a symlink"
  [ -f "$IDENTITY_FILE" ] || die "expected_server_identity.txt is missing"
  SYSID="$(head -n 1 "$IDENTITY_FILE" | tr -d '[:space:]')"
  [[ "$SYSID" =~ ^[0-9]{10,20}$ ]] \
    || die "server identity not pinned in stage9/expected_server_identity.txt"
  [ "$SYSID" = "$EXPECTED_SYSID" ] \
    || die "server identity in stage9/expected_server_identity.txt does not match the Stage 3A pinned value"
}

# snapshot FILE...  -> read-only copies of everything that will be executed
snapshot() {
  local f src name pin n
  LOGDIR="${TMPDIR:-/tmp}"
  LOGDIR="${LOGDIR%/}/ri-stage3a-run-$(date +%Y%m%d-%H%M%S)-$$"
  SNAP="$LOGDIR/snapshot"
  mkdir -m 700 "$LOGDIR" "$SNAP" "$SNAP/tests" || die "cannot create $LOGDIR"
  echo "== Logs: $LOGDIR"
  while IFS='|' read -r src name pin; do
    cp "$src" "$SNAP/$name" || die "cannot copy $name"
    verify_pin "$SNAP/$name" "$pin"
  done < <(trusted_files)
  cp "$STAGE9/lib/fixtures.sql" "$HERE/support/before_013.sql" "$HERE/support/change_cost.sql" "$SNAP/" || die "cannot copy fixtures"
  for f in "$@"; do
    name="$(basename "$f")"
    [ -e "$SNAP/tests/$name" ] || cp "$f" "$SNAP/tests/$name" || die "cannot copy $name"
  done
  local -a migrations=(013 014)
  if [ "$PROFILE" != "3a" ]; then migrations+=(015); fi
  if [ "$PROFILE" = "3c" ]; then migrations+=(016); fi
  if [ "$WITH_017" = "1" ]; then migrations+=(017); fi
  if [ "$WITH_018" = "1" ]; then migrations+=(018); fi
  if [ "$WITH_019" = "1" ]; then migrations+=(005 006 007 008 009 010 011 012 019); fi
  for n in "${migrations[@]}"; do
    grep -v -x -e 'BEGIN;' -e 'COMMIT;' "$SNAP/migration_$n.sql" > "$SNAP/migration_${n}_body.sql" \
      || die "cannot prepare migration $n"
  done
  if [ "$PROFILE" = "3a" ]; then attestation "$SNAP" "$SNAP/tests/T01_attestation.sql"; fi
  chmod -R a-w "$SNAP"
}

# psql_to_log LOG FILE...  -> exit code of psql (99 when the log filter failed)
psql_to_log() {
  local log="$1" f rc; shift
  local -a args=()
  if [ "${1:-}" = "--single-transaction" ]; then args+=("$1"); shift; fi
  for f in "$@"; do args+=(-f "$f"); done
  # The exit code is psql's, or 99 if the log could not be written (pipefail). Not PIPESTATUS:
  # a trap that runs after an interruption would overwrite it. The log writer ignores Ctrl-C,
  # so that it still writes down what psql says at the end.
  set -o pipefail
  "$PSQL" -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v "rt_expected_sysid=$SYSID" "${args[@]}" 2>&1 \
    | { trap '' INT TERM HUP; "$PY" -I -B "$SNAP/redact.py" >"$log" || exit 99; }
  rc=$?
  set +o pipefail
  return "$rc"
}

# read_state LOG  -> prints absent, only3a, installed or partial; fails otherwise.
# The -3c commands also look for 016: "installed" then means 013 to 015 without 016,
# "installed3c" means all four. Only the -017 commands also look for 017: "installed3c" then
# means that 017 is absent, "installed017" means all five. Only the
# -018 commands also look for 018, in the same way: "installed018" means all six.
# Only the -019 commands also look for Stage 10 and 019: "installed018" then means that both are
# absent, "installed019" that both are there.
read_state() {
  local state state_016 state_017 state_018 state_019
  psql_to_log "$1" "$SNAP/state.sql" || return 1
  state="$(sed -n 's/.*S3A_STATE=\([a-z0-9]*\)$/\1/p' "$1" | grep -x -e absent -e only3a -e installed -e partial)" || return 1
  if [ "$PROFILE" = "3c" ] && [ "$state" = "installed" ]; then
    psql_to_log "${1%.log}-3c.log" "$SNAP/state_3c.sql" || return 1
    state_016="$(sed -n 's/.*S3C_STATE=\([a-z]*\)$/\1/p' "${1%.log}-3c.log" | grep -x -e absent -e installed -e partial)" || return 1
    case "$state_016" in installed) state="installed3c";; partial) state="partial";; esac
  fi
  if [ "$WITH_017" = "1" ] && [ "$state" = "installed3c" ]; then
    psql_to_log "${1%.log}-017.log" "$SNAP/state_017.sql" || return 1
    state_017="$(sed -n 's/.*S017_STATE=\([a-z]*\)$/\1/p' "${1%.log}-017.log" | grep -x -e absent -e installed -e partial)" || return 1
    case "$state_017" in installed) state="installed017";; partial) state="partial";; esac
  fi
  if [ "$WITH_018" = "1" ] && [ "$state" = "installed017" ]; then
    psql_to_log "${1%.log}-018.log" "$SNAP/state_018.sql" || return 1
    state_018="$(sed -n 's/.*S018_STATE=\([a-z]*\)$/\1/p' "${1%.log}-018.log" | grep -x -e absent -e installed -e partial)" || return 1
    case "$state_018" in installed) state="installed018";; partial) state="partial";; esac
  fi
  if [ "$WITH_019" = "1" ] && [ "$state" = "installed018" ]; then
    psql_to_log "${1%.log}-019.log" "$SNAP/state_019.sql" || return 1
    state_019="$(sed -n 's/.*S019_STATE=\([a-z]*\)$/\1/p' "${1%.log}-019.log" | grep -x -e absent -e installed -e partial)" || return 1
    case "$state_019" in installed) state="installed019";; partial) state="partial";; esac
  fi
  echo "$state"
}

# clean_after NAME  -> 0 only if no test row remains and nothing stayed installed
clean_after() {
  psql_to_log "$LOGDIR/$1.residue.log" "$SNAP/residue_check.sql" || return 1
  grep -q 'RT_CLEAN' "$LOGDIR/$1.residue.log" || return 1
  [ "$(read_state "$LOGDIR/$1.state.log")" = "$START_STATE" ] || return 1
  # The state only looks at names, so the -3c commands compare all definitions as well.
  [ "$PROFILE" != "3c" ] || [ "$(read_catalog "$LOGDIR/$1.catalog.log")" = "$START_CATALOG" ]
}

# read_catalog LOG  -> prints the fingerprint of all definitions; fails otherwise
read_catalog() {
  psql_to_log "$1" "$SNAP/catalog_fingerprint.sql" || return 1
  sed -n 's/.*S3B_CATALOG=\([0-9a-f]*\)$/\1/p' "$1" | grep -x -E '[0-9a-f]{32}'
}

# read_kept LOG  -> prints the two values of kept_019.sql: all older definitions, all older rows.
# catalog_fingerprint.sql runs first in the same session: it makes the session read-only.
read_kept() {
  psql_to_log "$1" "$SNAP/catalog_fingerprint.sql" "$SNAP/kept_019.sql" || return 1
  sed -n 's/.*S019_KEPT=\([0-9a-f ]*\)$/\1/p' "$1" | grep -x -E '[0-9a-f]{32} [0-9a-f]{32}'
}

# prepare_3b COMMAND  -> everything install-3b and rehearse-3b do before they write:
# pins, connection settings, server identity, state only3a. Sets STEPS, the one
# list of steps that both commands execute, and the names used in their messages.
prepare_3b() {
  verify_trusted
  read_identity
  connection_guard
  snapshot
  "$PY" -I -B "$SNAP/attestation_3b.py" "$SNAP/migration_013.sql" "$SNAP/migration_014.sql" \
    "$SNAP/migration_015.sql" "$SNAP/migration_002.sql" "$SNAP/migration_004.sql" > "$LOGDIR/T02_attestation_3b.sql" \
    || die "the attestation of install-3b cannot be written from the migrations"
  chmod a-w "$LOGDIR/T02_attestation_3b.sql"
  START_STATE="$(read_state "$LOGDIR/start.state.log")" || die "cannot confirm the test project or read its state; see $LOGDIR/start.state.log"
  echo "Test project $EXPECTED_REF confirmed (server identity $SYSID). Migration state: $START_STATE"
  [ "$START_STATE" = "only3a" ] \
    || die "$1 needs the state only3a (013 and 014 installed, 015 absent); nothing was changed"
  # The last look at the exact text, right before it is executed.
  verify_pin "$SNAP/migration_015.sql" "$PIN_MIGRATION_015"
  verify_pin "$SNAP/migration_015_body.sql" "$PIN_MIGRATION_015_BODY"
  STAGE="3B"; ATTEST="T02_attestation_3b"; BEFORE="only3a"; AFTER="installed"
  NEW="015"; WHAT="015"; RANGE="013 to 015"; NEXT="run"
  STEPS=("$SNAP/install_gate_3b.sql" "$SNAP/install_check_3b.sql" \
    "$SNAP/migration_015_body.sql" "$LOGDIR/T02_attestation_3b.sql" \
    "$SNAP/install_finish_3b.sql" "$SNAP/install_check_3b.sql")
}

# prepare_3c COMMAND  -> the same for the -3c, -017, -018 and -019 commands: the state $BEFORE and exactly
# the definitions that the new migration was tested on. Also sets START_CATALOG.
prepare_3c() {
  verify_trusted
  read_identity
  connection_guard
  [ "$PGHOST" = "$DIRECT_HOST" ] && [ "$PGUSER" = "postgres" ] || die "$1 needs PGHOST=$DIRECT_HOST and PGUSER=postgres"
  snapshot
  local -a sources=("$SNAP/migration_013.sql" "$SNAP/migration_014.sql" "$SNAP/migration_015.sql" "$SNAP/migration_016.sql")
  if [ "$WITH_017" = "1" ]; then sources+=("$SNAP/migration_017.sql"); fi
  if [ "$WITH_018" = "1" ]; then sources+=("$SNAP/migration_018.sql"); fi
  sources+=("$SNAP/migration_002.sql" "$SNAP/migration_004.sql")
  # T06 is written from the new migrations only.
  local n pin
  if [ "$WITH_019" = "1" ]; then
    sources=()
    while IFS='|' read -r n pin; do sources+=("$SNAP/migration_$n.sql"); done <<< "$MIGRATION_019_BODIES"
  fi
  "$PY" -I -B "$SNAP/attestation_$SUF.py" "${sources[@]}" > "$LOGDIR/$ATTEST.sql" \
    || die "the attestation of install-$SUF cannot be written from the migrations"
  chmod a-w "$LOGDIR/$ATTEST.sql"
  START_STATE="$(read_state "$LOGDIR/start.state.log")" || die "cannot confirm the test project or read its state; see $LOGDIR/start.state*.log"
  START_CATALOG="$(read_catalog "$LOGDIR/start.catalog.log")" \
    || die "cannot read the definitions; nothing was executed. See $LOGDIR/start.catalog.log"
  echo "Test project $EXPECTED_REF confirmed (server identity $SYSID). Migration state: $START_STATE. Definitions: $START_CATALOG"
  if [ "$WITH_019" = "1" ]; then
    START_KEPT="$(read_kept "$LOGDIR/start.kept.log")" || die "cannot read the older definitions and rows; nothing was executed. See $LOGDIR/start.kept.log"
    echo "Without 005 to 012 and 019: definitions ${START_KEPT% *} ($([ "${START_KEPT% *}" = "$BASE_CATALOG" ] && echo "the same as after 018" || echo "NOT the same as after 018")), rows ${START_KEPT#* }"
  fi
  [ "$1" = "status-$SUF" ] && return 0
  [ "$START_STATE" = "$BEFORE" ] \
    || die "$1 needs the state $BEFORE ($BEFORE_TEXT); nothing was changed"
  [ "$START_CATALOG" = "$BASE_CATALOG" ] \
    || die "$1: the definitions are not the ones that $NEW was tested on ($BASE_CATALOG); nothing was changed"
  # The last look at the exact text, right before it is executed.
  verify_pin "$SNAP/migration_$NEW.sql" "$PIN_FILE"
  if [ "$WITH_019" = "1" ]; then
    [ "${START_KEPT% *}" = "$BASE_CATALOG" ] || die "$1: the older definitions are not the ones that 018 left behind; nothing was changed"
    # Only the nine migrations of the list. 013 to 018 are installed and are never executed here.
    STEPS=("$SNAP/install_gate_019.sql" "$SNAP/install_check_019.sql" "$SNAP/kept_019.sql")
    while IFS='|' read -r n pin; do
      case "$n" in 005|006|007|008|009|010|011|012|019) ;; *) die "$1: migration $n does not belong here; nothing was changed";; esac
      verify_pin "$SNAP/migration_${n}_body.sql" "$pin"
      STEPS+=("$SNAP/migration_${n}_body.sql")
    done <<< "$MIGRATION_019_BODIES"
    STEPS+=("$LOGDIR/$ATTEST.sql" "$SNAP/install_finish_019.sql" "$SNAP/install_check_019.sql" "$SNAP/kept_019.sql")
    return 0
  fi
  verify_pin "$SNAP/migration_${NEW}_body.sql" "$PIN_BODY"
  STEPS=("$SNAP/install_gate_$SUF.sql" "$SNAP/install_check_$SUF.sql" \
    "$SNAP/migration_${NEW}_body.sql" "$LOGDIR/$ATTEST.sql" \
    "$SNAP/install_finish_$SUF.sql" "$SNAP/install_check_$SUF.sql")
}

# steps_completed LOG  -> 0 only if every step of STEPS reported its success
steps_completed() {
  local marker
  for marker in "RT_INSTALL${STAGE}_LOCKED" "RT_INSTALL${STAGE}_STATE_$BEFORE" "PASS FILE $ATTEST" \
                "RT_INSTALL${STAGE}_FINISH_OK" "RT_INSTALL${STAGE}_STATE_$AFTER"; do
    grep -q "$marker\$" "$1" || return 1
  done
  [ "$WITH_019" != "1" ] || { grep -q 'RT_INSTALL019_KEPT_NOTED$' "$1" && grep -q 'RT_INSTALL019_KEPT_OK$' "$1"; }
}

# install_failed LOG PSQL_EXIT_CODE  -> 0 only if PostgreSQL itself reported an error, so that
# psql never sent COMMIT or the server refused it. A lost connection proves nothing.
install_failed() {
  local sqlstate
  [ "$2" -eq 3 ] || return 1
  ! grep -q -i -e 'FATAL:' -e 'PANIC:' -e 'closed the connection' -e 'connection to server' -e 'terminating connection' \
    -e 'could not receive data' -e 'could not send data' "$1" || return 1
  sqlstate="$(grep -o 'ERROR:  [0-9A-Z]\{5\}' "$1" | head -1 | awk '{print $2}')"
  case "$sqlstate" in ""|08*|57P0*|40003) return 1;; esac
}

# private_path PATH MASK  -> 0 only if PATH is mine, no link, without the permission bits of MASK and without an ACL
private_path() {
  "$PY" -I -B -c 'import os,stat,sys
s = os.lstat(sys.argv[1])
sys.exit(stat.S_ISLNK(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & int(sys.argv[2], 8) != 0)' "$1" "$2" 2>/dev/null || return 1
  [ "$(uname)" != "Darwin" ] || [ "$(/bin/ls -lde "$1" | wc -l | tr -d ' ')" = "1" ]
}

# inside_git FOLDER  -> 0 if the folder or any folder above it is a Git repository
inside_git() {
  local d
  d="$(cd "$1" && pwd -P)" || return 0
  while :; do
    if [ -e "$d/.git" ] || [ -L "$d/.git" ] || { [ -f "$d/HEAD" ] && [ -d "$d/objects" ] && [ -d "$d/refs" ]; }; then return 0; fi
    [ "$d" != "/" ] || return 1
    d="$(dirname "$d")"
  done
}

# backup_home  -> sets BACKUPS, the only folder for backups and the rehearsal record; dies if it is unsafe
backup_home() {
  case "${HOME:-}" in /?*) ;; *) die "HOME must be an absolute path";; esac
  BACKUPS="$HOME/retailer-intelligence-backups"
  [ ! -L "$BACKUPS" ] && mkdir -p "$BACKUPS" && BACKUPS="$(cd "$BACKUPS" && pwd -P)" || die "cannot use $BACKUPS"
  ! inside_git "$BACKUPS" || die "$BACKUPS is inside a Git repository; backups must stay outside"
  private_path "$BACKUPS" 022 || die "$BACKUPS can be changed by others"
}

REHEARSAL_NAME="rehearsal-$NEW.txt"

# no_open_attempt  -> dies if an earlier installation of $NEW was started and is not known to have failed.
# The file is written before the first step, so it is also there after a crash or a power cut.
no_open_attempt() {
  [ -n "$ATTEMPT_NAME" ] || return 0
  [ ! -e "$BACKUPS/$ATTEMPT_NAME" ] && [ ! -L "$BACKUPS/$ATTEMPT_NAME" ] \
    || die "an installation of $NEW was already started (see $BACKUPS/$ATTEMPT_NAME). Do not retry. Run only status-$SUF and have its result reviewed"
}

# rehearsal_facts  -> what a rehearsal is valid for: this server, these definitions, these exact files
rehearsal_facts() {
  local files runner
  files="$({ trusted_files | cut -d '|' -f 2,3; echo "$PIN_BODY"; } | shasum -a 256 | awk '{print $1}')" || return 1
  runner="$(sha256_of "$HERE/run_tests.sh")" || return 1
  printf 'project %s\nserver %s\ndefinitions %s\nfiles %s\nrunner %s\n' "$EXPECTED_REF" "$EXPECTED_SYSID" "$BASE_CATALOG" "$files" "$runner"
}

# require_rehearsal BACKUP_FOLDER  -> dies unless rehearse-$SUF passed for the same facts, before that backup started
require_rehearsal() {
  local record="$BACKUPS/$REHEARSAL_NAME" passed started
  [ -f "$record" ] && private_path "$record" 077 || die "no passed rehearsal is recorded; run rehearse-$SUF, then backup-$SUF"
  passed="$(sed -n 's/^passed \([0-9]\{10\}\)$/\1/p' "$record")"
  [ -n "$passed" ] && [ "$(grep -v '^passed ' "$record")" = "$(rehearsal_facts)" ] \
    || die "the recorded rehearsal was for other files or definitions; run rehearse-$SUF, then backup-$SUF"
  started="$(sed -n 's/^started \([0-9]\{10\}\)$/\1/p' "$1/VERIFIED.txt")"
  [ "$started" -ge "$passed" ] || die "the backup is older than the last passed rehearsal; run backup-$SUF again"
  echo "Rehearsal accepted: it passed before this backup, with the same files and definitions"
}

# check_archive FOLDER  -> 0 only if the dump can be read to its end and holds the migrations before $NEW without $NEW
check_archive() {
  local restore dump="$1/$DUMP_NAME" list="$1/archive-list.txt" name n
  restore="$(dirname "$PSQL")/pg_restore"
  [ -f "$dump" ] && [ ! -L "$dump" ] && [ -s "$dump" ] || { echo "the archive is missing or empty" >&2; return 1; }
  "$restore" --file=/dev/null "$dump" || { echo "the archive cannot be read in full" >&2; return 1; }
  "$restore" --list "$dump" > "$list" || { echo "the archive cannot be listed" >&2; return 1; }
  for name in 'TABLE public products' 'TABLE DATA public products' 'TABLE DATA public businesses' 'TABLE DATA public sales' \
              'TABLE DATA public inventory_movements' 'TABLE DATA public product_cost_changes' 'TABLE DATA public stock_receipts' \
              'TABLE DATA auth users' 'FUNCTION public adjust_inventory_stock_v2(' 'FUNCTION public record_stock_receipt('; do
    n="$(grep -c -F " $name" "$list")"
    [ "$n" -ge 1 ] || { echo "the archive does not contain: $name" >&2; return 1; }
  done
  if [ "$WITH_017" = "1" ]; then
    for name in 'TABLE DATA public product_recipes' 'TABLE DATA public production_runs' 'TABLE DATA public production_run_materials' \
                'TABLE DATA public production_reversals' 'FUNCTION public record_production(' 'FUNCTION public reverse_production('; do
      grep -q -F " $name" "$list" || { echo "the archive does not contain: $name" >&2; return 1; }
    done
    if [ "$WITH_018" = "1" ]; then
      for name in 'TABLE DATA public production_run_wastage' 'FUNCTION public record_production_v2('; do
        grep -q -F " $name" "$list" || { echo "the archive does not contain: $name" >&2; return 1; }
      done
      if [ "$WITH_019" = "1" ]; then
        for name in 'TABLE DATA public production_corrections' 'TABLE DATA public production_correction_materials' 'FUNCTION public correct_production('; do
          grep -q -F " $name" "$list" || { echo "the archive does not contain: $name" >&2; return 1; }
        done
        if grep -E ' (TABLE|TABLE DATA|VIEW|FUNCTION) public (_stage10_|business_staff_counters|employee|attendance_|payroll_|salary_payment|staff_expenses|business_expense_refunds|reimbursement_payment|v_payroll_|get_report_watermark|production_report_|number_production_event|get_production_cost_breakdown)' "$list" >&2; then
          echo "the archive already contains objects of 005 to 012 or 019" >&2; return 1
        fi
      elif grep -E ' (TABLE|TABLE DATA|FUNCTION) public (production_correction|correct_production)' "$list" >&2; then
        echo "the archive already contains objects of 018" >&2; return 1
      fi
    elif grep -E ' (TABLE|TABLE DATA|FUNCTION) public (production_run_wastage|record_production_v2)' "$list" >&2; then
      echo "the archive already contains objects of 017" >&2; return 1
    fi
  elif grep -E ' (TABLE|TABLE DATA|FUNCTION) public (product_recipes|product_recipe_materials|production_|record_production|reverse_production|save_product_recipe)' "$list" >&2; then
    echo "the archive already contains objects of 016" >&2; return 1
  fi
}
DUMP_NAME="ri-stage9-test-before-$NEW.dump"

# backup_facts FOLDER  -> the lines that backup-$SUF writes and install-$SUF compares
backup_facts() {
  local sum
  sum="$(sha256_of "$1/$DUMP_NAME")" || return 1
  printf 'project %s\nserver %s\ndefinitions %s\nsha256 %s\n' "$EXPECTED_REF" "$EXPECTED_SYSID" "$BASE_CATALOG" "$sum"
}

# require_backup FOLDER  -> dies unless backup-$SUF completed there recently and the file is unchanged
require_backup() {
  local folder="$1" started now
  case "$folder" in /*) ;; *) die "the backup folder must be an absolute path";; esac
  [ ! -L "$folder" ] && [ -d "$folder" ] || die "the backup folder does not exist"
  folder="$(cd "$folder" && pwd -P)" || die "the backup folder cannot be opened"
  ! inside_git "$folder" || die "the backup folder is inside a Git repository"
  [ "$(dirname "$folder")" = "$BACKUPS" ] || die "the backup folder must be directly inside $BACKUPS"
  private_path "$folder" 077 || die "the backup folder is not private (it needs mode 700, your ownership and no access list)"
  [ ! -L "$folder/VERIFIED.txt" ] && [ -f "$folder/VERIFIED.txt" ] || die "the backup is not verified (VERIFIED.txt is missing); run backup-$SUF"
  private_path "$folder/VERIFIED.txt" 077 && private_path "$folder/$DUMP_NAME" 077 || die "the backup files are not private"
  started="$(sed -n 's/^started \([0-9]\{10\}\)$/\1/p' "$folder/VERIFIED.txt")"
  now="$(date +%s)"
  [ -n "$started" ] && [ "$now" -ge "$started" ] && [ $((now - started)) -le "$BACKUP_MAX_AGE" ] \
    || die "the backup is older than $((BACKUP_MAX_AGE / 60)) minutes; run backup-$SUF again"
  # The line "kept" (019 only) is compared with the database later, by same_as_backup.
  [ "$(grep -v -e '^started ' -e '^kept ' "$folder/VERIFIED.txt")" = "$(backup_facts "$folder")" ] \
    || die "the backup file does not match its VERIFIED.txt; run backup-$SUF again"
  check_archive "$folder" || die "the backup cannot be used; run backup-$SUF again"
  echo "Backup accepted: $folder (started $(((now - started) / 60)) minutes ago)"
}

# same_as_backup FOLDER  -> dies unless the older definitions and rows are still those of the backup
same_as_backup() {
  [ "$WITH_019" = "1" ] || return 0
  [ "$(sed -n 's/^kept //p' "$1/VERIFIED.txt")" = "$START_KEPT" ] \
    || die "a definition or a row changed after the backup; nothing was changed. Run backup-$SUF again"
  echo "The definitions and rows are still those of the backup"
}

on_exit() {
  local rc=$?
  trap - EXIT INT TERM HUP
  if [ "$RT_ARMED" = "1" ]; then
    if clean_after final; then
      echo "Residue: none (013 to 015 are still $START_STATE)"
    else
      echo "The final check did NOT confirm a clean database; see $LOGDIR/final.*.log" >&2
      rc=4
    fi
  fi
  exit "$rc"
}

report() {
  printf '%-6s %-34s %s\n' "$RESULT" "$1" "$2" | tee -a "$LOGDIR/summary.txt"
}

# run_one FILE  -> sets RESULT to PASS, SKIP, FAIL, ERROR or GUARD
run_one() {
  local stem log rc state n
  stem="$(basename "$1" .sql)"
  log="$LOGDIR/$stem.log"
  if [[ "$stem" == M* ]] && [ "$START_STATE" != "absent" ]; then
    RESULT="SKIP"
    report "$stem" "needs a database without 013"
    return
  fi
  local -a files=("$SNAP/preamble.sql")
  if [ "$PROFILE" = "3a" ] && [ "$START_STATE" = "absent" ]; then
    files+=("$SNAP/rollback_ddl_gate.sql")
  elif [ "$PROFILE" = "combined" ] && [ "$START_STATE" = "only3a" ]; then
    files+=("$SNAP/rollback_ddl_gate_3b.sql")
  elif [ "$PROFILE" = "3c" ] && [ "$START_STATE" = "installed" ]; then
    files+=("$SNAP/rollback_ddl_gate_3c.sql")
  elif [ "$WITH_017" = "1" ] && [ "$START_STATE" = "installed3c" ]; then
    files+=("$SNAP/rollback_ddl_gate_017.sql")
  elif [ "$WITH_018" = "1" ] && [ "$START_STATE" = "installed017" ]; then
    files+=("$SNAP/rollback_ddl_gate_018.sql")
  elif [ "$WITH_019" = "1" ] && [ "$START_STATE" = "installed018" ]; then
    files+=("$SNAP/rollback_ddl_gate_019.sql")
    for n in 005 006 007 008 009 010 011 012; do files+=("$SNAP/migration_${n}_body.sql"); done
  fi
  files+=("$SNAP/fixtures.sql")
  [[ "$stem" == M* ]] && files+=("$SNAP/before_013.sql")
  [ "$START_STATE" = "absent" ] && files+=("$SNAP/migration_013_body.sql" "$SNAP/migration_014_body.sql")
  if [ "$PROFILE" = "combined" ] && [ "$START_STATE" != "installed" ]; then files+=("$SNAP/migration_015_body.sql"); fi
  if [ "$PROFILE" = "3c" ] && [ "$START_STATE" = "installed" ]; then files+=("$SNAP/migration_016_body.sql"); fi
  if [ "$WITH_017" = "1" ] && [ "$START_STATE" = "installed3c" ]; then files+=("$SNAP/migration_017_body.sql"); fi
  if [ "$WITH_018" = "1" ] && [ "$START_STATE" = "installed017" ]; then files+=("$SNAP/migration_018_body.sql"); fi
  if [ "$WITH_019" = "1" ] && [ "$START_STATE" = "installed018" ]; then files+=("$SNAP/migration_019_body.sql"); fi
  psql_to_log "$log" "${files[@]}" "$1" "$SNAP/epilogue.sql"
  rc=$?
  state="$(grep -o 'ERROR:  [0-9A-Z]\{5\}' "$log" | head -1 | awk '{print $2}')"
  if ! clean_after "$stem" || [ "$rc" -eq 99 ] || grep -q -e 'rt_trip_fk' -e 'ERROR:  RTGRD' "$log"; then
    RESULT="GUARD"
  elif [ "$rc" -eq 0 ] && grep -q "PASS FILE $stem\$" "$log" && grep -q 'RT_IDENTITY_OK' "$log" \
       && grep -q 'RT_PREAMBLE_OK' "$log" && grep -q 'RT_EPILOGUE_OK' "$log"; then
    RESULT="PASS"
  elif [ "$state" = "P0004" ]; then
    RESULT="FAIL"
  else
    RESULT="ERROR"
  fi
  report "$stem" "rc=$rc sqlstate=${state:--}"
}

# run_refusal NAME MESSAGE FILE...  -> the last migration must refuse with MESSAGE
run_refusal() {
  local name="$1" message="$2" rc; shift 2
  local -a files=("$SNAP/preamble.sql")
  if [ "$PROFILE" = "3a" ] && [ "$START_STATE" = "absent" ]; then
    files+=("$SNAP/rollback_ddl_gate.sql")
  elif [ "$PROFILE" = "combined" ] && [ "$START_STATE" = "only3a" ]; then
    local candidate
    for candidate in "$@"; do
      if [ "$candidate" = "$SNAP/migration_015_body.sql" ]; then
        files+=("$SNAP/rollback_ddl_gate_3b.sql")
        break
      fi
    done
  fi
  psql_to_log "$LOGDIR/$name.log" "${files[@]}" "$@" "$SNAP/epilogue.sql"
  rc=$?
  if ! clean_after "$name" || grep -q -e 'rt_trip_fk' -e 'ERROR:  RTGRD' "$LOGDIR/$name.log"; then
    RESULT="GUARD"
  elif [ "$rc" -eq 3 ] && grep -q -F "ERROR:  P0001: $message" "$LOGDIR/$name.log"; then
    RESULT="PASS"
  else
    RESULT="FAIL"
  fi
  report "$name" "rc=$rc"
}

# run_tamper  -> T01 must fail after four wrong changes, and name exactly those four
run_tamper() {
  local name="R08_attestation_finds_changes" rc expected actual
  local log="$LOGDIR/$name.log"
  local -a files=("$SNAP/preamble.sql")
  if [ "$PROFILE" = "3a" ] && [ "$START_STATE" = "absent" ]; then
    files+=("$SNAP/rollback_ddl_gate.sql")
  fi
  [ "$START_STATE" = "absent" ] && files+=("$SNAP/migration_013_body.sql" "$SNAP/migration_014_body.sql")
  psql_to_log "$log" "${files[@]}" "$SNAP/attestation_tamper.sql" "$SNAP/tests/T01_attestation.sql" "$SNAP/epilogue.sql"
  rc=$?
  expected="$(printf '%s\n' \
    'ATTEST DIFFERENT function check_import_movement_batch() (source)' \
    'ATTEST DIFFERENT trigger products.trg_track_product_cost_revision (definition)' \
    'ATTEST UNEXPECTED column reorder_queue_items.note (privileges)' \
    'ATTEST MISSING index product_cost_changes.idx_product_cost_changes_source (definition)' | LC_ALL=C sort)"
  actual="$(sed -n 's/.*NOTICE:  00000: \(ATTEST .*\)$/\1/p' "$log" | LC_ALL=C sort)"
  if ! clean_after "$name" || [ "$rc" -eq 99 ] || grep -q -e 'rt_trip_fk' -e 'ERROR:  RTGRD' "$log"; then
    RESULT="GUARD"
  elif [ "$rc" -eq 3 ] && [ "$actual" = "$expected" ] \
       && grep -q 'RT_IDENTITY_OK' "$log" && grep -q 'RT_PREAMBLE_OK' "$log" \
       && grep -q 'RT_TAMPER_OK' "$log" \
       && grep -q -F 'ERROR:  P0004: ATTEST the installed schema differs from migrations 013 and 014 in 4 place(s)' "$log" \
       && ! grep -q -e 'PASS FILE T01_attestation' -e 'RT_EPILOGUE_OK' "$log"; then
    RESULT="PASS"
  else
    RESULT="FAIL"
  fi
  report "$name" "rc=$rc"
}

# Stops the whole run unless RESULT is PASS or SKIP.
require_pass() {
  total=$((total + 1))
  case "$RESULT" in
    PASS) passed=$((passed + 1));;
    SKIP) skipped=$((skipped + 1));;
    GUARD) echo "A guard fired, or the database was not confirmed clean. Stopping." >&2; exit 4;;
    *) echo "Stopping after the first test that did not pass." >&2; exit 1;;
  esac
}

case "${1:-}" in
  check|check-3a|check-3c|check-regress-3c|check-017|check-regress-017|check-018|check-regress-018|check-019|check-regress-019)
    verify_trusted
    expand_tests "*"
    static_check "$STAGE9" "$STAGE9/lib/fixtures.sql" "$HERE/support/before_013.sql" "$HERE/support/change_cost.sql" "${TEST_FILES[@]}"
    if [ "$PROFILE" = "3a" ]; then
      "$PY" -I -B "$HERE/support/attestation.py" "$MIGRATION_013" "$MIGRATION_014" "$MIGRATION_002" >/dev/null \
        || die "the schema attestation cannot be written from the migrations"
    else
      "$PY" -I -B "$HERE/support/attestation_3b.py" "$MIGRATION_013" "$MIGRATION_014" "$MIGRATION_015" "$MIGRATION_002" "$MIGRATION_004" >/dev/null \
        || die "the attestation of install-3b cannot be written from the migrations"
    fi
    if [ "$PROFILE" = "3c" ]; then
      "$PY" -I -B "$HERE/support/attestation_3c.py" "$MIGRATION_013" "$MIGRATION_014" "$MIGRATION_015" "$MIGRATION_016" "$MIGRATION_002" "$MIGRATION_004" >/dev/null \
        || die "the attestation of install-3c cannot be written from the migrations"
    fi
    if [ "$WITH_017" = "1" ]; then
      "$PY" -I -B "$HERE/support/attestation_017.py" "$MIGRATION_013" "$MIGRATION_014" "$MIGRATION_015" "$MIGRATION_016" "$MIGRATION_017" "$MIGRATION_002" "$MIGRATION_004" >/dev/null \
        || die "the attestation of install-017 cannot be written from the migrations"
    fi
    if [ "$WITH_018" = "1" ]; then
      "$PY" -I -B "$HERE/support/attestation_018.py" "$MIGRATION_013" "$MIGRATION_014" "$MIGRATION_015" "$MIGRATION_016" "$MIGRATION_017" "$MIGRATION_018" "$MIGRATION_002" "$MIGRATION_004" >/dev/null \
        || die "the attestation of install-018 cannot be written from the migrations"
    fi
    if [ "$WITH_019" = "1" ]; then
      sources=()
      while IFS='|' read -r n file pin; do sources+=("$REPO_SUPABASE/migrations/$file"); done <<< "$STAGE10_MIGRATIONS"
      "$PY" -I -B "$HERE/support/attestation_019.py" "${sources[@]}" "$MIGRATION_019" >/dev/null \
        || die "the attestation of install-019 cannot be written from the migrations"
    fi
    echo "Local check passed: pins match and ${#TEST_FILES[@]} test files are accepted. No database was contacted."
    ;;

  selftest)
    [ -f "$HERE/selftest/runner_selftests.sh" ] || die "selftest/runner_selftests.sh is missing"
    exec /bin/bash "$HERE/selftest/runner_selftests.sh"
    ;;

  guard-check)
    verify_trusted
    read_identity
    connection_guard
    echo "Connection settings accepted for $PGHOST (identity pin $SYSID). No connection was made."
    ;;

  status-3a|install-3a)
    if [ "$1" = "install-3a" ]; then
      [ "$#" -eq 2 ] && [ "$2" = "--i-accept-permanent-install" ] \
        || die "install-3a needs --i-accept-permanent-install; it cannot be undone"
    fi
    verify_trusted
    read_identity
    connection_guard
    snapshot
    START_STATE="$(read_state "$LOGDIR/start.state.log")" || die "cannot confirm the test project or read its state; see $LOGDIR/start.state.log"
    echo "Test project confirmed (server identity $SYSID). Migration state: $START_STATE"
    [ "$1" = "status-3a" ] && exit 0
    [ "$START_STATE" = "absent" ] || die "install-3a needs the state absent; nothing was changed"
    psql_to_log "$LOGDIR/install.log" --single-transaction "$SNAP/install_gate.sql" \
      "$SNAP/migration_013_body.sql" "$SNAP/migration_014_body.sql" \
      "$SNAP/tests/T01_attestation.sql" "$SNAP/install_finish.sql"
    rc=$?
    START_STATE="$(read_state "$LOGDIR/end.state.log")" || START_STATE="unknown"
    if [ "$rc" -eq 0 ] && grep -q 'RT_INSTALL_GATE_OK' "$LOGDIR/install.log" \
       && grep -q 'PASS FILE T01_attestation' "$LOGDIR/install.log" \
       && grep -q 'RT_INSTALL_FINISH_OK' "$LOGDIR/install.log" && [ "$START_STATE" = "only3a" ]; then
      echo "Installed 013 and 014 permanently. Next: run-3a, which compares the installed definitions."
      exit 0
    fi
    echo "NOT installed as expected (psql $rc, state now: $START_STATE); see $LOGDIR/install.log. Do not retry until the state is reconciled." >&2
    exit 1
    ;;

  status-3c|status-017|status-018|status-019)
    [ "$#" -eq 1 ] || die "$1 takes no options"
    prepare_3c "$1"
    ;;

  backup-3c|backup-017|backup-018|backup-019)
    [ "$#" -eq 1 ] || die "$1 takes no options"
    case "${PGSSLROOTCERT:-}${PGPASSFILE:-}${HOME:-}" in *[\'\\]*) die "a path contains a quote or a backslash";; esac
    for f in pg_dump pg_restore; do [ -x "$(dirname "$PSQL")/$f" ] || die "$f not found next to $PSQL"; done
    backup_home
    no_open_attempt
    prepare_3c "$1"
    # pg_dump gets every setting by name and an empty environment.
    started="$(date +%s)"
    BACKUP="$BACKUPS/ri-stage9-test-pre-stage$SUF-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir -m 700 "$BACKUP" || die "cannot create $BACKUP"
    private_path "$BACKUP" 077 || die "$BACKUP is not private"
    echo "== Writing $BACKUP (this can take a few minutes)"
    /usr/bin/env -i "$(dirname "$PSQL")/pg_dump" \
      --dbname="host=$DIRECT_HOST port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='$PGSSLROOTCERT' passfile='$PGPASSFILE' gssencmode=disable connect_timeout=15 application_name=ri-pre-stage$SUF-backup" \
      --format=custom --encoding=UTF8 --verbose --no-password --lock-wait-timeout=10s \
      --file="$BACKUP/$DUMP_NAME.partial" 2> "$BACKUP/pg_dump.log" </dev/null
    rc=$?
    problem=""
    if [ "$rc" -ne 0 ]; then problem="pg_dump ended with $rc"
    elif [ ! -s "$BACKUP/pg_dump.log" ] || grep -q -E '^pg_dump: (warning|error):' "$BACKUP/pg_dump.log"; then problem="pg_dump reported a warning or an error"
    elif [ "$(read_state "$LOGDIR/end.state.log")" != "$BEFORE" ] \
         || [ "$(read_catalog "$LOGDIR/end.catalog.log")" != "$START_CATALOG" ]; then problem="the database changed during the backup, or could not be read again"
    elif [ "$WITH_019" = "1" ] && [ "$(read_kept "$LOGDIR/end.kept.log")" != "$START_KEPT" ]; then problem="a definition or a row changed during the backup, or could not be read again"
    elif ! mv -n "$BACKUP/$DUMP_NAME.partial" "$BACKUP/$DUMP_NAME" || ! check_archive "$BACKUP"; then problem="the archive did not pass its checks"
    elif ! facts="$(backup_facts "$BACKUP")" || ! printf 'started %s\n%s\n' "$started" "$facts" > "$BACKUP/VERIFIED.txt" \
         || { [ "$WITH_019" = "1" ] && ! echo "kept $START_KEPT" >> "$BACKUP/VERIFIED.txt"; }; then problem="the result could not be written"
    fi
    if [ -n "$problem" ]; then
      echo "BACKUP NOT COMPLETE: $problem. Do not use it and do not install. See $BACKUP/pg_dump.log and $LOGDIR." >&2
      exit 1
    fi
    chmod a-w "$BACKUP/$DUMP_NAME" "$BACKUP/VERIFIED.txt"
    cat "$BACKUP/VERIFIED.txt"
    echo "BACKUP VERIFIED: $BACKUP"
    echo "It can be used by install-$SUF for $((BACKUP_MAX_AGE / 60)) minutes. A restore has not been tested."
    ;;

  install-3b|install-3c|install-017|install-018|install-019)
    if [ "$1" = "install-3b" ]; then
      [ "$#" -eq 2 ] && [ "$2" = "--i-accept-permanent-install" ] \
        || die "install-3b needs --i-accept-permanent-install; it cannot be undone"
      prepare_3b install-3b
    else
      [ "$#" -eq 3 ] && [ "$2" = "--i-accept-permanent-install" ] \
        || die "$1 needs --i-accept-permanent-install and the folder of a fresh backup-$SUF; it cannot be undone"
      verify_trusted
      backup_home
      no_open_attempt
      require_backup "$3"
      require_rehearsal "$3"
      prepare_3c "$1"
      same_as_backup "$3"
    fi
    # From here an interruption must not end the runner: it still reads the state once and
    # says what is known. It never starts the installation again.
    interrupted=0
    trap 'interrupted=1' INT TERM HUP
    attempt=""
    if [ "$1" != "install-3b" ] && [ -n "$ATTEMPT_NAME" ]; then
      attempt="$BACKUPS/$ATTEMPT_NAME"
      # noclobber: fails if the file exists, so that two installations cannot start together.
      ( set -C; printf 'started %s\nlogs %s\n' "$(date +%s)" "$LOGDIR" > "$attempt" ) 2>/dev/null \
        || die "cannot record the start in $attempt; nothing was changed"
    fi
    psql_to_log "$LOGDIR/install.log" --single-transaction "${STEPS[@]}"
    rc=$?
    END_STATE="$(read_state "$LOGDIR/end.state.log")" || END_STATE="unknown"
    note=""; [ "$interrupted" = "0" ] || note=" (the command was interrupted)"
    if [ "$rc" -eq 0 ] && steps_completed "$LOGDIR/install.log" && [ "$END_STATE" = "$AFTER" ]; then
      result="Installed $WHAT permanently$note; the installed definitions match $RANGE. Next: $NEXT, which tests the installed schema."
      if [ "$WITH_019" = "1" ]; then
        # A last look from outside, after the COMMIT. The transaction itself made the same comparison.
        END_CATALOG="$(read_catalog "$LOGDIR/end.catalog.log")" || END_CATALOG=""
        END_KEPT="$(read_kept "$LOGDIR/end.kept.log")" || END_KEPT=""
        if [ -z "$END_CATALOG" ] || [ "$END_KEPT" != "$START_KEPT" ]; then
          result="INSTALLED, BUT THE LAST CHECK DID NOT PASS — DO NOT RETRY. $WHAT are installed$note. After the COMMIT the older definitions and rows could not be read, or are not those from before (before: $START_KEPT, now: ${END_KEPT:-unknown}). Somebody else may have used the test project. See $LOGDIR and run only status-$SUF."
          echo "$result" >> "$attempt"; echo "$result" > "$LOGDIR/summary.txt"; echo "$result" >&2
          exit 1
        fi
        result="$result Definitions now: $END_CATALOG. All older definitions and rows are unchanged ($END_KEPT)."
      fi
      echo "$result" > "$LOGDIR/summary.txt"; echo "$result"
      [ -z "$attempt" ] || echo "$result" >> "$attempt"
      exit 0
    fi
    if install_failed "$LOGDIR/install.log" "$rc" && [ "$END_STATE" = "$BEFORE" ]; then
      result="$WHAT $WAS NOT installed (psql $rc)$note: PostgreSQL reported an error and rolled back; the state is still $BEFORE. See $LOGDIR/install.log before trying again."
      [ -z "$attempt" ] || rm -f "$attempt"
    else
      result="NOT CONFIRMED — DO NOT RETRY. The result is NOT confirmed (psql $rc, state now: $END_STATE)$note; see $LOGDIR/install.log. The server may still finish or undo the installation. Do not retry until the state is reconciled."
      [ -z "$attempt" ] || echo "$result" >> "$attempt"
    fi
    echo "$result" > "$LOGDIR/summary.txt"; echo "$result" >&2
    exit 1
    ;;

  rehearse-3b|rehearse-3c|rehearse-017|rehearse-018|rehearse-019)
    [ "$#" -eq 1 ] || die "$1 takes no options; it never installs anything"
    echo "== REHEARSAL ONLY: migration $([ "$1" = rehearse-3b ] && echo 015 || echo "$WHAT") will be rolled back, whatever happens"
    if [ "$1" = "rehearse-3b" ]; then prepare_3b "$1"; else backup_home; no_open_attempt; prepare_3c "$1"; fi
    CATALOG="$(read_catalog "$LOGDIR/start.catalog.log")" \
      || die "cannot read the definitions before the rehearsal; nothing was executed. See $LOGDIR/start.catalog.log"
    # Interrupted: on_exit still checks the state and the residue.
    trap on_exit EXIT
    trap 'echo "REHEARSAL INTERRUPTED: no result. '"$WHAT $WAS"' not installed by this command." >&2; exit 130' INT TERM HUP
    # A new attempt replaces the record of the last one, also when it fails.
    [ "$STAGE" = "3B" ] || rm -f "$BACKUPS/$REHEARSAL_NAME" || die "cannot remove the old rehearsal record; nothing was executed"
    RT_ARMED=1
    # No --single-transaction here: with it, psql itself would send a COMMIT.
    psql_to_log "$LOGDIR/rehearsal.log" "$SNAP/preamble.sql" "${STEPS[@]}" "$SNAP/epilogue.sql"
    rc=$?
    log="$LOGDIR/rehearsal.log"
    unchanged=0
    if clean_after rehearsal && [ "$(read_catalog "$LOGDIR/rehearsal.catalog.log")" = "$CATALOG" ]; then unchanged=1; fi
    if [ "$WITH_019" = "1" ] && [ "$(read_kept "$LOGDIR/rehearsal.kept.log")" != "$START_KEPT" ]; then unchanged=0; fi
    RT_ARMED=0
    sqlstate="$(grep -o 'ERROR:  [0-9A-Z]\{5\}' "$log" | head -1 | awk '{print $2}')"
    if [ "$unchanged" != "1" ]; then
      result="REHEARSAL NOT CONFIRMED (psql $rc): a read-only check did not show an unchanged database. Do not retry and do not install; first find out the actual state. See $LOGDIR."
      code=4
    elif grep -q 'rt_trip_fk' "$log"; then
      result="REHEARSAL STOPPED BY A GUARD: something tried to COMMIT and was refused. The database is unchanged. Do not retry and do not install. See $log."
      code=4
    elif [ "$rc" -eq 0 ] && [ -z "$sqlstate" ] && steps_completed "$log" \
         && grep -q 'RT_IDENTITY_OK$' "$log" && grep -q 'RT_PREAMBLE_OK' "$log" && grep -q 'RT_EPILOGUE_OK$' "$log"; then
      result="REHEARSAL PASSED and rolled back. NOTHING WAS INSTALLED: $([ "$WITH_019" = 1 ] && echo "$WHAT are" || echo "$NEW is") still absent and the database is unchanged."
      code=0
    elif [ "$rc" -eq 3 ] && [ -n "$sqlstate" ]; then
      result="REHEARSAL FAILED (sqlstate $sqlstate) and rolled back. Nothing was installed and the database is unchanged. Find the cause in $log first."
      code=1
    else
      result="REHEARSAL INCOMPLETE (psql $rc): the connection or a step ended without a clear answer. The database is unchanged now, but this is not a result. Do not retry until the cause is known. See $log."
      code=4
    fi
    if [ "$code" -eq 0 ] && [ "$STAGE" != "3B" ]; then
      if facts="$(rehearsal_facts)" && printf 'passed %s\n%s\n' "$(date +%s)" "$facts" > "$BACKUPS/$REHEARSAL_NAME"; then
        result="$result Recorded for install-$SUF."
      else
        rm -f "$BACKUPS/$REHEARSAL_NAME"
        result="$result It could NOT be recorded, so install-$SUF will refuse."
      fi
    fi
    if [ "$code" -eq 0 ]; then echo "$result" | tee "$LOGDIR/summary.txt"; else echo "$result" | tee "$LOGDIR/summary.txt" >&2; fi
    exit "$code"
    ;;

  run|run-3a|run-3c|regress-3c|run-017|regress-017|run-018|regress-018|run-019|regress-019)
    pattern="${2:-*}"
    verify_trusted
    expand_tests "$pattern"
    read_identity
    connection_guard
    snapshot "${TEST_FILES[@]}"
    SNAP_TESTS=()
    for f in "${TEST_FILES[@]}"; do SNAP_TESTS+=("$SNAP/tests/$(basename "$f")"); done
    static_check "$SNAP" "$SNAP/fixtures.sql" "$SNAP/before_013.sql" "$SNAP/change_cost.sql" "${SNAP_TESTS[@]}"

    START_STATE="$(read_state "$LOGDIR/start.state.log")" || die "cannot read the database state; see $LOGDIR/start.state.log"
    [ "$START_STATE" = "partial" ] && die "013 to 015 are only partly installed; refusing to test"
    if [ "$PROFILE" = "3a" ] && [ "$START_STATE" = "installed" ]; then
      die "Stage 3A-only profile refuses an installed migration 015; legacy receiving would be replaced"
    fi
    if [ "$PROFILE" = "3c" ]; then
      case "$START_STATE" in installed|installed3c|installed017|installed018|installed019) ;; *) die "$1 needs 013 to 015 installed; nothing was changed";; esac
      START_CATALOG="$(read_catalog "$LOGDIR/start.catalog.log")" \
        || die "cannot read the definitions before the tests; nothing was executed. See $LOGDIR/start.catalog.log"
    fi
    if [ "$WITH_019" = "1" ]; then
      case "$START_STATE" in installed018|installed019) ;; *) die "$1 needs 013 to 018 installed; nothing was changed";; esac
      [ "$START_STATE" = "installed019" ] || [ "$START_CATALOG" = "$EXPECTED_CATALOG_019" ] \
        || die "$1: the definitions are not the ones that 018 left behind ($EXPECTED_CATALOG_019); nothing was changed"
    elif [ "$WITH_018" = "1" ]; then
      case "$START_STATE" in installed017|installed018) ;; *) die "$1 needs 013 to 017 installed; nothing was changed";; esac
      [ "$START_STATE" = "installed018" ] || [ "$START_CATALOG" = "$EXPECTED_CATALOG_018" ] \
        || die "$1: the definitions are not the ones that 017 left behind ($EXPECTED_CATALOG_018); nothing was changed"
    elif [ "$WITH_017" = "1" ]; then
      [ "$START_STATE" != "installed" ] || die "$1 needs 013 to 016 installed; nothing was changed"
      [ "$START_STATE" = "installed017" ] || [ "$START_CATALOG" = "$EXPECTED_CATALOG_017" ] \
        || die "$1: the definitions are not the ones that 016 left behind ($EXPECTED_CATALOG_017); nothing was changed"
    fi
    echo "== Profile $PROFILE; migration state: $START_STATE"
    trap on_exit EXIT
    trap 'exit 130' INT TERM HUP
    RT_ARMED=1

    total=0; passed=0; skipped=0
    for f in "${SNAP_TESTS[@]}"; do
      run_one "$f"; require_pass
      # Right after T00: later results mean little if the definitions are different.
      if [ "$PROFILE" = "3a" ] && [ "$f" = "${SNAP_TESTS[0]}" ]; then
        run_one "$SNAP/tests/T01_attestation.sql"; require_pass
      fi
    done
    if [ "$pattern" = "*" ] && [ "$1" = "run-019" ] && [ "$START_STATE" = "installed018" ]; then
      run_refusal R09_019_without_012 '019: migration 012 must be applied first.' "$SNAP/migration_019_body.sql"
      require_pass
      STAGE10_BODIES=()
      for n in 005 006 007 008 009 010 011 012; do STAGE10_BODIES+=("$SNAP/migration_${n}_body.sql"); done
      run_refusal R10_019_twice '019: one or more Profit Report V2 objects already exist; refusing to re-apply.' \
        "$SNAP/rollback_ddl_gate_019.sql" "${STAGE10_BODIES[@]}" "$SNAP/migration_019_body.sql" "$SNAP/migration_019_body.sql"
      require_pass
    fi
    if [ "$pattern" = "*" ] && [ "$PROFILE" != "3c" ]; then
      if [ "$PROFILE" = "3a" ]; then run_tamper; require_pass; fi
      B013="$SNAP/migration_013_body.sql"; B014="$SNAP/migration_014_body.sql"; B015="$SNAP/migration_015_body.sql"
      EXISTS_014='014: one or more Phase 3A objects already exist; refusing to re-apply.'
      EXISTS_015='015: one or more Stage 3B objects already exist; refusing to re-apply.'
      if [ "$START_STATE" = "absent" ]; then
        run_refusal R01_013_twice '013: one or more Phase 3A columns already exist; refusing to re-apply.' "$B013" "$B013"
        require_pass
        run_refusal R02_014_twice "$EXISTS_014" "$B013" "$B014" "$B014"
        require_pass
        run_refusal R03_014_without_013 '014: migration 013 must be applied first.' "$B014"
        require_pass
        run_refusal R06_014_after_cost_change '014: costs changed since 013 without the audit schema; reconcile before proceeding.' \
          "$SNAP/fixtures.sql" "$B013" "$SNAP/change_cost.sql" "$B014"
        require_pass
        run_refusal R07_014_twice_after_cost_change "$EXISTS_014" \
          "$SNAP/fixtures.sql" "$B013" "$B014" "$SNAP/change_cost.sql" "$B014"
        require_pass
        if [ "$PROFILE" = "combined" ]; then
          run_refusal R04_015_twice "$EXISTS_015" "$B013" "$B014" "$B015" "$B015"
          require_pass
          run_refusal R05_015_without_014 '015: migrations 013 and 014 must be applied first.' "$B013" "$B015"
          require_pass
        fi
      else
        run_refusal R01_013_twice '013: one or more Phase 3A columns already exist; refusing to re-apply.' "$B013"
        require_pass
        run_refusal R02_014_twice "$EXISTS_014" "$B014"
        require_pass
        run_refusal R07_014_twice_after_cost_change "$EXISTS_014" "$SNAP/fixtures.sql" "$SNAP/change_cost.sql" "$B014"
        require_pass
        if [ "$PROFILE" = "combined" ]; then
          if [ "$START_STATE" = "installed" ]; then
            run_refusal R04_015_twice "$EXISTS_015" "$B015"
          else
            run_refusal R04_015_twice "$EXISTS_015" "$B015" "$B015"
          fi
          require_pass
        fi
      fi
    fi
    echo "== $passed passed, $skipped skipped, of $total. Summary: $LOGDIR/summary.txt"
    ;;

  *)
    usage
    ;;
esac
