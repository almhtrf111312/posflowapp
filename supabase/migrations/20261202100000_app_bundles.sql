-- Live Update (web bundle OTA): registry of signed web bundles + public-read storage bucket.
-- Safe by design: the app verifies an Ed25519 signature AND a sha256 checksum before using any file,
-- so a public-read bucket cannot be used to push unsigned code. Writes happen only via the service role (CI)
-- or the Boss account.

CREATE TABLE IF NOT EXISTS public.app_bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version text NOT NULL UNIQUE,
  channel text NOT NULL DEFAULT 'beta' CHECK (channel IN ('beta','stable')),
  storage_path text NOT NULL,
  sha256 text NOT NULL,
  min_native_code integer NOT NULL,
  signature text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_bundles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read active bundles" ON public.app_bundles;
CREATE POLICY "read active bundles" ON public.app_bundles
  FOR SELECT TO authenticated USING (is_active);

DROP POLICY IF EXISTS "boss manages bundles" ON public.app_bundles;
CREATE POLICY "boss manages bundles" ON public.app_bundles
  FOR ALL TO authenticated
  USING (public.is_boss(auth.uid())) WITH CHECK (public.is_boss(auth.uid()));

-- Public-read bucket; only the service role can write (no INSERT/UPDATE/DELETE policies on storage.objects for it).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('app-bundles', 'app-bundles', true, 52428800, ARRAY['application/zip'])
ON CONFLICT (id) DO NOTHING;
