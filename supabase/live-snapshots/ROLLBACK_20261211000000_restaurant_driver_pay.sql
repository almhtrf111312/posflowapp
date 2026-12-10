-- ROLLBACK of 20261211000000_restaurant_driver_pay.sql (restaurant 2.3b driver pay).
-- WARNING: drops restaurant_driver_payouts WITH its rows and the two driver pay columns of restaurant_orders.
-- The expenses those payouts point to are NOT touched (they stay normal expenses; reverse them by hand if wanted).
-- Restores reset_user_store_data() to its body before the migration (removes only the payouts line).
DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  DELETE FROM public.restaurant_driver_payouts WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;$o$;
  _new text := $n$  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.reset_user_store_data()'::regprocedure), E'\r', '') INTO _src;
  IF position('DELETE FROM public.restaurant_driver_payouts' IN _src) = 0 THEN RETURN; END IF;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: reset target found % times (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
               AND tablename = 'restaurant_driver_payouts') THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.restaurant_driver_payouts;
  END IF;
END $rt$;

DROP TABLE IF EXISTS public.restaurant_driver_payouts;
DROP FUNCTION IF EXISTS public.restaurant_driver_payouts_guard();
DROP INDEX IF EXISTS public.restaurant_orders_driver_idx;
ALTER TABLE public.restaurant_orders DROP CONSTRAINT IF EXISTS restaurant_orders_driver_pay_ck;
ALTER TABLE public.restaurant_orders DROP COLUMN IF EXISTS driver_pay_mode, DROP COLUMN IF EXISTS driver_pay_usd;
