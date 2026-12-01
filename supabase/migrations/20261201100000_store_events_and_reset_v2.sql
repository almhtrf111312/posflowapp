-- Store events kept for the Boss and as proof, plus the reset v2 (owner decisions 2026-12-01).
--   * store_events: one row per important event of a store — data reset (with the reason the owner typed and a short
--     summary of what was deleted), a new device bound, another device refused, licence tampering, data deleted.
--     Rows are NEVER deleted by a reset: they are the record that the owner reset his own data.
--   * stores.data_epoch: the store's "data number". A reset increases it; a device that still holds the old number
--     wipes its local copy, drops its unsent operations and signs out (client: src/lib/data-epoch.ts).
--   * reset_user_store_data(_reason): the reason is mandatory. The old no-argument call is kept for this function's
--     own use but is no longer callable by apps (an old app is told to update instead of resetting without a reason).

CREATE TABLE IF NOT EXISTS public.store_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  actor_id uuid,
  event_type text NOT NULL CHECK (event_type IN ('store_reset', 'new_device', 'device_blocked', 'license_tamper', 'data_deleted')),
  reason text,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  device_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_events_owner_created_idx ON public.store_events (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS store_events_type_created_idx ON public.store_events (event_type, created_at DESC);
ALTER TABLE public.store_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "boss reads store events" ON public.store_events;
CREATE POLICY "boss reads store events" ON public.store_events FOR SELECT USING (public.is_boss(auth.uid()));
DROP POLICY IF EXISTS "owner reads own store events" ON public.store_events;
CREATE POLICY "owner reads own store events" ON public.store_events FOR SELECT USING (owner_id = auth.uid());
-- No INSERT/UPDATE/DELETE policy: rows are written only by the SECURITY DEFINER functions below.
REVOKE ALL ON public.store_events FROM anon;
GRANT SELECT ON public.store_events TO authenticated;

ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS data_epoch integer NOT NULL DEFAULT 0;

-- Current data number of the caller's store (0 when the store row is missing).
CREATE OR REPLACE FUNCTION public.get_store_data_epoch()
 RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s.data_epoch FROM public.stores s WHERE s.user_id = public.get_owner_id(auth.uid()) LIMIT 1), 0)
$function$;
REVOKE EXECUTE ON FUNCTION public.get_store_data_epoch() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_store_data_epoch() TO authenticated;

