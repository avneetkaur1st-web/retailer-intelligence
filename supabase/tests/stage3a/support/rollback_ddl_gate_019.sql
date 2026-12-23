-- Migrations 005 to 012 and 019, rollback validation only, after identity/preamble and before
-- the migrations. All existing relations touched by their DDL are locked at their strongest needed
-- mode; NOWAIT fails the test rather than joining a lock-upgrade queue.
LOCK TABLE ONLY public.profiles IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.businesses IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.production_runs IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.production_corrections IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.production_reversals IN SHARE ROW EXCLUSIVE MODE NOWAIT;
