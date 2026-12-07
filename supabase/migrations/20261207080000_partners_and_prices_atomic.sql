-- W-6 (owner 2026-12-07: «تعديل بيانات الشركاء وكلفة المنتج كمان طبقه»): the last direct writes on partners and on
-- product prices go through server functions; the app can no longer write them directly.
--
-- Before: the money fields of a partner were already server-only (guard_partners_financial_direct_write); creating,
-- editing (name, contact, shares) and deleting a partner, and editing a product's cost/price, were direct table writes.
--
-- partner_save_atomic(_partner_id, _fields): store owner/boss only (same as the partners page). Creates the partner when
-- the id is new (client id; a replay is the same partner), otherwise edits name, phone, email, shares, access and joined
-- date. Money fields can be set only at creation (starting capital, as before); on an edit a changed money value is
-- refused (an unchanged one, e.g. a replayed create, is ignored) (they move
-- through partner_deposit/withdrawal and the profit functions). Duplicate names are refused (as the app already did).
-- partner_delete_atomic(_partner_id): store owner/boss only; refused while the partner has capital, profit balance or
-- pending profit (D-41); a second call is a no-op.
-- product_update_prices_atomic(_product_id, _fields): cost_price / sale_price / bulk_cost_price / bulk_sale_price /
-- labor_cost, >= 0, 8 decimals. Same permissions as before: changing cost_price needs the store manager; the other prices
-- need the products permission (the manager has it). A value equal to the current one is not a change (no permission
-- needed), so an edit form that sends unchanged prices keeps working. The price log trigger records changes as before.
-- No accounting change: a manual cost edit never posted an inventory valuation adjustment and still does not.
--
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207080000_partners_and_prices_atomic.sql

