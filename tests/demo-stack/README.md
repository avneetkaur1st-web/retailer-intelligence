# Demo security tests (local stack only)

Needs a disposable local Supabase stack with anonymous sign-ins enabled and:

1. Stage 0 (profiles + auth triggers), then every file in `supabase/migrations`.
2. Accounts created through sign-up, password `local-test-pass-1`:
   `owner@demo.test` (retailer), `investor@demo.test` (investor),
   `normal@real.test` (retailer), `realinv@real.test` (investor).
3. `supabase/demo/seed_demo.sql` with the two demo addresses filled in.

The investor account and its address in the seed are optional. Without them,
set `RI_DEMO_INVESTOR=` (empty) for the tests and the rehearsal; both then check
that visitors see no investor requests.

```bash
RI_DEMO_STACK=1 RI_STACK_ANON_KEY=<local anon key> node --test tests/demo-stack/*.stack.test.ts
```

It writes test data and refuses any host other than 127.0.0.1.

## Release rehearsal

`rehearsal.ts` drives the whole sequence: 027, the seed and its refusals,
anonymous visitors, blocked writes, the security suite above, and rollback.
It needs an **empty** database with Stage 0 and every migration except 027
(leave out 024 too, to match the hosted project), and anonymous sign-ins on.

```bash
RI_STACK_ANON_KEY=<local anon key> node --test tests/demo-stack/rehearsal.ts
```
