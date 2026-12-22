-- Stage 3A rollback validation only.
-- Execute inside the verified rollback transaction,
-- before fixtures or migration DDL.

LOCK TABLE ONLY public.profiles
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

LOCK TABLE ONLY public.businesses
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

LOCK TABLE ONLY public.reorder_queue_items
    IN ROW EXCLUSIVE MODE NOWAIT;

LOCK TABLE ONLY public.products
    IN ACCESS EXCLUSIVE MODE NOWAIT;

LOCK TABLE ONLY public.inventory_movements
    IN ACCESS EXCLUSIVE MODE NOWAIT;
