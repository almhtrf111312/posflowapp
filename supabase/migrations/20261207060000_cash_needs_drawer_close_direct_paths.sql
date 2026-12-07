-- Owner decisions 2026-12-07 (answers to the w42 follow-up questions; «القاعدة الحية طبق الكل»):
--
-- (1) D-38 reversed (Q6 «الرفض. هذا مال داخل ولا يظهر في أي صندوق»): cash the customer hands over must land in a drawer.
--     process_pos_sale_with_drawer_atomic gains `_payment_method` ('cash' | 'digital'; NULL = cash) and refuses a cash sale
--     (total > 0) or a cash down payment with no shift; process_maintenance_invoice_atomic refuses a cash invoice (price > 0)
--     with no shift. A replay of an already posted sale/invoice is never refused. The message carries (F-20) so the offline
--     queue parks it for manual reconciliation instead of retrying forever. The app refuses first (cashWithoutDrawerRefusal).
--     The inner process_pos_sale_atomic is no longer executable by app users (it posted a cash sale with no drawer at all;
--     the app has called only the drawer wrapper since 2026-11-24).
-- (2) W-1 (Q5: every device runs w42 or later, the app is not on the market yet): a direct INSERT on shift_transactions from
--     the app is refused. Every app path posts movements through a SECURITY DEFINER function; process_quick_purchase_atomic
--     (SECURITY INVOKER) marks its own insert with a transaction-local flag that only server code can set.
-- (3) Old maintenance path closed (Q5): the app may no longer INSERT a maintenance invoice directly (pre-w42 versions wrote
--     invoice + line + debt + profit as 4 separate requests); process_maintenance_invoice_atomic is the only way.
--
-- Patches use an exact occurrence count (1); any mismatch aborts the whole migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207060000_cash_needs_drawer_close_direct_paths.sql

DO $patch$
DECLARE
  _src text; _new text; _n int; _p record;
  _old_sig text := 'public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamp with time zone)';
BEGIN
  -- (1a) sale wrapper: new parameter + refusal. The signature changes, so the old function is dropped and recreated.
  SELECT replace(pg_get_functiondef(_old_sig::regprocedure), E'\r', '') INTO _src;
  FOR _p IN SELECT * FROM (VALUES
      ($o$_sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE$o$,
       $n$_sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone, _payment_method text DEFAULT NULL::text)
 RETURNS TABLE$n$),
      ($o$  -- The shift is checked BEFORE the sale is written$o$,
       $n$  -- D-38 (owner 2026-12-07): cash the customer hands over must land in a drawer; a replay of a posted sale is not refused.
  IF _shift_id IS NULL AND COALESCE(_payment_method, 'cash') <> 'digital'
     AND ((v_is_cash AND COALESCE(_total, 0) > 0) OR v_is_down)
     AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.user_id = v_owner AND i.operation_id = trim(_operation_id)) THEN
    RAISE EXCEPTION 'لا يوجد صندوق يستلم هذا المبلغ النقدي: افتح وردية أولاً — العملية تنتظر المطابقة اليدوية (F-20)' USING ERRCODE = 'P0001';
  END IF;

  -- The shift is checked BEFORE the sale is written$n$)
    ) AS t(old_text, new_text)
  LOOP
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'patch: sale wrapper has % occurrences of a target (expected 1)', _n; END IF;
    _src := replace(_src, _p.old_text, _p.new_text);
  END LOOP;
  EXECUTE 'DROP FUNCTION ' || _old_sig;
  EXECUTE _src;

  -- (1b) maintenance + (2) quick purchase flag
  FOR _p IN SELECT * FROM (VALUES
      ('process_maintenance_invoice_atomic',
       $o$  -- F-20: the drawer shift is checked BEFORE anything is written$o$,
       $n$  -- D-38 (owner 2026-12-07): a cash invoice needs a drawer (replays returned above are not refused)
  IF _payment_type = 'cash' AND _shift_id IS NULL AND COALESCE(_service_price, 0) > 0 THEN
    RAISE EXCEPTION 'لا يوجد صندوق يستلم هذا المبلغ النقدي: افتح وردية أولاً — العملية تنتظر المطابقة اليدوية (F-20)' USING ERRCODE = 'P0001';
  END IF;
  -- F-20: the drawer shift is checked BEFORE anything is written$n$),
      ('process_quick_purchase_atomic',
       $o$    INSERT INTO public.shift_transactions ($o$,
       $n$    PERFORM set_config('app.drawer_rpc', 'on', true);  -- W-1: this server function may insert the movement
    INSERT INTO public.shift_transactions ($n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'patch: function % not found', _p.fn; END IF;
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'patch: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    _new := replace(_src, _p.old_text, _p.new_text);
    EXECUTE _new;
  END LOOP;
END $patch$;

REVOKE ALL ON FUNCTION public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamptz,text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.process_pos_sale_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,timestamptz) FROM PUBLIC, anon, authenticated;

-- (2) W-1: no direct movement insert from the app
CREATE OR REPLACE FUNCTION public.guard_shift_transactions_direct()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _shift record;
BEGIN
  IF NOT public._direct_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'حركات الصندوق سجل ثابت: لا تعديل ولا حذف مباشر' USING ERRCODE = '42501';
  END IF;
  -- W-1 (owner 2026-12-07): movements are posted by the atomic server functions only
  IF COALESCE(current_setting('app.drawer_rpc', true), '') <> 'on' THEN
    RAISE EXCEPTION 'حركات الصندوق تُسجَّل عبر العمليات الذرية فقط: حدّث التطبيق' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(NEW.amount, 0) <= 0 THEN
    RAISE EXCEPTION 'مبلغ حركة الصندوق يجب أن يكون أكبر من الصفر' USING ERRCODE = '23514';
  END IF;
  SELECT id, user_id, closed_at INTO _shift FROM public.cash_shifts WHERE id = NEW.shift_id;
  IF NOT FOUND OR _shift.user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'الوردية غير موجودة لهذا المتجر' USING ERRCODE = '42501';
  END IF;
  IF _shift.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'حركة لوردية مغلقة: تبقى معلقة للمطابقة اليدوية من المالك (F-20)' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

-- (3) the old maintenance path: no direct maintenance invoice insert from the app
CREATE OR REPLACE FUNCTION public.guard_direct_maintenance_invoice_insert()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  IF public._direct_client_write() AND NEW.invoice_type = 'maintenance' THEN
    RAISE EXCEPTION 'فاتورة الصيانة تُسجَّل عبر العملية الذرية فقط: حدّث التطبيق' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE EXECUTE ON FUNCTION public.guard_direct_maintenance_invoice_insert() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_guard_direct_maintenance_insert ON public.invoices;
CREATE TRIGGER a0_guard_direct_maintenance_insert BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_maintenance_invoice_insert();