-- Reset v2: mandatory reason, summary kept in store_events, data number increased, then the existing purge.
CREATE OR REPLACE FUNCTION public.reset_user_store_data(_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_reason text := trim(COALESCE(_reason, ''));
  v_summary jsonb;
  v_epoch integer;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً' USING ERRCODE = '42501'; END IF;
  IF length(v_reason) < 3 THEN RAISE EXCEPTION 'اكتب سبب التصفير' USING ERRCODE = '22023'; END IF;
  v_owner := public.get_owner_id(v_uid);
  IF v_owner IS NULL OR (v_owner <> v_uid AND NOT public.is_boss(v_uid)) THEN
    RAISE EXCEPTION 'صلاحية غير كافية: العملية تتطلب مالك المتجر' USING ERRCODE = '42501';
  END IF;

  v_summary := jsonb_build_object(
    'products',  (SELECT count(*) FROM public.products WHERE user_id = v_owner),
    'invoices',  (SELECT count(*) FROM public.invoices WHERE user_id = v_owner),
    'customers', (SELECT count(*) FROM public.customers WHERE user_id = v_owner),
    'debts',     (SELECT count(*) FROM public.debts WHERE user_id = v_owner),
    'expenses',  (SELECT count(*) FROM public.expenses WHERE user_id = v_owner),
    'suppliers', (SELECT count(*) FROM public.suppliers WHERE user_id = v_owner),
    'purchases', (SELECT count(*) FROM public.purchase_invoices WHERE user_id = v_owner),
    'shifts',    (SELECT count(*) FROM public.cash_shifts WHERE user_id = v_owner),
    'sales_total_usd', (SELECT COALESCE(round(sum(total), 2), 0) FROM public.invoices WHERE user_id = v_owner AND status <> 'refunded')
  );

  v_result := public.reset_user_store_data();   -- existing purge (same checks, same tables)

  UPDATE public.stores SET data_epoch = data_epoch + 1 WHERE user_id = v_owner RETURNING data_epoch INTO v_epoch;
  INSERT INTO public.store_events(owner_id, actor_id, event_type, reason, summary)
  VALUES (v_owner, v_uid, 'store_reset', left(v_reason, 500), v_summary || jsonb_build_object('data_epoch', COALESCE(v_epoch, 0)));

  RETURN v_result || jsonb_build_object('data_epoch', COALESCE(v_epoch, 0), 'summary', v_summary);
END $function$;
REVOKE EXECUTE ON FUNCTION public.reset_user_store_data(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_user_store_data(text) TO authenticated;
-- Apps can no longer reset without a reason (the no-argument version stays for the function above).
REVOKE EXECUTE ON FUNCTION public.reset_user_store_data() FROM PUBLIC, anon, authenticated;

-- Licence tampering reported by the app (kept for the Boss; one row per device and type per hour).
CREATE OR REPLACE FUNCTION public.log_store_event(_event_type text, _device_id text DEFAULT NULL, _summary jsonb DEFAULT '{}'::jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF _event_type NOT IN ('license_tamper', 'data_deleted') THEN RAISE EXCEPTION 'نوع حدث غير مسموح'; END IF;
  v_owner := COALESCE(public.get_owner_id(v_uid), v_uid);
  IF EXISTS (SELECT 1 FROM public.store_events WHERE owner_id = v_owner AND event_type = _event_type
               AND COALESCE(device_id, '') = COALESCE(_device_id, '') AND created_at > now() - interval '1 hour') THEN RETURN; END IF;
  INSERT INTO public.store_events(owner_id, actor_id, event_type, device_id, summary)
  VALUES (v_owner, v_uid, _event_type, left(_device_id, 200), COALESCE(_summary, '{}'::jsonb));
END $function$;
REVOKE EXECUTE ON FUNCTION public.log_store_event(text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_store_event(text, text, jsonb) TO authenticated;

-- Device events: first binding (new device) and a refused other device (once per device per day).
DO $patch$
DECLARE _src text; _n int;
  _a text := $a$    UPDATE public.app_licenses SET device_id = v_clean_device_id, updated_at = now() WHERE id = v_license.id;$a$;
  _b text := $b$    RETURN jsonb_build_object('success', false, 'blocked', true, 'error', 'هذا الحساب مرتبط بجهاز آخر، ولا يمكن استخدامه على هذا الجهاز', 'registered_device_id', v_license.device_id);$b$;
BEGIN
  SELECT replace(pg_get_functiondef('public.check_and_bind_device(text)'::regprocedure), E'\r', '') INTO _src;
  IF position('store_events' IN _src) > 0 THEN RETURN; END IF;  -- already patched (re-run safe)
  _n := (length(_src) - length(replace(_src, _a, ''))) / length(_a);
  IF _n <> 1 THEN RAISE EXCEPTION 'store events patch: bind target found % times', _n; END IF;
  _n := (length(_src) - length(replace(_src, _b, ''))) / length(_b);
  IF _n <> 1 THEN RAISE EXCEPTION 'store events patch: block target found % times', _n; END IF;
  _src := replace(_src, _a, _a || E'\n' ||
    $x$    INSERT INTO public.store_events(owner_id, actor_id, event_type, device_id) VALUES (v_owner_id, v_user_id, 'new_device', v_clean_device_id);$x$);
  _src := replace(_src, _b,
    $y$    IF NOT EXISTS (SELECT 1 FROM public.store_events WHERE owner_id = v_owner_id AND event_type = 'device_blocked' AND device_id = v_clean_device_id AND created_at > now() - interval '1 day') THEN
      INSERT INTO public.store_events(owner_id, actor_id, event_type, device_id, summary) VALUES (v_owner_id, v_user_id, 'device_blocked', v_clean_device_id, jsonb_build_object('registered_device_id', v_license.device_id));
    END IF;
$y$ || _b);
  EXECUTE _src;
END $patch$;
