-- =============================================================================
-- Ends every demo visitor session. Run before rollback_027.sql, after turning
-- "Allow anonymous sign-ins" OFF. Unlike cleanup_anonymous_users.sql it has no
-- age limit, and it includes visitors who started but never confirmed an email.
-- Deleting the user removes its sessions, refresh tokens and profile. An access
-- token already issued stays signed until it expires, but has no profile and
-- owns nothing. Real accounts are never anonymous and are not touched.
-- =============================================================================
BEGIN;

DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.businesses AS b
    JOIN auth.users AS u ON u.id = b.owner_user_id
    WHERE u.is_anonymous
  ) THEN
    RAISE EXCEPTION 'An anonymous user owns a business. Check it before removing anyone.';
  END IF;
END
$guard$;

WITH removed AS (
  DELETE FROM auth.users WHERE is_anonymous RETURNING id
)
SELECT pg_catalog.count(*) AS anonymous_users_removed FROM removed;

COMMIT;
