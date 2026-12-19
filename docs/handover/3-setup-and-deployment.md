# 3. Setup, safety and deployment

## Run the app locally

You need Node.js (last checked with 26.8.1) and npm.

1. Install packages:

   ```bash
   npm install
   ```

2. Create a file called `.env.local` in the project root with these two names. Use your own
   development project's values, from Supabase under Project Settings > API:

   ```
   VITE_SUPABASE_URL=
   VITE_SUPABASE_ANON_KEY=
   ```

3. Start it:

   ```bash
   npm run dev
   ```

Before step 3, **check which project `.env.local` points to**. The original owner's copy may point to
the live project, so anything you save in the app would change real data.

Everything starting with `VITE_` is built into the public website. Never put a service-role key,
database password or AI key in such a variable.

### Offline checks

None of these contacts a database.

| Check | Command |
|---|---|
| Unit tests | `node --test 'tests/unit/*.test.ts'` |
| Types | `npx tsc -b` |
| Lint (2 known errors) | `npm run lint` |
| Types and production build | `npm run build` |
| Stage 10 SQL: checksums and safety rules | `./supabase/tests/stage10/run_tests.sh check` |
| Stage 10 runner's own guards | `./supabase/tests/stage10/run_tests.sh selftest` |
| Stage 10 lock models | `node --test supabase/tests/stage10/concurrency/*.test.ts` |
| Stage 9 SQL | `./supabase/tests/stage9/run_tests.sh check` |

`npm run build` reads `.env.local` and puts its two values into `dist/`. The `dist/` folder in this
project is an old build from 17 December, before the staff pages. Don't deploy or share it; build again.

## Database safety rules

| Project | Reference | Use |
|---|---|---|
| Live | `fsodvvnifhnnsdkblvhf` | Real data. **Never** test here. |
| Test (`ri-stage9-test`) | `wpqhaudrhvbulfejmvkk` | Isolated tests, with the owner's approval for each run |

- Never run `run_tests.sh run` or any SQL without the owner's approval. The runner refuses the live project.
- Never edit a migration that has been installed. Add a new numbered file.
- Migrations 002 to 012 have recorded checksums ([list](2-database.md#migration-order)). The Stage 10 runner
  refuses changed copies of 005 to 012.
- Never remove the `btree_gist` extension from the test project. It is installed there permanently.
- Never turn off RLS, the guard triggers or the append-only triggers to "fix" a record. Use a reversal,
  an adjustment or a void.
- Keep passwords and keys out of the project, chats and screenshots. The database password file must
  stay outside the project folder; the runner enforces this.
- Don't change the files in `supabase/tests/stage9` or `stage9-phase7`. Stage 10 depends on their checksums.

## Going live

Nothing below has been done for Stage 10.

### Before you start

- [ ] Git repository created. `.gitignore` covers `*.local` but **not** plain `.env`; add it first.
- [ ] Stage 0 script obtained from the owner, reviewed and stored with the migrations.
- [ ] The important untested items in [document 4](4-audit-and-evidence.md#not-tested) are tested on the test project.
- [ ] Live database state confirmed by the owner. Last recorded state (17-18 December 2026): Stage 0, 002 and 003
      installed; **004 not installed**. No later change is recorded, and it was not rechecked.
- [ ] Backup taken and a restore tried. The migrations have **no undo scripts**.

### Order

1. Install the missing migrations one at a time, in number order, as the `postgres` role. Each file is one
   transaction: it succeeds completely or changes nothing. Compare its checksum first and stop at any error.
2. 005 also installs the `btree_gist` extension in the `extensions` schema.
3. If the API doesn't see the new functions, reload its schema cache (`NOTIFY pgrst, 'reload schema';`).
4. Check with two test owners that each sees only their own records.
5. Build and release the app.

If the app is released first, staff pages say "Staff management is not set up in the database yet" and
checkout fails without 004.

### Supabase and hosting settings

- Supabase Auth: set the site URL, and allow `/auth/callback` and `/auth/reset-password` as redirect addresses.
- New users need a `role` (`retailer` or `investor`) in their sign-up data. The app sends it. Adding a user
  by hand in the dashboard without it fails.
- Supabase API: keep the maximum rows per request above your largest product count (issue 4 in
  [document 4](4-audit-and-evidence.md#known-issues)). Other lists read every page and don't depend on it.
- Hosting: send every path to `index.html`, or refreshing `/staff` gives a "not found" page.
- Set the two `VITE_` values in the hosting service, not in a committed file.
