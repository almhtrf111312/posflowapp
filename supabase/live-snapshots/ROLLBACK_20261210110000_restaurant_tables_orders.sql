-- ROLLBACK of 20261210110000_restaurant_tables_orders.sql (restaurant tables and orders, 1.2).
-- WARNING: drops the three restaurant tables WITH their rows (open orders are lost; paid orders already have their invoice).
-- Restores reset_user_store_data() to its body before the migration (live md5 096eae99… checked 2026-12-10).
DO $patch$
DECLARE _src text; _n int;
  _new text := $o$  DELETE FROM public.products WHERE user_id = v_owner_id;$o$;
  _old text := $n$  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_orders WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_tables WHERE user_id = v_owner_id;
  DELETE FROM public.products WHERE user_id = v_owner_id;$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.reset_user_store_data()'::regprocedure), E'\r', '') INTO _src;
  IF position('DELETE FROM public.restaurant_orders' IN _src) = 0 THEN RETURN; END IF;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: reset target found % times (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

DO $rt$
DECLARE _t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH _t IN ARRAY ARRAY['restaurant_order_items', 'restaurant_orders', 'restaurant_tables'] LOOP
      IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = _t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', _t);
      END IF;
    END LOOP;
  END IF;
END $rt$;

DROP TABLE IF EXISTS public.restaurant_order_items;
DROP TABLE IF EXISTS public.restaurant_orders;
DROP TABLE IF EXISTS public.restaurant_tables;
DROP FUNCTION IF EXISTS public.restaurant_order_items_guard();
DROP FUNCTION IF EXISTS public.restaurant_orders_guard();
DROP FUNCTION IF EXISTS public.restaurant_tables_guard();
