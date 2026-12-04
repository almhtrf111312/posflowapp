-- Security hardening: tighten EXECUTE grants on SECURITY DEFINER functions.
-- No behavioral change for any legitimate caller. All statements are idempotent
-- (REVOKE of a grant that is not present is a no-op), so this migration is safe to re-run.
--
-- Rationale:
--   (1) general_drawer_shift_transfer() and sync_stores_to_store_settings() are TRIGGER
--       functions (RETURNS trigger, no args). PostgREST never exposes trigger-returning
--       functions as RPC, and triggers fire under the table owner regardless of EXECUTE
--       privileges, so anon/authenticated/PUBLIC EXECUTE on them is pure unused surface.
--   (2) request_device_reset_secure(text, text) is an orphaned anon self-service variant
--       (license_key + email). No client code and no Edge Function calls it — every caller
--       (reset-own-device, transfer-license, telegram-auth) uses the request_device_reset_secure(uuid)
--       variant via the service role, which is unaffected by these grants. Revoking anon access
--       closes a brute-force / grief-unbind surface with zero functional impact. The uuid variant
--       keeps its own internal ownership check (auth.uid() = p_user_id OR is_boss OR service role).

REVOKE EXECUTE ON FUNCTION public.general_drawer_shift_transfer()        FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sync_stores_to_store_settings()        FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.request_device_reset_secure(text, text) FROM anon, authenticated, PUBLIC;
