-- Migration 018 rollback validation only, after identity/preamble and before fixtures.
-- All existing relations touched by 018 DDL are locked at their strongest needed
-- mode; NOWAIT fails the test rather than joining a lock-upgrade queue.
LOCK TABLE ONLY public.profiles IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.inventory_movements IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.product_cost_changes IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.production_runs IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.production_run_materials IN SHARE ROW EXCLUSIVE MODE NOWAIT;
