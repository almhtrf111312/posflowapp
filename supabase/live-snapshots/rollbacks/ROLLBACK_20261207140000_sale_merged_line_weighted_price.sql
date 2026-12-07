-- ROLLBACK of 20261207140000_sale_merged_line_weighted_price.sql (run only to undo that migration).
-- Restores process_pos_sale_atomic to its definition before it (reverse patch, exact occurrence count 1);
-- expected md5 after rollback: 9ddcf70b07c72fd4f95d0e58a29f8fb7. Invoice lines written while it was live keep their prices.

DO $patch$
DECLARE
  _src text; _new text; _n int; _oid oid;
  _old text := $o$THEN round((pg_temp.pos_sale_items.amount_usd + EXCLUDED.amount_usd) / NULLIF(pg_temp.pos_sale_items.quantity + EXCLUDED.quantity, 0), 8) /* same_unit_weighted_price */ ELSE round($o$;
  _rep text := $n$THEN pg_temp.pos_sale_items.unit_price ELSE round($n$;
BEGIN
  SELECT p.oid INTO _oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'process_pos_sale_atomic';
  IF _oid IS NULL THEN RAISE EXCEPTION 'rollback: process_pos_sale_atomic not found (or overloaded)'; END IF;
  _src := replace(pg_get_functiondef(_oid), E'\r', '');
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: process_pos_sale_atomic has % occurrences of the weighted price (expected 1)', _n; END IF;
  _new := replace(_src, _old, _rep);
  EXECUTE _new;
END $patch$;
