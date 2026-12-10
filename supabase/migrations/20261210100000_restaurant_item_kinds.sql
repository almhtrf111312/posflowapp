-- Restaurant item kinds (owner 2026-12-10, docs/HANDOFF.md R-2): in a restaurant some items are counted and some are not.
--   'product'    ready item bought and sold as is (cola, juice): stock is checked and deducted, returned on refund.
--   'dish'       made item (shawarma sandwich): sold without a count, never deducted (today's restaurant rule).
--   'ingredient' raw material (meat, corn, ketchup): bought and counted, NEVER sold (the sale refuses it).
--   NULL         an item saved before this migration: behaves exactly as today (not counted in a restaurant).
-- Other store types are unchanged: the column is ignored there (general stores always count, bakery/repair never).
-- Money is unchanged: prices, totals, tax, profit, partners, debts and the drawer are computed exactly as before; only which
-- restaurant lines move stock changes. Purchases already count stock in a restaurant (finalize/edit/cancel/return unchanged).
-- The three functions are patched in place (each target must occur exactly once, or the migration fails and changes nothing).
-- Rollback: supabase/live-snapshots/ROLLBACK_20261210100000_restaurant_item_kinds.sql

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS item_kind text;
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_item_kind_check;
ALTER TABLE public.products ADD CONSTRAINT products_item_kind_check
  CHECK (item_kind IS NULL OR item_kind IN ('product', 'dish', 'ingredient'));
COMMENT ON COLUMN public.products.item_kind IS
  'Restaurant only (2026-12-10): product = counted and sold, dish = sold without a count, ingredient = counted, never sold; NULL = not counted (as before).';

-- 1) POS sale: a restaurant counts its 'product' lines and refuses an 'ingredient'.
DO $patch$
DECLARE
  _sig regprocedure := 'public.process_pos_sale_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,timestamptz)'::regprocedure;
  _src text; _n int; _i int;
  _old text[] := ARRAY[
$o1$  _track_inventory boolean := true;
$o1$,
$o2$  _track_inventory := COALESCE(_track_inventory, true);
$o2$,
$o3$    IF NOT _track_inventory THEN CONTINUE; END IF;
$o3$,
$o4$    CASE WHEN _track_inventory THEN psi.source_warehouse_id ELSE NULL END,
$o4$,
$o5$  IF _track_inventory THEN
    PERFORM set_config('app.stock_movement_type', 'sale', true);
$o5$,
$o6$    WHERE psi.source_warehouse_id IS NULL
      AND p.id = psi.product_id
      AND p.user_id = _owner;
$o6$];
  _new text[] := ARRAY[
$n1$  _track_inventory boolean := true;
  _restaurant boolean := false;  -- R-2 (2026-12-10): restaurant counts only its 'product' items
$n1$,
$n2$  _track_inventory := COALESCE(_track_inventory, true);
  SELECT COALESCE(s.store_type, 'general') = 'restaurant' INTO _restaurant FROM public.stores s WHERE s.user_id = _owner LIMIT 1;
  _restaurant := COALESCE(_restaurant, false) AND NOT _track_inventory;
$n2$,
$n3$    -- R-2: an ingredient is never sold; in a restaurant only a 'product' item is counted (a dish or an older item is not)
    IF _restaurant AND EXISTS (SELECT 1 FROM public.products pk WHERE pk.id = _product_id AND pk.item_kind = 'ingredient') THEN
      RAISE EXCEPTION 'المكوّن % لا يُباع', _product_name;
    END IF;
    IF NOT _track_inventory AND NOT (_restaurant AND EXISTS (SELECT 1 FROM public.products pk WHERE pk.id = _product_id AND pk.item_kind = 'product')) THEN CONTINUE; END IF;
$n3$,
$n4$    CASE WHEN _track_inventory OR _restaurant THEN psi.source_warehouse_id ELSE NULL END,
$n4$,
$n5$  IF _track_inventory OR _restaurant THEN
    PERFORM set_config('app.stock_movement_type', 'sale', true);
$n5$,
$n6$    WHERE psi.source_warehouse_id IS NULL
      AND p.id = psi.product_id
      AND p.user_id = _owner
      AND (_track_inventory OR p.item_kind = 'product');
$n6$];
BEGIN
  SELECT replace(pg_get_functiondef(_sig), E'\r', '') INTO _src;
  FOR _i IN 1 .. array_length(_old, 1) LOOP
    _n := (length(_src) - length(replace(_src, _old[_i], ''))) / length(_old[_i]);
    IF _n <> 1 THEN RAISE EXCEPTION 'patch: process_pos_sale_atomic target % occurs % times (expected 1)', _i, _n; END IF;
    _src := replace(_src, _old[_i], _new[_i]);
  END LOOP;
  EXECUTE _src;
END $patch$;

-- 2) Full refund: a restaurant returns stock only for its counted ('product') items.
DO $patch$
DECLARE
  _sig regprocedure := 'public.refund_invoice_atomic(text,text,uuid,text,numeric,numeric,text,timestamptz)'::regprocedure;
  _src text; _n int; _i int;
  _old text[] := ARRAY[
$o1$  IF _track_inventory THEN
    FOR _row IN
$o1$,
$o2$       WHERE ii.invoice_id = _invoice.id AND ii.product_id IS NOT NULL
       GROUP BY ii.product_id
$o2$];
  _new text[] := ARRAY[
$n1$  IF _track_inventory OR COALESCE(_store_type, 'general') = 'restaurant' THEN
    -- R-2 (2026-12-10): a restaurant returns stock only for 'product' items (a dish was never deducted)
    IF NOT _track_inventory THEN
      DELETE FROM pg_temp.refund_items ri
       WHERE NOT EXISTS (SELECT 1 FROM public.products pk WHERE pk.id = ri.product_id AND pk.item_kind = 'product');
    END IF;
    FOR _row IN
$n1$,
$n2$       WHERE ii.invoice_id = _invoice.id AND ii.product_id IS NOT NULL
         AND (_track_inventory OR ii.product_id IN (SELECT ri.product_id FROM pg_temp.refund_items ri))
       GROUP BY ii.product_id
$n2$];
BEGIN
  SELECT replace(pg_get_functiondef(_sig), E'\r', '') INTO _src;
  FOR _i IN 1 .. array_length(_old, 1) LOOP
    _n := (length(_src) - length(replace(_src, _old[_i], ''))) / length(_old[_i]);
    IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_atomic target % occurs % times (expected 1)', _i, _n; END IF;
    _src := replace(_src, _old[_i], _new[_i]);
  END LOOP;
  EXECUTE _src;
END $patch$;

-- 3) Partial refund: same rule per returned line.
DO $patch$
DECLARE
  _sig regprocedure := 'public.refund_invoice_partial_atomic(text,jsonb,text,uuid,text,numeric,numeric,text,timestamptz)'::regprocedure;
  _src text; _n int;
  _old text := $o$      IF _track_inventory AND _line.product_id IS NOT NULL THEN
$o$;
  _new text := $n$      -- R-2 (2026-12-10): a restaurant returns stock only for 'product' items (a dish was never deducted)
      IF _line.product_id IS NOT NULL AND (_track_inventory OR (COALESCE(_store_type, 'general') = 'restaurant'
         AND EXISTS (SELECT 1 FROM public.products pk WHERE pk.id = _line.product_id AND pk.item_kind = 'product'))) THEN
$n$;
BEGIN
  SELECT replace(pg_get_functiondef(_sig), E'\r', '') INTO _src;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic target occurs % times (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;
