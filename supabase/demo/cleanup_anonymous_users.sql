-- =============================================================================
-- Deletes demo visitors: anonymous users, older than 24 hours, that never added
-- an email or phone. Their profile rows go with them (ON DELETE CASCADE).
-- Demo data and real accounts are not touched. Run in the SQL Editor when
-- wanted; visitors still browsing are newer than the cut-off or simply get a
-- new session on their next click.
-- =============================================================================
BEGIN;

WITH removed AS (
  DELETE FROM auth.users
  WHERE is_anonymous
    AND COALESCE(email, '') = ''
    AND COALESCE(phone, '') = ''
    AND COALESCE(email_change, '') = ''
    AND COALESCE(phone_change, '') = ''
    AND created_at < pg_catalog.now() - interval '24 hours'
  RETURNING id
)
SELECT pg_catalog.count(*) AS anonymous_users_removed FROM removed;

COMMIT;
