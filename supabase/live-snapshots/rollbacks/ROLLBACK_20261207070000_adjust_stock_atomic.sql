-- ROLLBACK of 20261207070000_adjust_stock_atomic.sql (run only to undo that migration).
-- Removes the idempotency-key branch from record_main_stock_movement, drops adjust_stock_atomic and the direct-quantity
-- guard (the app can then write products.quantity directly again, as before W-3).

DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  _key := CASE
    WHEN NULLIF(current_setting('app.stock_idempotency_key', true), '') IS NOT NULL
      THEN current_setting('app.stock_idempotency_key', true)
    WHEN _movement_type = 'refund' AND _invoice_id IS NOT NULL$o$;
  _new text := $n$  _key := CASE
    WHEN _movement_type = 'refund' AND _invoice_id IS NOT NULL$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.record_main_stock_movement()'::regprocedure), E'\r', '') INTO _src;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: record_main_stock_movement has % occurrences of the target (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

DROP TRIGGER IF EXISTS a0c_guard_products_direct_quantity ON public.products;
DROP FUNCTION IF EXISTS public.guard_products_direct_quantity();
DROP FUNCTION IF EXISTS public.adjust_stock_atomic(text, uuid, numeric, numeric, text, text);
