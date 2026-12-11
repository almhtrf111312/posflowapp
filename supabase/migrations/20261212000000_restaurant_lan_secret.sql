-- Restaurant LAN Secret (v1.5.319, additive-only migration, non-destructive).
-- Stores a per-store 256-bit random secret readable ONLY by the store owner and their active cashiers
-- via public.get_owner_id(auth.uid()). Preserves owner approval and main-device payment rules.
-- No ON DELETE CASCADE and no DROP statements.
-- Non-destructive rollback: supabase/live-snapshots/ROLLBACK_20261212000000_restaurant_lan_secret.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.restaurant_lan_keys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  lan_secret text NOT NULL CHECK (length(lan_secret) >= 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.restaurant_lan_keys ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'restaurant_lan_keys'
      AND policyname = 'restaurant_lan_keys_select_store_members'
  ) THEN
    CREATE POLICY "restaurant_lan_keys_select_store_members"
      ON public.restaurant_lan_keys
      FOR SELECT
      TO authenticated
      USING (user_id = public.get_owner_id((SELECT auth.uid())));
  END IF;
END
$$;

REVOKE ALL ON public.restaurant_lan_keys FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.restaurant_lan_keys FROM authenticated;
GRANT SELECT ON public.restaurant_lan_keys TO authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_restaurant_lan_secret()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  _owner uuid;
  _secret text;
BEGIN
  _owner := public.get_owner_id(auth.uid());
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: no active store owner' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.restaurant_lan_keys (user_id, lan_secret)
  VALUES (_owner, encode(extensions.gen_random_bytes(32), 'hex'))
  ON CONFLICT (user_id) DO NOTHING;

  SELECT lan_secret INTO _secret
  FROM public.restaurant_lan_keys
  WHERE user_id = _owner;

  RETURN _secret;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_restaurant_lan_secret() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_restaurant_lan_secret() TO authenticated;

-- Owner-only secret rotation (e.g. after revoking/deactivating a cashier)
CREATE OR REPLACE FUNCTION public.rotate_restaurant_lan_secret()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _owner uuid;
  _secret text;
BEGIN
  _owner := public.get_owner_id(_uid);
  IF _uid IS NULL OR _owner IS NULL OR _uid <> _owner THEN
    RAISE EXCEPTION 'Unauthorized: store owner only' USING ERRCODE = '42501';
  END IF;

  _secret := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.restaurant_lan_keys (user_id, lan_secret, updated_at)
  VALUES (_owner, _secret, now())
  ON CONFLICT (user_id)
  DO UPDATE SET lan_secret = EXCLUDED.lan_secret, updated_at = now();

  RETURN _secret;
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_restaurant_lan_secret() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_restaurant_lan_secret() TO authenticated;