CREATE OR REPLACE FUNCTION public.partner_save_atomic(_partner_id uuid, _fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _f jsonb := COALESCE(_fields, '{}'::jsonb);
  _name text := NULLIF(trim(COALESCE(_f->>'name', '')), '');
  _row record;
  _money text[] := ARRAY['initial_capital','current_capital','confirmed_profit','pending_profit','pending_profit_details',
    'current_balance','total_withdrawn','total_profit_earned','profit_history','expense_history','capital_history','withdrawal_history'];
  _k text;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL OR NOT public._caller_is_store_manager() THEN
    RAISE EXCEPTION 'إدارة الشركاء مخصصة لمالك المتجر' USING ERRCODE = '42501';
  END IF;
  IF _partner_id IS NULL THEN RAISE EXCEPTION 'معرّف الشريك مطلوب'; END IF;
  IF _f ? 'name' AND _name IS NULL THEN RAISE EXCEPTION 'اسم الشريك مطلوب'; END IF;
  IF _name IS NOT NULL AND EXISTS (SELECT 1 FROM public.partners p WHERE p.user_id = _owner AND p.id <> _partner_id
       AND lower(trim(p.name)) = lower(_name)) THEN
    RAISE EXCEPTION 'يوجد شريك بنفس الاسم' USING ERRCODE = '23505';
  END IF;

  SELECT p.id, p.user_id, to_jsonb(p) AS j INTO _row FROM public.partners p WHERE p.id = _partner_id FOR UPDATE;
  IF FOUND AND _row.user_id IS DISTINCT FROM _owner THEN
    RAISE EXCEPTION 'الشريك غير موجود لهذا المتجر' USING ERRCODE = '42501';
  END IF;

  IF NOT FOUND THEN
    IF _name IS NULL THEN RAISE EXCEPTION 'اسم الشريك مطلوب'; END IF;
    IF COALESCE((_f->>'initial_capital')::numeric, 0) < 0 OR COALESCE((_f->>'current_capital')::numeric, 0) < 0 THEN
      RAISE EXCEPTION 'رأس المال لا يكون سالباً';
    END IF;
    INSERT INTO public.partners (id, user_id, name, phone, email, share_percentage, expense_share_percentage, category_shares,
      access_all, initial_capital, current_capital, confirmed_profit, pending_profit, pending_profit_details, current_balance,
      total_withdrawn, total_profit_earned, profit_history, expense_history, capital_history, withdrawal_history, joined_date)
    VALUES (_partner_id, _owner, _name, NULLIF(_f->>'phone', ''), NULLIF(_f->>'email', ''),
      COALESCE((_f->>'share_percentage')::numeric, 0), (_f->>'expense_share_percentage')::numeric,
      COALESCE(_f->'category_shares', '[]'::jsonb), COALESCE((_f->>'access_all')::boolean, true),
      round(COALESCE((_f->>'initial_capital')::numeric, 0), 8), round(COALESCE((_f->>'current_capital')::numeric, 0), 8),
      0, 0, '[]'::jsonb, 0, 0, 0, '[]'::jsonb, '[]'::jsonb, COALESCE(_f->'capital_history', '[]'::jsonb), '[]'::jsonb,
      COALESCE((_f->>'joined_date')::date, CURRENT_DATE));
    RETURN jsonb_build_object('success', true, 'created', true, 'id', _partner_id);
  END IF;

  FOREACH _k IN ARRAY _money LOOP
    -- a value equal to the stored one is not a change (a replayed create, or a form that sends the whole row)
    IF _f ? _k AND (CASE WHEN jsonb_typeof(_f->_k) = 'number' AND jsonb_typeof(_row.j->_k) = 'number'
                         THEN (_f->>_k)::numeric IS DISTINCT FROM (_row.j->>_k)::numeric
                         ELSE (_f->_k) IS DISTINCT FROM (_row.j->_k) END) THEN
      RAISE EXCEPTION 'لا يُسمح بتعديل الحقول المالية للشركاء مباشرة؛ استخدم الدوال المخصصة لذلك' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  UPDATE public.partners SET
    name = COALESCE(_name, name),
    phone = CASE WHEN _f ? 'phone' THEN NULLIF(_f->>'phone', '') ELSE phone END,
    email = CASE WHEN _f ? 'email' THEN NULLIF(_f->>'email', '') ELSE email END,
    share_percentage = CASE WHEN _f ? 'share_percentage' THEN COALESCE((_f->>'share_percentage')::numeric, 0) ELSE share_percentage END,
    expense_share_percentage = CASE WHEN _f ? 'expense_share_percentage' THEN (_f->>'expense_share_percentage')::numeric ELSE expense_share_percentage END,
    category_shares = CASE WHEN _f ? 'category_shares' THEN COALESCE(_f->'category_shares', '[]'::jsonb) ELSE category_shares END,
    access_all = CASE WHEN _f ? 'access_all' THEN COALESCE((_f->>'access_all')::boolean, access_all) ELSE access_all END,
    joined_date = CASE WHEN _f ? 'joined_date' THEN COALESCE((_f->>'joined_date')::date, joined_date) ELSE joined_date END,
    updated_at = now()
  WHERE id = _partner_id;
  RETURN jsonb_build_object('success', true, 'created', false, 'id', _partner_id);
END $function$;
REVOKE ALL ON FUNCTION public.partner_save_atomic(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.partner_save_atomic(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.partner_delete_atomic(_partner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _p record;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL OR NOT public._caller_is_store_manager() THEN
    RAISE EXCEPTION 'إدارة الشركاء مخصصة لمالك المتجر' USING ERRCODE = '42501';
  END IF;
  SELECT id, current_capital, current_balance, pending_profit INTO _p FROM public.partners
   WHERE id = _partner_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', true, 'already_deleted', true); END IF;
  IF abs(COALESCE(_p.current_capital, 0)) > 0.005 OR abs(COALESCE(_p.current_balance, 0)) > 0.005
     OR abs(COALESCE(_p.pending_profit, 0)) > 0.005 THEN
    RAISE EXCEPTION 'لا يمكن حذف شريك ما زال له رأس مال أو رصيد أرباح أو أرباح معلّقة' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.partners WHERE id = _partner_id;
  RETURN jsonb_build_object('success', true, 'already_deleted', false);
END $function$;
REVOKE ALL ON FUNCTION public.partner_delete_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.partner_delete_atomic(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.product_update_prices_atomic(_product_id uuid, _fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _f jsonb := COALESCE(_fields, '{}'::jsonb);
  _p record;
  _k text;
  _v numeric;
  _cost numeric; _sale numeric; _bcost numeric; _bsale numeric; _labor numeric;
  _changed boolean := false;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح' USING ERRCODE = '42501'; END IF;
  SELECT id, cost_price, sale_price, bulk_cost_price, bulk_sale_price, labor_cost INTO _p
    FROM public.products WHERE id = _product_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المنتج غير موجود لهذا المتجر' USING ERRCODE = 'P0002'; END IF;

  FOREACH _k IN ARRAY ARRAY['cost_price','sale_price','bulk_cost_price','bulk_sale_price','labor_cost'] LOOP
    IF _f ? _k AND jsonb_typeof(_f->_k) <> 'null' THEN
      _v := (_f->>_k)::numeric;
      IF _v < 0 THEN RAISE EXCEPTION 'السعر أو الكلفة لا تكون سالبة'; END IF;
    END IF;
  END LOOP;
  _cost  := CASE WHEN _f ? 'cost_price' AND jsonb_typeof(_f->'cost_price') <> 'null' THEN round((_f->>'cost_price')::numeric, 8) ELSE _p.cost_price END;
  _sale  := CASE WHEN _f ? 'sale_price' AND jsonb_typeof(_f->'sale_price') <> 'null' THEN round((_f->>'sale_price')::numeric, 8) ELSE _p.sale_price END;
  _bcost := CASE WHEN _f ? 'bulk_cost_price' AND jsonb_typeof(_f->'bulk_cost_price') <> 'null' THEN round((_f->>'bulk_cost_price')::numeric, 8) ELSE _p.bulk_cost_price END;
  _bsale := CASE WHEN _f ? 'bulk_sale_price' AND jsonb_typeof(_f->'bulk_sale_price') <> 'null' THEN round((_f->>'bulk_sale_price')::numeric, 8) ELSE _p.bulk_sale_price END;
  _labor := CASE WHEN _f ? 'labor_cost' AND jsonb_typeof(_f->'labor_cost') <> 'null' THEN round((_f->>'labor_cost')::numeric, 8) ELSE _p.labor_cost END;

  -- same permissions as the direct path had: cost = store manager; the other prices = products permission
  IF _cost IS DISTINCT FROM _p.cost_price AND NOT public._caller_is_store_manager() THEN
    RAISE EXCEPTION 'تعديل كلفة المنتج مخصص لمدير المتجر' USING ERRCODE = '42501';
  END IF;
  _changed := _cost IS DISTINCT FROM _p.cost_price OR _sale IS DISTINCT FROM _p.sale_price
    OR _bcost IS DISTINCT FROM _p.bulk_cost_price OR _bsale IS DISTINCT FROM _p.bulk_sale_price OR _labor IS DISTINCT FROM _p.labor_cost;
  IF NOT _changed THEN RETURN jsonb_build_object('success', true, 'changed', false); END IF;
  IF NOT public._caller_has_permission('products:add') THEN
    RAISE EXCEPTION 'تعديل بيانات المنتج يتطلب صلاحية «إمكانية إضافة المنتجات»' USING ERRCODE = '42501';
  END IF;

  UPDATE public.products SET cost_price = _cost, sale_price = _sale, bulk_cost_price = _bcost,
    bulk_sale_price = _bsale, labor_cost = _labor, updated_at = now()
   WHERE id = _product_id;
  RETURN jsonb_build_object('success', true, 'changed', true);
END $function$;
REVOKE ALL ON FUNCTION public.product_update_prices_atomic(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.product_update_prices_atomic(uuid, jsonb) TO authenticated;

-- process_quick_purchase_atomic runs as the caller: mark its own product update
DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  UPDATE public.products
  SET sale_price = CASE WHEN _price > 0 THEN _price ELSE sale_price END,$o$;
  _new text := $n$  PERFORM set_config('app.product_rpc', 'on', true);  -- W-6: this server function may set the sale price
  UPDATE public.products
  SET sale_price = CASE WHEN _price > 0 THEN _price ELSE sale_price END,$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.process_quick_purchase_atomic(uuid, jsonb)'::regprocedure), E'\r', '') INTO _src;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: process_quick_purchase_atomic has % occurrences of the target (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;

-- no direct partner write from the app (server functions are not affected)
CREATE OR REPLACE FUNCTION public.guard_partners_direct_write()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  IF public._direct_client_write() THEN
    RAISE EXCEPTION 'بيانات الشركاء تُعدَّل عبر العمليات الذرية فقط: حدّث التطبيق' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;
REVOKE EXECUTE ON FUNCTION public.guard_partners_direct_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0a_guard_partners_direct_write ON public.partners;
CREATE TRIGGER a0a_guard_partners_direct_write BEFORE INSERT OR UPDATE OR DELETE ON public.partners
  FOR EACH ROW EXECUTE FUNCTION public.guard_partners_direct_write();

-- no direct price/cost change from the app (new products keep their prices on INSERT)
CREATE OR REPLACE FUNCTION public.guard_products_direct_prices()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  -- process_quick_purchase_atomic (SECURITY INVOKER) updates the sale price it was given and marks it with a
  -- transaction-local flag only server code can set
  IF public._direct_client_write() AND COALESCE(current_setting('app.product_rpc', true), '') <> 'on'
     AND (NEW.cost_price IS DISTINCT FROM OLD.cost_price
     OR NEW.sale_price IS DISTINCT FROM OLD.sale_price OR NEW.bulk_cost_price IS DISTINCT FROM OLD.bulk_cost_price
     OR NEW.bulk_sale_price IS DISTINCT FROM OLD.bulk_sale_price OR NEW.labor_cost IS DISTINCT FROM OLD.labor_cost) THEN
    RAISE EXCEPTION 'تعديل الأسعار والكلفة يتم عبر العملية الذرية فقط: حدّث التطبيق' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE EXECUTE ON FUNCTION public.guard_products_direct_prices() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0d_guard_products_direct_prices ON public.products;
CREATE TRIGGER a0d_guard_products_direct_prices BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_products_direct_prices();
