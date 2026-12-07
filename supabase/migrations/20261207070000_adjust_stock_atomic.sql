-- W-3 (owner 2026-12-07, Q7 «نفذ توصيتك»): a manual stock change goes through one server function with an operation id.
--
-- Inventory of the app's stock writes (2026-12-07): sales, refunds, maintenance and purchases already change stock inside
-- their atomic server functions. The remaining DIRECT writes were all "set the quantity" from the app: product edit, quick
-- restock, restoring an archived product, the stock count, and their offline-queue replays (deductStockCloud /
-- restoreStockCloud are dead code: nothing calls them). They had no operation id, any lost response could be replayed, and
-- a replay after a sale silently overwrote the sale's deduction.
--
-- adjust_stock_atomic(_operation_id, _product_id, _new_quantity, _seen_quantity, _reason, _source):
--   * one movement per operation id (stock_movements.idempotency_key = 'adjust:<op>'); a replay changes nothing;
--   * with _seen_quantity (what the user saw when typing) the CHANGE is applied to the current quantity, so a sale made in
--     between is kept (seen 10, typed 15, a sale took 1 meanwhile -> 14); without it the quantity is set;
--   * stock never goes below 0 (refused); the product row is locked; same store only; same permission as before (any member).
--   * the movement row is the usual adjustment_in / adjustment_out written by the products trigger, with source = _source.
-- From now on the app cannot change products.quantity directly (new products keep their opening quantity on INSERT).
--
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207070000_adjust_stock_atomic.sql

DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  _key := CASE
    WHEN _movement_type = 'refund' AND _invoice_id IS NOT NULL$o$;
  _new text := $n$  _key := CASE
    WHEN NULLIF(current_setting('app.stock_idempotency_key', true), '') IS NOT NULL
      THEN current_setting('app.stock_idempotency_key', true)
    WHEN _movement_type = 'refund' AND _invoice_id IS NOT NULL$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.record_main_stock_movement()'::regprocedure), E'\r', '') INTO _src;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: record_main_stock_movement has % occurrences of the target (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

CREATE OR REPLACE FUNCTION public.adjust_stock_atomic(
  _operation_id text, _product_id uuid, _new_quantity numeric,
  _seen_quantity numeric DEFAULT NULL, _reason text DEFAULT NULL, _source text DEFAULT 'manual_adjustment')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _op text := trim(COALESCE(_operation_id, ''));
  _key text;
  _p record;
  _target numeric;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح' USING ERRCODE = '42501'; END IF;
  IF length(_op) < 8 THEN RAISE EXCEPTION 'معرّف العملية مطلوب'; END IF;
  IF _new_quantity IS NULL OR _new_quantity < 0 THEN RAISE EXCEPTION 'الكمية لا تكون سالبة'; END IF;
  _key := 'adjust:' || _op;

  SELECT id, quantity INTO _p FROM public.products WHERE id = _product_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المنتج غير موجود لهذا المتجر' USING ERRCODE = 'P0002'; END IF;

  -- replay of the same operation: nothing more (checked after the lock, so two concurrent replays cannot both apply)
  IF EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = _key) THEN
    RETURN jsonb_build_object('success', true, 'already_processed', true, 'quantity', COALESCE(_p.quantity, 0));
  END IF;

  _target := round(CASE WHEN _seen_quantity IS NULL THEN _new_quantity
                        ELSE COALESCE(_p.quantity, 0) + (_new_quantity - _seen_quantity) END, 8);
  IF _target < 0 THEN
    RAISE EXCEPTION 'الكمية الناتجة سالبة (%): بيع تم بعد الإدخال؛ أعد إدخال الكمية', _target USING ERRCODE = '23514';
  END IF;
  IF _target = COALESCE(_p.quantity, 0) THEN
    RETURN jsonb_build_object('success', true, 'already_processed', false, 'quantity', _target, 'delta', 0);
  END IF;

  PERFORM set_config('app.stock_idempotency_key', _key, true);
  PERFORM set_config('app.stock_source', left(COALESCE(NULLIF(trim(_source), ''), 'manual_adjustment'), 60), true);
  PERFORM set_config('app.stock_actor_id', auth.uid()::text, true);
  UPDATE public.products SET quantity = _target, updated_at = now() WHERE id = _product_id;
  PERFORM set_config('app.stock_idempotency_key', '', true);
  PERFORM set_config('app.stock_source', '', true);
  PERFORM set_config('app.stock_actor_id', '', true);

  RETURN jsonb_build_object('success', true, 'already_processed', false, 'quantity', _target,
    'delta', _target - COALESCE(_p.quantity, 0), 'reason', _reason);
END $function$;
REVOKE ALL ON FUNCTION public.adjust_stock_atomic(text, uuid, numeric, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock_atomic(text, uuid, numeric, numeric, text, text) TO authenticated;

-- the app can no longer change a product's quantity directly
CREATE OR REPLACE FUNCTION public.guard_products_direct_quantity()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  IF public._direct_client_write() AND NEW.quantity IS DISTINCT FROM OLD.quantity THEN
    RAISE EXCEPTION 'تعديل كمية المخزون يتم عبر العملية الذرية فقط: حدّث التطبيق' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE EXECUTE ON FUNCTION public.guard_products_direct_quantity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0c_guard_products_direct_quantity ON public.products;
CREATE TRIGGER a0c_guard_products_direct_quantity BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_products_direct_quantity();
