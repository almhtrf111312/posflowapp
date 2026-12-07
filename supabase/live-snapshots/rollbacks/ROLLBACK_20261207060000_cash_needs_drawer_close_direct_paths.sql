-- ROLLBACK of 20261207060000_cash_needs_drawer_close_direct_paths.sql (run only to undo that migration).
-- Restores: the sale wrapper without `_payment_method` (old signature, no no-drawer refusal), the maintenance function
-- without the no-drawer refusal, process_quick_purchase_atomic without the W-1 flag, the S-2 movement guard that lets the
-- app insert a movement directly, no maintenance-insert guard, and EXECUTE on process_pos_sale_atomic for app users.

DO $patch$
DECLARE
  _src text; _new text; _n int; _p record;
  _new_sig text := 'public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamp with time zone,text)';
BEGIN
  SELECT replace(pg_get_functiondef(_new_sig::regprocedure), E'\r', '') INTO _src;
  FOR _p IN SELECT * FROM (VALUES
      ($o$_sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone, _payment_method text DEFAULT NULL::text)
 RETURNS TABLE$o$,
       $n$_sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE$n$),
      ($o$  -- D-38 (owner 2026-12-07): cash the customer hands over must land in a drawer; a replay of a posted sale is not refused.
  IF _shift_id IS NULL AND COALESCE(_payment_method, 'cash') <> 'digital'
     AND ((v_is_cash AND COALESCE(_total, 0) > 0) OR v_is_down)
     AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.user_id = v_owner AND i.operation_id = trim(_operation_id)) THEN
    RAISE EXCEPTION 'لا يوجد صندوق يستلم هذا المبلغ النقدي: افتح وردية أولاً — العملية تنتظر المطابقة اليدوية (F-20)' USING ERRCODE = 'P0001';
  END IF;

  -- The shift is checked BEFORE the sale is written$o$,
       $n$  -- The shift is checked BEFORE the sale is written$n$)
    ) AS t(old_text, new_text)
  LOOP
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'rollback: sale wrapper has % occurrences of a target (expected 1)', _n; END IF;
    _src := replace(_src, _p.old_text, _p.new_text);
  END LOOP;
  EXECUTE 'DROP FUNCTION ' || _new_sig;
  EXECUTE _src;

  FOR _p IN SELECT * FROM (VALUES
      ('process_maintenance_invoice_atomic',
       $o$  -- D-38 (owner 2026-12-07): a cash invoice needs a drawer (replays returned above are not refused)
  IF _payment_type = 'cash' AND _shift_id IS NULL AND COALESCE(_service_price, 0) > 0 THEN
    RAISE EXCEPTION 'لا يوجد صندوق يستلم هذا المبلغ النقدي: افتح وردية أولاً — العملية تنتظر المطابقة اليدوية (F-20)' USING ERRCODE = 'P0001';
  END IF;
  -- F-20: the drawer shift is checked BEFORE anything is written$o$,
       $n$  -- F-20: the drawer shift is checked BEFORE anything is written$n$),
      ('process_quick_purchase_atomic',
       $o$    PERFORM set_config('app.drawer_rpc', 'on', true);  -- W-1: this server function may insert the movement
    INSERT INTO public.shift_transactions ($o$,
       $n$    INSERT INTO public.shift_transactions ($n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'rollback: function % not found', _p.fn; END IF;
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'rollback: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    EXECUTE replace(_src, _p.old_text, _p.new_text);
  END LOOP;
END $patch$;

REVOKE ALL ON FUNCTION public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_pos_sale_with_drawer_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,uuid,numeric,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_pos_sale_atomic(text,text,text,text,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid,jsonb,numeric,numeric,text,timestamptz) TO authenticated;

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

DROP TRIGGER IF EXISTS a0_guard_direct_maintenance_insert ON public.invoices;
DROP FUNCTION IF EXISTS public.guard_direct_maintenance_invoice_insert();
