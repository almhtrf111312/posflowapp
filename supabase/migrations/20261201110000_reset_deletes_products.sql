-- Owner decision 2026-12-01: a store reset deletes EVERYTHING, products and categories included (before, products were
-- kept with stock 0). Children of products (serials, stock movements, purchase lines, transfers) are already deleted
-- earlier in the same function; warehouse_stock and book_loans cascade. Exact-text patch, aborts on any mismatch.
DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  UPDATE public.warehouse_stock SET quantity = 0
   WHERE warehouse_id IN (SELECT id FROM public.warehouses WHERE user_id = v_owner_id);
  UPDATE public.products SET quantity = 0 WHERE user_id = v_owner_id;$o$;
  _new text := $n$  DELETE FROM public.warehouse_stock
   WHERE warehouse_id IN (SELECT id FROM public.warehouses WHERE user_id = v_owner_id);
  DELETE FROM public.products WHERE user_id = v_owner_id;
  DELETE FROM public.categories WHERE user_id = v_owner_id;$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.reset_user_store_data()'::regprocedure), E'\r', '') INTO _src;
  IF position('DELETE FROM public.products WHERE user_id = v_owner_id' IN _src) > 0 THEN RETURN; END IF;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'reset patch: target found % times', _n; END IF;
  _src := replace(_src, _old, _new);
  _src := replace(_src, $a$'تصفير بيانات المتجر (مع الإبقاء على المنتجات)'$a$, $b$'تصفير كامل لبيانات المتجر'$b$);
  EXECUTE _src;
END $patch$;
