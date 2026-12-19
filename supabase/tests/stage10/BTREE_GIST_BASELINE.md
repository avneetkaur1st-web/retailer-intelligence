# btree_gist permanent prerequisite baseline

Installed 2026-12-19 in the isolated test project only, with explicit user approval.
**Permanent: never drop it, and never include it in any Stage 10 teardown.**

| Item | Recorded value |
| --- | --- |
| Project ref / system identifier | `wpqhaudrhvbulfejmvkk` / `7719508020808222182` |
| Database | `postgres` |
| Statement | `CREATE EXTENSION btree_gist WITH SCHEMA extensions;` |
| Extension OID / version | `30279` / `1.7` |
| Schema | `extensions` |
| Extension owner | `supabase_admin` (not `postgres`) |
| Members | 264: 188 functions, 26 operator classes, 26 operator families, 12 types, 12 operators |
| Member owner | `supabase_admin` for all 264 |
| Member identity MD5 | `b999d2a98eac64ed8fdedf2723f0c986` |
| Function shape | all C, `$libdir/btree_gist`, none SECURITY DEFINER |
| Function ACL | `{=X/supabase_admin,supabase_admin=X/supabase_admin,postgres=X*/supabase_admin}` |
| Type ACL | NULL (PostgreSQL defaults) |
| UUID operator class | `extensions.gist_uuid_ops`, OID `30841`, GiST, default, member of the extension, equality `=(uuid,uuid)` at strategy 3 |

The member identity MD5 does not depend on OIDs. It hashes `type || ' ' || identity`
from `pg_identify_object` for every `deptype = 'e'` member, sorted with `COLLATE "C"`
and joined by newlines. OIDs are specific to this database and will differ elsewhere.

Before the commit, digests of 18 catalog categories were compared before and after the
install, excluding the extension's own objects. All were unchanged: schemas, relations,
functions, types, operators, operator classes, operator families, amop, amproc, casts,
column ACLs, policies, triggers, event triggers, default ACLs, other extensions, roles
and role memberships. Categories outside that list were not compared.

Migration 005 was not installed and no tests were run as part of this step.
