-- Stage 3B rollback validation only, after identity/preamble and before fixtures.
-- All existing relations touched by 015 DDL are locked at their strongest
-- needed mode; NOWAIT fails the test rather than joining a lock-upgrade queue.
LOCK TABLE ONLY public.profiles IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.businesses IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.reorder_queue_items IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.products IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.inventory_movements IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.sale_items IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE ONLY public.product_cost_changes IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE public.v_products_with_aging IN ACCESS EXCLUSIVE MODE NOWAIT;
