-- Non-destructive Rollback for 20261212000000_restaurant_lan_secret.sql
-- Keeps public.restaurant_lan_keys and all stored key rows intact and recoverable.
-- NO DROP and NO cascading delete.

REVOKE ALL ON FUNCTION public.rotate_restaurant_lan_secret() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_or_create_restaurant_lan_secret() FROM PUBLIC, anon, authenticated;
REVOKE SELECT ON public.restaurant_lan_keys FROM authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'restaurant_lan_keys'
      AND policyname = 'restaurant_lan_keys_select_store_members'
  ) THEN
    ALTER POLICY "restaurant_lan_keys_select_store_members"
      ON public.restaurant_lan_keys
      USING (false);
  END IF;
END
$$;
