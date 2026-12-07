-- Review of 1.5.305 (2026-12-07), «two lines of the same product»: process_pos_sale_atomic merges the cart lines of one product
-- into one invoice line (pg_temp.pos_sale_items is keyed by product_id, ON CONFLICT ... DO UPDATE). When both lines had the
-- same unit it summed quantity and amount_usd but KEPT THE FIRST unit_price: 2 x 10 + 2 x 12 was stored as 4 x 10 with
-- amount_usd 44. The invoice total was right (subtotal = sum of amount_usd), but every partial refund prices a returned unit at
-- unit_price, so returning all 4 gave back 40 of the 44 paid and the line profit/cost figures were off (F-07, F-09).
-- Fix: a same-unit merge takes the weighted price amount_usd / quantity (as the mixed-unit merge already does), so
-- unit_price x quantity = amount_usd again. Nothing else changes. Live had 0 affected lines when this was written
-- (no invoice line with |amount_usd - unit_price x quantity| > 0.0001), so no data fix is needed.
-- Patch with an exact occurrence count (1); any mismatch aborts the migration. Pre-image md5 9ddcf70b… (live).
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207140000_sale_merged_line_weighted_price.sql

DO $patch$
DECLARE
  _src text; _new text; _n int; _oid oid;
  _old text := $o$THEN pg_temp.pos_sale_items.unit_price ELSE round($o$;
  _rep text := $n$THEN round((pg_temp.pos_sale_items.amount_usd + EXCLUDED.amount_usd) / NULLIF(pg_temp.pos_sale_items.quantity + EXCLUDED.quantity, 0), 8) /* same_unit_weighted_price */ ELSE round($n$;
BEGIN
  SELECT p.oid INTO _oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'process_pos_sale_atomic';
  IF _oid IS NULL THEN RAISE EXCEPTION 'patch: process_pos_sale_atomic not found (or overloaded)'; END IF;
  _src := replace(pg_get_functiondef(_oid), E'\r', '');
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: process_pos_sale_atomic has % occurrences of the same-unit price (expected 1)', _n; END IF;
  _new := replace(_src, _old, _rep);
  EXECUTE _new;
END $patch$;
