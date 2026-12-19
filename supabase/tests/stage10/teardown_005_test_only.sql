-- P3-3b.1 safety interlock. No standalone cleanup is authorized.
-- Only the offline ownership planner in concurrency/stage10Manifest.ts
-- describes removals. A future locked lifecycle needs separate review.
\set ON_ERROR_STOP on
DO $blocked$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'RTGRD',
    MESSAGE = 'Stage 10 standalone teardown disabled';
END
$blocked$;
