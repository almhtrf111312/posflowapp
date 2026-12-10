-- Restaurant 2.3b (owner 2026-12-10, docs/HANDOFF.md R-11a): driver pay for delivery orders.
--   On the delivery order (set when it is paid at the POS): driver_pay_mode
--     'store'  = the fee stays store revenue, the driver is owed nothing;
--     'now'    = the driver is paid from the drawer when he returns;
--     'weekly' = it adds to what the store owes the driver until it is paid out.
--   driver_pay_usd = what the driver earns for that order (USD, 8 decimals).
--   restaurant_driver_payouts = one row per payment to a driver. The payment itself is a NORMAL expense made first by
--     add_expense_atomic (drawer movement, partner shares, closed-period and currency rules unchanged); the payout row only
--     links that expense to the driver. The server accepts the row only when that expense exists in the same store, is not
--     reversed and has exactly the same amount. Rows are never edited or deleted by the app (history kept).
--   Owed to a driver = sum(driver_pay_usd) of his PAID orders in 'now'/'weekly' - sum of his payouts whose expense is not
--   reversed (computed by the app).
-- No existing money function changes. A deliberate store reset (reset_user_store_data) clears the payouts too.
-- Rollback: supabase/live-snapshots/ROLLBACK_20261211000000_restaurant_driver_pay.sql

ALTER TABLE public.restaurant_orders
  ADD COLUMN IF NOT EXISTS driver_pay_mode text,
  ADD COLUMN IF NOT EXISTS driver_pay_usd numeric(20,8);
ALTER TABLE public.restaurant_orders DROP CONSTRAINT IF EXISTS restaurant_orders_driver_pay_ck;
ALTER TABLE public.restaurant_orders ADD CONSTRAINT restaurant_orders_driver_pay_ck CHECK (
  (driver_pay_mode IS NULL AND driver_pay_usd IS NULL)
  OR (order_type = 'delivery' AND driver_pay_mode IN ('store', 'now', 'weekly')
      AND driver_pay_usd IS NOT NULL AND driver_pay_usd >= 0 AND driver_pay_usd < 1000000000
      AND (driver_pay_mode <> 'store' OR driver_pay_usd = 0))
);

CREATE TABLE IF NOT EXISTS public.restaurant_driver_payouts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  driver_name text NOT NULL CHECK (length(btrim(driver_name)) BETWEEN 1 AND 80),
  amount_usd numeric(20,8) NOT NULL CHECK (amount_usd > 0 AND amount_usd < 1000000000),
  expense_id uuid NOT NULL UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS restaurant_driver_payouts_owner_idx ON public.restaurant_driver_payouts (user_id, driver_name);
CREATE INDEX IF NOT EXISTS restaurant_orders_driver_idx ON public.restaurant_orders (user_id, driver_name)
  WHERE driver_pay_mode IN ('now', 'weekly');

CREATE OR REPLACE FUNCTION public.restaurant_driver_payouts_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _owner uuid := public.get_owner_id(auth.uid());
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'دفعة السائق لا تُعدَّل ولا تُحذف' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NULL OR _owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'دفع أجر السائق للمالك فقط' USING ERRCODE = '42501';
  END IF;
  NEW.user_id := _owner;
  NEW.driver_name := btrim(NEW.driver_name);
  NEW.created_by := auth.uid();
  NEW.created_at := now();
  IF NOT EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = NEW.expense_id AND e.user_id = _owner
       AND NOT COALESCE(e.is_reversed, false) AND COALESCE(e.status, 'active') <> 'reversed'
       AND round(e.amount, 8) = round(NEW.amount_usd, 8)
  ) THEN
    RAISE EXCEPTION 'لا يوجد مصروف مطابق لهذه الدفعة' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;
REVOKE EXECUTE ON FUNCTION public.restaurant_driver_payouts_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS restaurant_driver_payouts_guard ON public.restaurant_driver_payouts;
CREATE TRIGGER restaurant_driver_payouts_guard BEFORE INSERT OR UPDATE ON public.restaurant_driver_payouts
  FOR EACH ROW EXECUTE FUNCTION public.restaurant_driver_payouts_guard();

ALTER TABLE public.restaurant_driver_payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Store members read driver payouts" ON public.restaurant_driver_payouts;
CREATE POLICY "Store members read driver payouts" ON public.restaurant_driver_payouts FOR SELECT
  USING (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Owner adds driver payouts" ON public.restaurant_driver_payouts;
CREATE POLICY "Owner adds driver payouts" ON public.restaurant_driver_payouts FOR INSERT
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.get_owner_id((SELECT auth.uid())) = (SELECT auth.uid()));

REVOKE ALL ON public.restaurant_driver_payouts FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.restaurant_driver_payouts FROM authenticated;
GRANT SELECT, INSERT ON public.restaurant_driver_payouts TO authenticated;

DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
                       AND tablename = 'restaurant_driver_payouts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurant_driver_payouts;
  END IF;
END $rt$;

-- A deliberate store reset also clears the payouts (the app itself has no DELETE grant).
DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;$o$;
  _new text := $n$  DELETE FROM public.restaurant_driver_payouts WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.reset_user_store_data()'::regprocedure), E'\r', '') INTO _src;
  IF position('DELETE FROM public.restaurant_driver_payouts' IN _src) > 0 THEN RETURN; END IF;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'reset patch: target found % times (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;
