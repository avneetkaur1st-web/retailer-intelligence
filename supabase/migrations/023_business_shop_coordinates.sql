-- =============================================================================
-- Migration 023: Persistent Shop Coordinates for Market Intelligence
-- =============================================================================
-- Adds nullable latitude/longitude columns to public.businesses for 20 km
-- India-wide competitor discovery, with pair-completeness and India bounds
-- constraints plus column-level UPDATE grant for authenticated owners.
-- Existing protect_business_columns() trigger and RLS policies are preserved
-- untouched.
-- =============================================================================

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS latitude numeric(9, 6),
  ADD COLUMN IF NOT EXISTS longitude numeric(9, 6);

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_coordinates_pair_check,
  ADD CONSTRAINT businesses_coordinates_pair_check
    CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL));

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_latitude_india_check,
  ADD CONSTRAINT businesses_latitude_india_check
    CHECK (latitude IS NULL OR (latitude >= 6.0 AND latitude <= 37.6));

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_longitude_india_check,
  ADD CONSTRAINT businesses_longitude_india_check
    CHECK (longitude IS NULL OR (longitude >= 68.0 AND longitude <= 97.6));

GRANT UPDATE (latitude, longitude) ON public.businesses TO authenticated;
