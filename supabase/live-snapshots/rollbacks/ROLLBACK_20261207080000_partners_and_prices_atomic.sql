-- ROLLBACK of 20261207080000_partners_and_prices_atomic.sql (run only to undo that migration).
-- Removes the W-6 guards (the app can then write partners and product prices directly again, as before W-6), drops the
-- three server functions and removes the app.product_rpc flag line from process_quick_purchase_atomic.
-- Run it only after the app no longer calls partner_save_atomic / partner_delete_atomic / product_update_prices_atomic.

DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  PERFORM set_config('app.product_rpc', 'on', true);  -- W-6: this server function may set the sale price
  UPDATE public.products
  SET sale_price = CASE WHEN _price > 0 THEN _price ELSE sale_price END,$o$;
  _new text := $n$  UPDATE public.products
  SET sale_price = CASE WHEN _price > 0 THEN _price ELSE sale_price END,$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.process_quick_purchase_atomic(uuid, jsonb)'::regprocedure), E'\r', '') INTO _src;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: process_quick_purchase_atomic has % occurrences of the target (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

DROP TRIGGER IF EXISTS a0a_guard_partners_direct_write ON public.partners;
DROP FUNCTION IF EXISTS public.guard_partners_direct_write();
DROP TRIGGER IF EXISTS a0d_guard_products_direct_prices ON public.products;
DROP FUNCTION IF EXISTS public.guard_products_direct_prices();
DROP FUNCTION IF EXISTS public.partner_save_atomic(uuid, jsonb);
DROP FUNCTION IF EXISTS public.partner_delete_atomic(uuid);
DROP FUNCTION IF EXISTS public.product_update_prices_atomic(uuid, jsonb);
