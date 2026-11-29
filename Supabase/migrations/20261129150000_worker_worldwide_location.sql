-- The Latter Day Church of Christ — worldwide worker address/location fields.
-- Additive and repeatable: preserves all existing worker records.
-- Apply after the existing initial schema migration.

alter table public.workers
  add column if not exists country text,
  add column if not exists state_or_region text,
  add column if not exists local_government text,
  add column if not exists town_or_village text,
  add column if not exists street_address text,
  add column if not exists postal_code text,
  add column if not exists latitude numeric(10,7),
  add column if not exists longitude numeric(10,7),
  add column if not exists location_label text,
  add column if not exists location_provider text,
  add column if not exists location_reference text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workers_location_latitude_check'
      AND conrelid = 'public.workers'::regclass
  ) THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_location_latitude_check
      CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workers_location_longitude_check'
      AND conrelid = 'public.workers'::regclass
  ) THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_location_longitude_check
      CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workers_location_coordinates_pair_check'
      AND conrelid = 'public.workers'::regclass
  ) THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_location_coordinates_pair_check
      CHECK ((latitude IS NULL) = (longitude IS NULL));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS workers_country_state_region_idx
  ON public.workers (country, state_or_region);

CREATE INDEX IF NOT EXISTS workers_location_coordinates_idx
  ON public.workers (latitude, longitude)
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

COMMENT ON COLUMN public.workers.local_government IS
  'Best available administrative district/county/local government from the selected place provider; verify where local boundaries differ.';
COMMENT ON COLUMN public.workers.location_label IS
  'Human-readable worldwide location selected by the worker during registration.';
COMMENT ON COLUMN public.workers.location_provider IS
  'Geocoding source used to resolve the selected address and coordinates.';
COMMENT ON COLUMN public.workers.location_reference IS
  'Optional external place reference returned by the geocoding provider.';
