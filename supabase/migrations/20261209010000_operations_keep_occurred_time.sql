-- W-19 (owner 2026-12-09: «التاريخ اللي راح ينحفظ على السحابة هو تاريخ كتابة الحركة، شو ما كانت»).
-- Every operation the app may upload late (offline queue) keeps the time it was MADE, like the sale (_sale_at) and the
-- currency exchange (_occurred_at, D-51): each function below gains a last argument `_occurred_at timestamptz DEFAULT NULL`.
-- The time is clamped exactly like D-51: never later than now, never before the drawer shift opened (and a shift close
-- never before its last movement), and when it falls in a CLOSED accounting period (each closure's own timezone) the
-- posting time is used. It is held for the transaction only (app.occurred_at) and every row the operation writes in the
-- ledger tables is stamped with it (trigger a00_stamp_operation_time); event times inside the functions (closed_at,
-- reversed_at, finalized_at, history createdAt) use it too; bookkeeping times (updated_at) stay now().
-- NULL (online call, older app versions, nested calls) = now, exactly as before. Money, stock, drawer and profit logic unchanged.
-- Sales and maintenance invoices (_sale_at) use the same clamp (their closed-period check now uses each closure's timezone,
-- like D-51) and hold it too, and the server profit event (invoice_accounting_events.posted_at) takes the operation time.
-- Generated from the live definitions (md5 checked); rollback: supabase/live-snapshots/ROLLBACK_20261209010000_operations_keep_occurred_time.sql

CREATE OR REPLACE FUNCTION public._operation_time()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(NULLIF(current_setting('app.occurred_at', true), '')::timestamptz, now())
$function$;

CREATE OR REPLACE FUNCTION public._begin_operation_time(_owner uuid, _occurred_at timestamp with time zone, _shift_id uuid DEFAULT NULL::uuid, _not_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _ts timestamptz; _opened timestamptz;
BEGIN
  -- No time given (online call, older app, or an operation called inside another one): keep the current one.
  IF _occurred_at IS NULL OR _owner IS NULL THEN
    RETURN public._operation_time();
  END IF;
  _ts := LEAST(_occurred_at, now());
  IF _shift_id IS NOT NULL THEN
    SELECT opened_at INTO _opened FROM public.cash_shifts WHERE id = _shift_id AND user_id = _owner;
    IF _opened IS NOT NULL AND _ts < _opened THEN _ts := _opened; END IF;
  END IF;
  IF _not_before IS NOT NULL AND _ts < _not_before THEN _ts := LEAST(_not_before, now()); END IF;
  -- Same period lock as close_accounting_period, held before the time is chosen (D-51 follow-up).
  PERFORM pg_advisory_xact_lock_shared(hashtext('close_accounting_period:' || _owner::text));
  IF EXISTS (SELECT 1 FROM public.accounting_period_closures c WHERE c.user_id = _owner
             AND (_ts AT TIME ZONE COALESCE(c.closing_timezone, 'UTC'))::date BETWEEN c.period_start AND c.period_end) THEN
    _ts := now();
  END IF;
  PERFORM set_config('app.occurred_at', to_char(_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), true);
  RETURN _ts;
END $function$;

CREATE OR REPLACE FUNCTION public._stamp_operation_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _v text := NULLIF(current_setting('app.occurred_at', true), ''); _j jsonb; _patch jsonb := '{}'::jsonb;
BEGIN
  IF _v IS NULL THEN RETURN NEW; END IF;
  _j := to_jsonb(NEW);
  IF _j ? 'created_at' THEN _patch := _patch || jsonb_build_object('created_at', _v); END IF;
  IF _j ? 'recorded_at' THEN _patch := _patch || jsonb_build_object('recorded_at', _v); END IF;
  IF _j ? 'written_off_at' THEN _patch := _patch || jsonb_build_object('written_off_at', _v); END IF;
  NEW := jsonb_populate_record(NEW, _patch);
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public._begin_operation_time(uuid, timestamp with time zone, uuid, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._begin_operation_time(uuid, timestamp with time zone, uuid, timestamp with time zone) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._stamp_operation_time() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.shift_transactions;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.shift_transactions FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.debt_payments;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.debt_payments FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.expenses;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.debts;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.debts FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.debt_writeoffs;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.debt_writeoffs FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.customer_credit_ledger;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.customer_credit_ledger FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.activity_log;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.activity_log FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.profit_records;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.profit_records FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.purchase_invoices;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.purchase_invoices FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.supplier_ledger_entries;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.supplier_ledger_entries FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.product_serial_events;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.product_serial_events FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();
DROP TRIGGER IF EXISTS a00_stamp_operation_time ON public.stock_movements;
CREATE TRIGGER a00_stamp_operation_time BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public._stamp_operation_time();

-- add_expense_atomic
DROP FUNCTION IF EXISTS public.add_expense_atomic(_operation_id text, _expense_type text, _amount numeric, _description text, _date date, _notes text, _shift_id uuid, _paid_from text, _original_currency text, _original_amount numeric, _exchange_rate numeric);
CREATE FUNCTION public.add_expense_atomic(_operation_id text, _expense_type text, _amount numeric, _description text DEFAULT NULL::text, _date date DEFAULT CURRENT_DATE, _notes text DEFAULT NULL::text, _shift_id uuid DEFAULT NULL::uuid, _paid_from text DEFAULT NULL::text, _original_currency text DEFAULT 'USD'::text, _original_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT 1, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _owner uuid;
  _op_uuid uuid;
  _amt numeric := round(coalesce(_amount, 0), 8);
  _orig_ccy text := upper(COALESCE(NULLIF(trim(_original_currency), ''), 'USD'));
  _orig_rate numeric;
  _orig_amt numeric;
  _target_shift_id uuid := NULL;
  _dist jsonb := '[]'::jsonb;
  p record;
  _pct numeric;
  _part numeric;
  _pct_before numeric := 0;
  _cat_total numeric := 0;
  _remaining_amt numeric := 0;
  _drawer boolean := _shift_id IS NOT NULL OR lower(COALESCE(trim(_paid_from), '')) = 'drawer';
  _request jsonb;
  _previous_request jsonb;
  _result jsonb;
BEGIN
  PERFORM set_config('app.partner_source', 'add_expense_atomic', true);
  IF _uid IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF _amt <= 0 OR _amt::text IN ('NaN', 'Infinity', '-Infinity') THEN RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر'; END IF;

  _owner := public.get_owner_id(_uid);
  IF _owner IS NULL THEN RAISE EXCEPTION 'لم يتم العثور على حساب المالك'; END IF;

  IF NULLIF(trim(COALESCE(_operation_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'معرّف العملية مطلوب';
  END IF;

  BEGIN
    _op_uuid := trim(_operation_id)::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    -- Deterministic UUID so retries with a non-UUID _operation_id remain idempotent
    _op_uuid := md5(_owner::text || ':expense:' || trim(_operation_id))::uuid;
  END;

  IF _original_amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR _exchange_rate::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'مبلغ المصروف أو سعر الصرف غير صالح';
  END IF;

  -- Resolve currency metadata
  IF _orig_ccy = 'USD' THEN
    _orig_rate := 1;
    _orig_amt := COALESCE(NULLIF(_original_amount, 0), _amt);
  ELSE
    _orig_rate := COALESCE(_exchange_rate, 0);
    IF _orig_rate <= 0 THEN
      RAISE EXCEPTION 'سعر الصرف غير صالح للعملة %', _orig_ccy;
    END IF;
    _orig_amt := COALESCE(NULLIF(_original_amount, 0), round(_amt * _orig_rate, 8));
  END IF;

  IF _orig_amt <= 0 OR abs(_orig_amt / _orig_rate - _amt) > 0.005 + 0.00005 / _orig_rate THEN
    RAISE EXCEPTION 'مبلغ المصروف الأصلي لا يطابق القيمة الدفترية وسعر الصرف';
  END IF;
  IF _drawer AND _shift_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الوردية الأصلية لتسجيل مصروف من الصندوق';
  END IF;
  IF _shift_id IS NOT NULL AND NULLIF(trim(_paid_from), '') IS NOT NULL AND lower(trim(_paid_from)) <> 'drawer' THEN
    RAISE EXCEPTION 'مصدر المصروف لا يطابق الوردية';
  END IF;

  _request := jsonb_build_object(
    'expense_type', _expense_type, 'amount', _amt, 'description', _description,
    'date', COALESCE(_date, CURRENT_DATE), 'notes', _notes, 'shift_id', _shift_id,
    'original_currency', _orig_ccy, 'original_amount', _orig_amt, 'exchange_rate', _orig_rate
  );
  PERFORM pg_advisory_xact_lock(hashtext('expense_op:' || _op_uuid::text));
  SELECT request, result INTO _previous_request, _result
    FROM public.accounting_rpc_receipts
   WHERE user_id = _owner AND kind = 'expense_add' AND operation_id = _op_uuid::text;
  IF FOUND THEN
    IF _previous_request IS DISTINCT FROM _request THEN
      RAISE EXCEPTION 'معرّف المصروف مرتبط بطلب مختلف';
    END IF;
    RETURN _result || jsonb_build_object('already_processed', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.expenses WHERE id = _op_uuid AND user_id = _owner) THEN
    RAISE EXCEPTION 'تم ترحيل معرّف المصروف سابقاً دون إيصال كامل. راجع سجل المصروف قبل إعادة المحاولة';
  END IF;

  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(_owner, COALESCE(_date, CURRENT_DATE), 'تسجيل مصروف');
  IF _drawer THEN
    SELECT id INTO _target_shift_id FROM public.cash_shifts
     WHERE id = _shift_id AND user_id = _owner AND closed_at IS NULL
       AND (cashier_id = _uid OR is_general OR public.is_store_owner(_uid))
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الوردية غير موجودة أو مغلقة أو لا تتبع لهذا المستخدم';
    END IF;
  END IF;

  PERFORM 1 FROM public.partners WHERE user_id = _owner ORDER BY id FOR UPDATE;

  -- KD-08 / D-09 (owner decision, 2026-11-23), applies to NEW expenses only.
  -- Step 1: category partners (access_all = false) pay their expense share of the TOTAL, taken off the top.
  FOR p IN
    SELECT * FROM public.partners
    WHERE user_id = _owner AND COALESCE(access_all, false) = false AND COALESCE(expense_share_percentage, 0) > 0
    ORDER BY id
  LOOP
    _pct := p.expense_share_percentage;
    _part := round(_amt * _pct / 100, 8);
    IF _part > 0 THEN
      _cat_total := _cat_total + _part;
      _dist := _dist || jsonb_build_object(
        'partnerId', p.id,
        'partnerName', p.name,
        'amount', _part,
        'percentage', _pct,
        'pool', 'category'
      );

        UPDATE public.partners SET
          current_balance = round(coalesce(current_balance, 0) - _part, 8),
          expense_history = coalesce(expense_history, '[]'::jsonb) || jsonb_build_object(
            'expenseId', _op_uuid::text,
            'type', _expense_type,
            'amount', _part,
            'date', coalesce(_date, CURRENT_DATE),
            'notes', coalesce(_notes, _description, ''),
            'createdAt', public._operation_time()
          ),
          updated_at = now()
        WHERE id = p.id;
    END IF;
  END LOOP;

  -- Step 2: general partners (access_all = true) pay their percentage of what REMAINS after step 1.
  -- The store owner keeps the rest (no partner row); general percentages sum to at most 100.
  _remaining_amt := _amt - _cat_total;
  FOR p IN
    SELECT * FROM public.partners
    WHERE user_id = _owner AND COALESCE(access_all, false) = true AND COALESCE(expense_share_percentage, 0) > 0
    ORDER BY id
  LOOP
    _pct := p.expense_share_percentage;
    _part := round(_remaining_amt * (_pct_before + _pct) / 100, 8)
           - round(_remaining_amt * _pct_before / 100, 8);
    _pct_before := _pct_before + _pct;

    IF _part > 0 THEN
      _dist := _dist || jsonb_build_object(
        'partnerId', p.id,
        'partnerName', p.name,
        'amount', _part,
        'percentage', _pct,
        'pool', 'general'
      );

        UPDATE public.partners SET
          current_balance = round(coalesce(current_balance, 0) - _part, 8),
          expense_history = coalesce(expense_history, '[]'::jsonb) || jsonb_build_object(
            'expenseId', _op_uuid::text,
            'type', _expense_type,
            'amount', _part,
            'date', coalesce(_date, CURRENT_DATE),
            'notes', coalesce(_notes, _description, ''),
            'createdAt', public._operation_time()
          ),
          updated_at = now()
        WHERE id = p.id;
    END IF;
  END LOOP;

  INSERT INTO public.expenses(
    id, user_id, expense_type, amount, description, date, notes, distributions, cashier_id,
    original_currency, original_amount, exchange_rate
  ) VALUES (
    _op_uuid, _owner, _expense_type, _amt, _description, coalesce(_date, CURRENT_DATE), _notes, _dist, _uid,
    _orig_ccy, _orig_amt, _orig_rate
  );

  IF _target_shift_id IS NOT NULL THEN
    INSERT INTO public.shift_transactions(
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, reference_id, notes
    ) VALUES (
      _target_shift_id, _owner, 'expense', _amt,
      _orig_ccy, _orig_amt, _orig_rate,
      _op_uuid::text,
      COALESCE(NULLIF(trim(_notes), ''), NULLIF(trim(_description), ''), _expense_type)
    );

    IF FOUND THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) - _amt, 8),
             updated_at = now()
       WHERE id = _target_shift_id
         AND user_id = _owner
         AND closed_at IS NULL;
    END IF;
  END IF;

  _result := jsonb_build_object(
    'success', true,
    'already_processed', false,
    'id', _op_uuid,
    'distributions', _dist,
    'shift_id', _target_shift_id
  );
  INSERT INTO public.accounting_rpc_receipts(user_id, kind, operation_id, request, result)
  VALUES (_owner, 'expense_add', _op_uuid::text, _request, _result);
  RETURN _result;
END;
$function$
;

REVOKE ALL ON FUNCTION public.add_expense_atomic(_operation_id text, _expense_type text, _amount numeric, _description text, _date date, _notes text, _shift_id uuid, _paid_from text, _original_currency text, _original_amount numeric, _exchange_rate numeric, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_expense_atomic(_operation_id text, _expense_type text, _amount numeric, _description text, _date date, _notes text, _shift_id uuid, _paid_from text, _original_currency text, _original_amount numeric, _exchange_rate numeric, timestamp with time zone) TO authenticated, service_role;

-- adjust_stock_atomic
DROP FUNCTION IF EXISTS public.adjust_stock_atomic(_operation_id text, _product_id uuid, _new_quantity numeric, _seen_quantity numeric, _reason text, _source text);
CREATE FUNCTION public.adjust_stock_atomic(_operation_id text, _product_id uuid, _new_quantity numeric, _seen_quantity numeric DEFAULT NULL::numeric, _reason text DEFAULT NULL::text, _source text DEFAULT 'manual_adjustment'::text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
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
  PERFORM public._begin_operation_time(_owner, _occurred_at, NULL);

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
END $function$
;

REVOKE ALL ON FUNCTION public.adjust_stock_atomic(_operation_id text, _product_id uuid, _new_quantity numeric, _seen_quantity numeric, _reason text, _source text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock_atomic(_operation_id text, _product_id uuid, _new_quantity numeric, _seen_quantity numeric, _reason text, _source text, timestamp with time zone) TO authenticated, service_role;

-- apply_store_credit_to_debt_atomic
DROP FUNCTION IF EXISTS public.apply_store_credit_to_debt_atomic(_debt_id uuid, _amount numeric, _operation_id text);
CREATE FUNCTION public.apply_store_credit_to_debt_atomic(_debt_id uuid, _amount numeric, _operation_id text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _o uuid := public._credit_actor(false); _d public.debts%ROWTYPE; _bal numeric; _res jsonb; _existing uuid;
BEGIN
  IF COALESCE(_amount,0) <= 0 THEN RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر'; END IF;
  IF COALESCE(length(_operation_id),0) < 8 THEN RAISE EXCEPTION 'معرّف العملية غير صالح'; END IF;
  SELECT * INTO _d FROM public.debts WHERE id=_debt_id AND user_id=_o FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الدين غير موجود'; END IF;
  PERFORM public._begin_operation_time(_o, _occurred_at, NULL);
  IF _d.customer_id IS NULL THEN RAISE EXCEPTION 'الدين غير مرتبط بعميل مسجّل'; END IF;
  PERFORM 1 FROM public.customers WHERE id=_d.customer_id FOR UPDATE;
  SELECT id INTO _existing FROM public.customer_credit_ledger WHERE user_id=_o AND operation_id=_operation_id AND entry_type='spend';
  IF _existing IS NOT NULL THEN RETURN jsonb_build_object('success',true,'already_processed',true); END IF;
  SELECT COALESCE(SUM(amount),0) INTO _bal FROM public.customer_credit_ledger WHERE customer_id=_d.customer_id;
  IF round(_amount, 8) > round(_bal, 8) THEN RAISE EXCEPTION 'رصيد العميل (%) أقل من المبلغ المطلوب', round(_bal,2); END IF;
  _res := public.record_debt_payment_atomic(_debt_id, _amount, 'credit:'||_operation_id, NULL, NULL, NULL, NULL, 'transfer');
  INSERT INTO public.customer_credit_ledger(user_id,customer_id,entry_type,amount,debt_id,reason,operation_id,created_by)
  VALUES (_o,_d.customer_id,'spend',-round(_amount,8),_debt_id,'تسديد دين من رصيد العميل',_operation_id,auth.uid());
  PERFORM public.recalc_customer_open_debt(_o,_d.customer_id);
  RETURN _res;
END $function$
;

REVOKE ALL ON FUNCTION public.apply_store_credit_to_debt_atomic(_debt_id uuid, _amount numeric, _operation_id text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_store_credit_to_debt_atomic(_debt_id uuid, _amount numeric, _operation_id text, timestamp with time zone) TO authenticated, service_role;

-- close_cash_shift_atomic
DROP FUNCTION IF EXISTS public.close_cash_shift_atomic(_shift_id uuid, _actual_balance numeric, _variance_reason text, _decision text, _counts jsonb);
CREATE FUNCTION public.close_cash_shift_atomic(_shift_id uuid, _actual_balance numeric, _variance_reason text DEFAULT NULL::text, _decision text DEFAULT 'accept'::text, _counts jsonb DEFAULT NULL::jsonb, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid := public.get_owner_id(_caller);
  _shift record;
  _tol numeric := 1;
  _open jsonb;
  _codes text[];
  _c text; _opening_rate numeric; _stored_rate numeric; _rate numeric; _exp numeric; _cnt numeric; _var numeric; _var_usd numeric;
  _details jsonb := '[]'::jsonb;
  _tot_exp_usd numeric := 0; _tot_cnt_usd numeric := 0; _tot_var_usd numeric := 0;
  _beyond boolean := false;
  _inflow numeric := 0; _outflow numeric := 0; _calc_expected numeric := 0; _variance numeric := 0;
  _status text := 'matched'; _dec text := 'none'; _has_counts boolean := (_counts IS NOT NULL AND jsonb_typeof(_counts)='array' AND jsonb_array_length(_counts) > 0);
  _d jsonb;
BEGIN
  IF _caller IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  SELECT * INTO _shift FROM public.cash_shifts WHERE id = _shift_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الوردية غير موجودة أو لا تتبع للمتجر'; END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id, (SELECT max(t.created_at) FROM public.shift_transactions t WHERE t.shift_id = _shift_id));
  IF _shift.closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'already_closed', true, 'shift_id', _shift_id);
  END IF;
  SELECT COALESCE(shift_variance_tolerance_usd, 1) INTO _tol FROM public.store_settings WHERE user_id = _owner LIMIT 1;
  _tol := COALESCE(_tol, 1);
  _open := COALESCE(_shift.opening_by_currency, jsonb_build_object('USD', COALESCE(_shift.opening_balance,0)));

  IF _has_counts THEN
    _codes := ARRAY(SELECT DISTINCT c FROM (
        SELECT jsonb_object_keys(_open) AS c
        UNION SELECT upper(COALESCE(currency,'USD')) FROM public.shift_transactions WHERE shift_id = _shift_id
        UNION SELECT upper(e->>'code') FROM jsonb_array_elements(_counts) e) s WHERE c IS NOT NULL);
    FOREACH _c IN ARRAY _codes LOOP
      _rate := NULLIF((SELECT (e->>'rate')::numeric FROM jsonb_array_elements(_counts) e WHERE upper(e->>'code') = _c LIMIT 1), 0);
      -- Prefer shift opening_exchange_rates snapshot over live store_settings.exchange_rates
      _opening_rate := NULLIF((_shift.opening_exchange_rates->>_c)::numeric, 0);
      IF _opening_rate IS NOT NULL AND _opening_rate > 0 THEN
        _rate := _opening_rate;
      ELSE
        SELECT NULLIF((ss.exchange_rates->>_c)::numeric, 0)
          INTO _stored_rate
          FROM public.store_settings ss
         WHERE ss.user_id = _shift.user_id
         LIMIT 1;
        IF _stored_rate IS NOT NULL AND _stored_rate > 0 THEN
          _rate := _stored_rate;
        END IF;
      END IF;
      IF _c = 'USD' THEN _rate := 1; END IF;
      IF _rate IS NULL THEN
        SELECT exchange_rate INTO _rate FROM public.shift_transactions WHERE shift_id=_shift_id AND upper(COALESCE(currency,'USD'))=_c AND exchange_rate > 0 ORDER BY created_at DESC LIMIT 1;
      END IF;
      IF _rate IS NULL OR _rate <= 0 THEN RAISE EXCEPTION 'سعر صرف العملة % غير متوفر', _c; END IF;
      _exp := COALESCE((_open->>_c)::numeric, 0) + COALESCE((
        SELECT SUM(CASE
            WHEN type IN ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in') THEN COALESCE(currency_amount, amount)
            WHEN type IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out','transfer_out') THEN -COALESCE(currency_amount, amount)
            ELSE 0 END)
        FROM public.shift_transactions WHERE shift_id = _shift_id AND upper(COALESCE(currency,'USD')) = _c), 0);
      _cnt := COALESCE((SELECT (e->>'counted')::numeric FROM jsonb_array_elements(_counts) e WHERE upper(e->>'code') = _c LIMIT 1), 0);
      _var := round(_cnt - _exp, 4);
      _var_usd := round(_var / _rate, 4);
      _tot_exp_usd := _tot_exp_usd + _exp / _rate; _tot_cnt_usd := _tot_cnt_usd + _cnt / _rate; _tot_var_usd := _tot_var_usd + _var_usd;
      IF abs(_var_usd) > _tol THEN _beyond := true; END IF;
      _details := _details || jsonb_build_object('code', _c, 'rate', _rate, 'expected', round(_exp,4), 'counted', round(_cnt,4), 'variance', _var, 'variance_usd', _var_usd);
    END LOOP;
    IF abs(_tot_var_usd) > _tol THEN _beyond := true; END IF;
    _calc_expected := round(_tot_exp_usd, 2);
    _variance := round(_tot_var_usd, 2);
  ELSE
    SELECT COALESCE(SUM(amount),0) INTO _inflow FROM public.shift_transactions WHERE shift_id=_shift_id AND type IN ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in');
    SELECT COALESCE(SUM(amount),0) INTO _outflow FROM public.shift_transactions WHERE shift_id=_shift_id AND type IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out','transfer_out');
    _calc_expected := round(COALESCE(_shift.opening_balance,0) + _inflow - _outflow, 2);
    _variance := round(COALESCE(_actual_balance,0) - _calc_expected, 2);
    _beyond := abs(_variance) > _tol;
    _details := jsonb_build_array(jsonb_build_object('code','USD','rate',1,'expected',_calc_expected,'counted',round(COALESCE(_actual_balance,0),2),'variance',_variance,'variance_usd',_variance));
  END IF;

  IF NOT _beyond THEN
    _dec := CASE WHEN abs(_variance) >= 0.01 OR _has_counts AND _tot_var_usd <> 0 THEN 'within_tolerance' ELSE 'none' END;
    _status := 'matched';
  ELSIF _decision = 'defer' THEN
    _dec := 'deferred'; _status := 'pending';
  ELSE
    _dec := 'accepted';
    _status := CASE WHEN _variance_reason IS NOT NULL AND length(trim(_variance_reason)) > 0 THEN 'matched' ELSE 'unmatched' END;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_details) d WHERE (d->>'variance')::numeric <> 0) THEN
      PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'إقفال الوردية');
    END IF;
    FOR _d IN SELECT * FROM jsonb_array_elements(_details) LOOP
      IF (_d->>'variance')::numeric <> 0 THEN
        INSERT INTO public.shift_transactions(shift_id,user_id,type,amount,currency,currency_amount,exchange_rate,notes,created_at)
        VALUES (_shift_id,_owner, CASE WHEN (_d->>'variance')::numeric > 0 THEN 'surplus' ELSE 'shortage' END,
                abs((_d->>'variance_usd')::numeric), _d->>'code', abs((_d->>'variance')::numeric), (_d->>'rate')::numeric,
                CASE WHEN (_d->>'variance')::numeric > 0 THEN 'فائض صندوق عند الإقفال: ' ELSE 'عجز صندوق عند الإقفال: ' END || COALESCE(_variance_reason,''), public._operation_time());
      END IF;
    END LOOP;
  END IF;

  UPDATE public.cash_shifts SET closed_at = public._operation_time(), expected_balance = _calc_expected,
         actual_balance = CASE WHEN _has_counts THEN round(_tot_cnt_usd,2) ELSE round(COALESCE(_actual_balance,0),2) END,
         variance = _variance, variance_reason = _variance_reason, reconciliation_status = _status,
         currency_counts = _details, variance_decision = _dec, updated_at = now()
   WHERE id = _shift_id;

  RETURN jsonb_build_object('success', true, 'shift_id', _shift_id, 'expected_balance', _calc_expected,
    'variance', _variance, 'status', _status, 'decision', _dec, 'tolerance_usd', _tol, 'currencies', _details);
END;
$function$
;

REVOKE ALL ON FUNCTION public.close_cash_shift_atomic(_shift_id uuid, _actual_balance numeric, _variance_reason text, _decision text, _counts jsonb, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_cash_shift_atomic(_shift_id uuid, _actual_balance numeric, _variance_reason text, _decision text, _counts jsonb, timestamp with time zone) TO authenticated, service_role;

-- create_manual_debt_atomic
DROP FUNCTION IF EXISTS public.create_manual_debt_atomic(_id uuid, _invoice_id text, _customer_name text, _customer_phone text, _total_debt numeric, _due_date date, _notes text, _is_cash_debt boolean);
CREATE FUNCTION public.create_manual_debt_atomic(_id uuid, _invoice_id text, _customer_name text, _customer_phone text, _total_debt numeric, _due_date date DEFAULT NULL::date, _notes text DEFAULT NULL::text, _is_cash_debt boolean DEFAULT true, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _total numeric := round(COALESCE(_total_debt, 0)::numeric, 8);
  _row public.debts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF _id IS NULL THEN RAISE EXCEPTION 'معرّف الدين مطلوب'; END IF;
  -- Replay of the same client id: return the stored row, write nothing.
  SELECT * INTO _row FROM public.debts WHERE id = _id;
  IF FOUND THEN
    IF _row.user_id <> _owner THEN RAISE EXCEPTION 'غير مصرح'; END IF;
    RETURN to_jsonb(_row) || jsonb_build_object('replayed', true);
  END IF;
  IF _total <= 0 THEN RAISE EXCEPTION 'أدخل مبلغًا صحيحًا أكبر من الصفر'; END IF;
  IF NULLIF(trim(COALESCE(_customer_name, '')), '') IS NULL THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, NULL);
  PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'إنشاء دين');
  INSERT INTO public.debts(id, user_id, invoice_id, customer_name, customer_phone, total_debt, total_paid, remaining_debt,
                           due_date, status, notes, is_cash_debt, cashier_id)
  VALUES (_id, _owner, NULLIF(trim(COALESCE(_invoice_id, '')), ''), trim(_customer_name), NULLIF(trim(COALESCE(_customer_phone, '')), ''),
          _total, 0, _total, _due_date, CASE WHEN _due_date IS NOT NULL AND _due_date < CURRENT_DATE THEN 'overdue' ELSE 'due' END,
          NULLIF(_notes, ''), COALESCE(_is_cash_debt, true), auth.uid())
  RETURNING * INTO _row;
  RETURN to_jsonb(_row) || jsonb_build_object('replayed', false);
END $function$
;

REVOKE ALL ON FUNCTION public.create_manual_debt_atomic(_id uuid, _invoice_id text, _customer_name text, _customer_phone text, _total_debt numeric, _due_date date, _notes text, _is_cash_debt boolean, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_manual_debt_atomic(_id uuid, _invoice_id text, _customer_name text, _customer_phone text, _total_debt numeric, _due_date date, _notes text, _is_cash_debt boolean, timestamp with time zone) TO authenticated, service_role;

-- delete_expense_atomic
DROP FUNCTION IF EXISTS public.delete_expense_atomic(_expense_id uuid, _reason text, _shift_id uuid);
CREATE FUNCTION public.delete_expense_atomic(_expense_id uuid, _reason text DEFAULT 'إلغاء مصروف'::text, _shift_id uuid DEFAULT NULL::uuid, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid := public.get_owner_id(_caller);
  _exp public.expenses%ROWTYPE;
  _item jsonb;
  _partner_id uuid;
  _part_amount numeric;
  _active_shift_id uuid;
  _orig_tx record;
  _refund_amt numeric;
  _cash_refunded boolean := false;
  _posted_at timestamptz;
BEGIN
  PERFORM set_config('app.partner_source', 'delete_expense_atomic', true);
  IF _caller IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;

  SELECT * INTO _exp FROM public.expenses WHERE id = _expense_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'المصروف غير موجود', 'cash_refunded', false);
  END IF;

  IF COALESCE(_exp.is_reversed, false) = true THEN
    RETURN jsonb_build_object('success', true, 'already_reversed', true, 'cash_refunded', false);
  END IF;

  _posted_at := public._begin_operation_time(_owner, _occurred_at, _shift_id);
  PERFORM public._assert_accounting_posting_open(_owner, _posted_at, 'عكس مصروف');

  -- Look up original shift expense transaction to preserve original currency & require an open shift for drawer expenses
  SELECT st.amount, st.currency, st.currency_amount, st.exchange_rate
    INTO _orig_tx
    FROM public.shift_transactions st
   WHERE st.user_id = _owner
     AND st.type = 'expense'
     AND st.reference_id = _expense_id::text
   ORDER BY st.created_at DESC
   LIMIT 1;

  IF FOUND THEN
    IF _shift_id IS NULL THEN
      RAISE EXCEPTION 'يجب تحديد الوردية المفتوحة لاسترجاع مصروف مدفوع من الصندوق';
    END IF;
    SELECT id INTO _active_shift_id
      FROM public.cash_shifts
     WHERE id = _shift_id AND user_id = _owner AND closed_at IS NULL
       AND (cashier_id = _caller OR is_general OR public.is_store_owner(_caller))
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الوردية المحددة غير موجودة أو مغلقة أو لا تتبع لهذا المستخدم';
    END IF;

    _refund_amt := COALESCE(_orig_tx.amount, _exp.amount);

    INSERT INTO public.shift_transactions(
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, reference_id, notes
    ) VALUES (
      _active_shift_id, _owner, 'expense_refund',
      _refund_amt,
      COALESCE(_orig_tx.currency, 'USD'),
      COALESCE(_orig_tx.currency_amount, _orig_tx.amount, _exp.amount),
      COALESCE(_orig_tx.exchange_rate, 1),
      _expense_id::text,
      'إلغاء واسترجاع مصروف: ' || COALESCE(_reason, '')
    )
    ON CONFLICT (shift_id, type, reference_id) DO NOTHING;

    IF FOUND THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) + _refund_amt, 8),
             updated_at = now()
       WHERE id = _active_shift_id AND user_id = _owner AND closed_at IS NULL;
      _cash_refunded := true;
    END IF;
  END IF;

  IF _exp.distributions IS NOT NULL AND jsonb_array_length(_exp.distributions) > 0 THEN
    FOR _item IN
      SELECT value FROM jsonb_array_elements(_exp.distributions)
       ORDER BY (value->>'partnerId')::uuid
    LOOP
      _partner_id := (_item->>'partnerId')::uuid;
      _part_amount := COALESCE((_item->>'amount')::numeric, 0);

      IF _partner_id IS NOT NULL AND _part_amount > 0 THEN
        UPDATE public.partners SET
          current_balance = round(COALESCE(current_balance, 0) + _part_amount, 8),
          expense_history = (
            SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
            FROM jsonb_array_elements(COALESCE(expense_history, '[]'::jsonb)) elem
            WHERE elem->>'expenseId' <> _expense_id::text
          ),
          updated_at = now()
        WHERE id = _partner_id AND user_id = _owner;
      END IF;
    END LOOP;
  END IF;

  PERFORM set_config('app.internal_expense_reverse', '1', true);

  UPDATE public.expenses SET
    is_reversed = true,
    reversed_at = _posted_at,
    reversed_by = _caller,
    reversed_reason = _reason
  WHERE id = _expense_id;

  RETURN jsonb_build_object(
    'success', true,
    'expense_id', _expense_id,
    'amount', _exp.amount,
    'expense_type', _exp.expense_type,
    'cash_refunded', _cash_refunded,
    'shift_id', _active_shift_id,
    'cash_amount', CASE WHEN _cash_refunded THEN _refund_amt END,
    'cash_currency', CASE WHEN _cash_refunded THEN COALESCE(_orig_tx.currency, 'USD') END,
    'cash_currency_amount', CASE WHEN _cash_refunded THEN COALESCE(_orig_tx.currency_amount, _orig_tx.amount, _exp.amount) END
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.delete_expense_atomic(_expense_id uuid, _reason text, _shift_id uuid, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_expense_atomic(_expense_id uuid, _reason text, _shift_id uuid, timestamp with time zone) TO authenticated, service_role;

-- finalize_purchase_invoice_atomic
DROP FUNCTION IF EXISTS public.finalize_purchase_invoice_atomic(_invoice_id uuid);
CREATE FUNCTION public.finalize_purchase_invoice_atomic(_invoice_id uuid, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _inv public.purchase_invoices%ROWTYPE;
  _it record;
  _pid uuid;
  _old_cost numeric;
  _no_inventory boolean := false;
  _hist jsonb;
  _count integer := 0;
  _total_qty numeric := 0;
  _grand_total numeric := 0;
BEGIN
  IF _caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT (public.is_store_owner(_caller) OR public._caller_has_permission('purchases')) THEN
    RAISE EXCEPTION 'اعتماد فاتورة الشراء مخصص لمالك المتجر فقط' USING ERRCODE = '42501';
  END IF;

  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Owner context is required';
  END IF;

  SELECT * INTO _inv
    FROM public.purchase_invoices
   WHERE id = _invoice_id AND user_id = _owner
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase invoice not found';
  END IF;

  IF _inv.status = 'finalized' THEN
    RETURN jsonb_build_object('success', true, 'already_finalized', true, 'invoice_id', _invoice_id);
  END IF;

  IF COALESCE(_inv.status, 'draft') NOT IN ('draft', 'reconciled') THEN
    RAISE EXCEPTION 'Purchase invoice cannot be finalized from status %', _inv.status;
  END IF;

  PERFORM public._begin_operation_time(_owner, _occurred_at, NULL);
  PERFORM public.assert_period_open(_owner, COALESCE(_inv.invoice_date::date, CURRENT_DATE), 'اعتماد فاتورة شراء');

  -- FX tolerance cross-check for non-USD payments (drawer or external)
  IF COALESCE(_inv.amount_paid, 0) > 0
     AND upper(COALESCE(NULLIF(trim(_inv.paid_currency), ''), 'USD')) <> 'USD'
     AND COALESCE(_inv.paid_currency_amount, 0) > 0 THEN
    IF COALESCE(_inv.paid_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'سعر صرف عملة الدفع (%) غير صالح', _inv.paid_currency;
    END IF;
    IF abs(_inv.paid_currency_amount - (_inv.amount_paid * _inv.paid_rate))
         > GREATEST(0.05, (_inv.amount_paid * _inv.paid_rate) * 0.01) THEN
      RAISE EXCEPTION 'مبلغ العملة المدفوعة (%) لا يتطابق مع المبلغ بالدولار وسعر الصرف (المتوقع %)',
        round(_inv.paid_currency_amount, 8),
        round(_inv.amount_paid * _inv.paid_rate, 8);
    END IF;
  END IF;

  SELECT COALESCE(s.store_type, 'general') IN ('bakery', 'repair')
    INTO _no_inventory
    FROM public.stores s
   WHERE s.user_id = _owner
   LIMIT 1;
  _no_inventory := COALESCE(_no_inventory, false);

  FOR _it IN
    SELECT * FROM public.purchase_invoice_items
     WHERE invoice_id = _invoice_id
     ORDER BY created_at, id
  LOOP
    _count := _count + 1;
    _total_qty := _total_qty + COALESCE(_it.quantity, 0);
    _grand_total := _grand_total + (COALESCE(_it.quantity, 0) * COALESCE(_it.cost_price, 0));
    _pid := _it.product_id;

    PERFORM set_config('app.stock_movement_type', 'purchase', true);
    PERFORM set_config('app.stock_source', 'finalize_purchase_invoice', true);
    PERFORM set_config('app.stock_invoice_number', COALESCE(_inv.invoice_number, ''), true);

    _hist := jsonb_build_array(jsonb_build_object(
      'invoice_id', _invoice_id,
      'invoice_number', _inv.invoice_number,
      'supplier_name', _inv.supplier_name,
      'date', _inv.invoice_date,
      'quantity', _it.quantity,
      'cost_price', _it.cost_price,
      'added_at', public._operation_time()
    ));

    IF _pid IS NOT NULL THEN
      PERFORM 1 FROM public.products p WHERE p.id = _pid AND p.user_id = _owner;
      IF NOT FOUND THEN
        _pid := NULL;
      END IF;
    END IF;

    IF _pid IS NULL AND NULLIF(trim(_it.barcode), '') IS NOT NULL THEN
      SELECT p.id INTO _pid
        FROM public.products p
       WHERE p.user_id = _owner AND p.barcode = trim(_it.barcode)
       ORDER BY p.created_at
       LIMIT 1;
    END IF;

    IF _pid IS NULL AND NULLIF(trim(_it.product_name), '') IS NOT NULL THEN
      SELECT p.id INTO _pid
        FROM public.products p
       WHERE p.user_id = _owner AND lower(trim(p.name)) = lower(trim(_it.product_name))
       ORDER BY p.created_at
       LIMIT 1;
    END IF;

    IF _pid IS NULL THEN
      INSERT INTO public.products(
        user_id, name, barcode, category, quantity, cost_price, sale_price, min_stock_level, purchase_history
      ) VALUES (
        _owner, _it.product_name, NULLIF(trim(_it.barcode), ''), _it.category,
        CASE WHEN _no_inventory THEN 99999 ELSE _it.quantity END,
        COALESCE(_it.cost_price, 0),
        COALESCE(NULLIF(_it.sale_price, 0), _it.cost_price, 0),
        5, _hist
      )
      RETURNING id INTO _pid;

      UPDATE public.purchase_invoice_items
         SET product_id = _pid, cost_price_before = 0
       WHERE id = _it.id;
    ELSE
      SELECT COALESCE(p.cost_price, 0) INTO _old_cost
        FROM public.products p
       WHERE p.id = _pid
         FOR UPDATE;

      UPDATE public.purchase_invoice_items
         SET product_id = _pid, cost_price_before = _old_cost
       WHERE id = _it.id;

      IF _no_inventory THEN
        UPDATE public.products
           SET cost_price = COALESCE(_it.cost_price, 0), updated_at = now()
         WHERE id = _pid;
      ELSE
        PERFORM public.receive_stock_wac(
          _pid,
          _it.quantity::numeric,
          COALESCE(_it.cost_price, 0)::numeric,
          'purchase_invoice:' || COALESCE(_inv.invoice_number, '')
        );
      END IF;

      UPDATE public.products
         SET purchase_history = (CASE WHEN jsonb_typeof(purchase_history) = 'array' THEN purchase_history ELSE '[]'::jsonb END) || _hist
       WHERE id = _pid;
    END IF;
  END LOOP;

  IF _count = 0 THEN
    RAISE EXCEPTION 'Purchase invoice has no items';
  END IF;

  UPDATE public.purchase_invoices
     SET status = 'finalized',
         finalized_at = public._operation_time(),
         actual_items_count = _count,
         actual_total_quantity = _total_qty,
         actual_grand_total = round(_grand_total, 8),
         updated_at = now()
   WHERE id = _invoice_id;

  DECLARE _sr record;
  BEGIN
    FOR _sr IN
      SELECT i.product_id, i.quantity, i.cost_price, i.serials, p.track_serials, p.name
        FROM public.purchase_invoice_items i
        JOIN public.products p ON p.id = i.product_id
       WHERE i.invoice_id = _invoice_id
         AND (p.track_serials OR cardinality(COALESCE(i.serials, '{}'::text[])) > 0)
    LOOP
      IF _sr.track_serials AND cardinality(COALESCE(_sr.serials, '{}'::text[])) = 0 THEN
        RAISE EXCEPTION 'المنتج % يتطلب إدخال أرقام تسلسلية', _sr.name;
      END IF;
      PERFORM public._register_serials(_owner, _sr.product_id, _sr.serials, _sr.cost_price, _invoice_id, _sr.quantity);
      UPDATE public.products SET track_serials = true WHERE id = _sr.product_id AND NOT track_serials;
    END LOOP;
  END;

  IF _inv.supplier_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.supplier_ledger_entries
        WHERE reference_type = 'purchase_invoice'
          AND reference_id = _invoice_id::text
          AND entry_type = 'purchase'
     ) THEN
    DECLARE
      _tot numeric := round(_grand_total, 8);
      _paid numeric := COALESCE(_inv.amount_paid, 0);
    BEGIN
      IF _paid > _tot + 0.0001 THEN
        RAISE EXCEPTION 'المدفوع أكبر من إجمالي الفاتورة';
      END IF;
      IF _paid > 0 AND _inv.paid_from = 'drawer' THEN
        PERFORM public._supplier_drawer_tx(
          _owner,
          _inv.paid_shift_id,
          'supplier_payment',
          _paid,
          _inv.paid_currency,
          _inv.paid_currency_amount,
          _inv.paid_rate,
          'purchase:' || _invoice_id::text,
          'دفعة فاتورة شراء ' || COALESCE(_inv.invoice_number, '')
        );
      END IF;
      IF _tot > 0 THEN
        INSERT INTO public.supplier_ledger_entries(user_id, supplier_id, entry_type, amount, reference_type, reference_id, note, created_by)
        VALUES (_owner, _inv.supplier_id, 'purchase', _tot, 'purchase_invoice', _invoice_id::text, 'فاتورة شراء ' || COALESCE(_inv.invoice_number, ''), _caller);
      END IF;
      IF _paid > 0 THEN
        INSERT INTO public.supplier_ledger_entries(user_id, supplier_id, entry_type, amount, reference_type, reference_id, payment_method, payment_source, shift_id, note, created_by)
        VALUES (
          _owner,
          _inv.supplier_id,
          'payment',
          -round(_paid, 8),
          'purchase_invoice',
          _invoice_id::text,
          _inv.payment_method,
          COALESCE(_inv.paid_from, 'external'),
          CASE WHEN _inv.paid_from = 'drawer' THEN _inv.paid_shift_id ELSE NULL END,
          'دفعة عند الشراء ' || COALESCE(_inv.invoice_number, ''),
          _caller
        );
      END IF;
    END;
  END IF;

  IF _inv.supplier_id IS NULL AND COALESCE(_inv.amount_paid, 0) > 0 AND _inv.paid_from = 'drawer' THEN
    IF _inv.amount_paid > round(_grand_total, 8) + 0.0001 THEN
      RAISE EXCEPTION 'المدفوع أكبر من إجمالي الفاتورة';
    END IF;
    PERFORM public._supplier_drawer_tx(
      _owner,
      _inv.paid_shift_id,
      'supplier_payment',
      _inv.amount_paid,
      _inv.paid_currency,
      _inv.paid_currency_amount,
      _inv.paid_rate,
      'purchase:' || _invoice_id::text,
      'دفعة فاتورة شراء ' || COALESCE(_inv.invoice_number, '')
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_finalized', false,
    'invoice_id', _invoice_id,
    'items', _count,
    'actual_grand_total', round(_grand_total, 8)
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.finalize_purchase_invoice_atomic(_invoice_id uuid, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_purchase_invoice_atomic(_invoice_id uuid, timestamp with time zone) TO authenticated, service_role;

-- finalize_purchase_invoice_with_items_atomic
DROP FUNCTION IF EXISTS public.finalize_purchase_invoice_with_items_atomic(_invoice_id uuid, _items jsonb);
CREATE FUNCTION public.finalize_purchase_invoice_with_items_atomic(_invoice_id uuid, _items jsonb, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _inv public.purchase_invoices%ROWTYPE;
  _it jsonb;
  _qty numeric;
  _cost numeric;
  _count integer := 0;
  _total_qty numeric := 0;
  _grand numeric := 0;
BEGIN
  IF _caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  -- Same permission as finalize_purchase_invoice_atomic (20261127110000).
  IF NOT (public.is_store_owner(_caller) OR public._caller_has_permission('purchases')) THEN
    RAISE EXCEPTION 'اعتماد فاتورة الشراء مخصص لمالك المتجر فقط' USING ERRCODE = '42501';
  END IF;
  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Owner context is required';
  END IF;

  SELECT * INTO _inv FROM public.purchase_invoices WHERE id = _invoice_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase invoice not found';
  END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, NULL);
  -- A replay after a finalize whose answer was lost: nothing is written again.
  IF _inv.status = 'finalized' THEN
    RETURN jsonb_build_object('success', true, 'already_finalized', true, 'invoice_id', _invoice_id);
  END IF;
  IF COALESCE(_inv.status, 'draft') NOT IN ('draft', 'reconciled') THEN
    RAISE EXCEPTION 'Purchase invoice cannot be finalized from status %', _inv.status;
  END IF;
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Invalid item: purchase invoice has no items';
  END IF;

  DELETE FROM public.purchase_invoice_items WHERE invoice_id = _invoice_id;

  FOR _it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _qty := (_it->>'quantity')::numeric;
    _cost := (_it->>'cost_price')::numeric;
    IF _qty IS NULL OR _qty <= 0 OR _cost IS NULL OR _cost < 0 OR NULLIF(trim(COALESCE(_it->>'product_name', '')), '') IS NULL THEN
      RAISE EXCEPTION 'Invalid item: %', _it::text;
    END IF;
    -- quantity is an integer column: a fraction is refused (as the old direct insert was), never rounded silently.
    IF _qty <> trunc(_qty) THEN
      RAISE EXCEPTION 'Invalid item quantity (whole units only): %', _it::text;
    END IF;
    INSERT INTO public.purchase_invoice_items (
      invoice_id, product_id, product_name, barcode, category, quantity, cost_price, sale_price, total_cost, serials
    ) VALUES (
      _invoice_id,
      NULLIF(_it->>'product_id', '')::uuid,
      trim(_it->>'product_name'),
      NULLIF(_it->>'barcode', ''),
      NULLIF(_it->>'category', ''),
      _qty,
      _cost,
      COALESCE((_it->>'sale_price')::numeric, 0),
      round(_qty * _cost, 8),
      CASE WHEN jsonb_typeof(_it->'serials') = 'array' AND jsonb_array_length(_it->'serials') > 0
           THEN ARRAY(SELECT jsonb_array_elements_text(_it->'serials')) ELSE NULL END
    );
    _count := _count + 1;
    _total_qty := _total_qty + _qty;
    _grand := _grand + round(_qty * _cost, 8);
  END LOOP;

  UPDATE public.purchase_invoices
     SET actual_items_count = _count, actual_total_quantity = _total_qty, actual_grand_total = round(_grand, 8), updated_at = now()
   WHERE id = _invoice_id;

  -- Same transaction: stock (WAC), supplier ledger and drawer payment are posted by the existing finalize.
  RETURN public.finalize_purchase_invoice_atomic(_invoice_id);
END;
$function$
;

REVOKE ALL ON FUNCTION public.finalize_purchase_invoice_with_items_atomic(_invoice_id uuid, _items jsonb, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_purchase_invoice_with_items_atomic(_invoice_id uuid, _items jsonb, timestamp with time zone) TO authenticated, service_role;

-- issue_store_credit_atomic
DROP FUNCTION IF EXISTS public.issue_store_credit_atomic(_customer_id uuid, _amount numeric, _reason text, _invoice_number text, _operation_id text);
CREATE FUNCTION public.issue_store_credit_atomic(_customer_id uuid, _amount numeric, _reason text, _invoice_number text, _operation_id text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _o uuid := public._credit_actor(true); _id uuid;
BEGIN
  IF COALESCE(_amount,0) <= 0 THEN RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر'; END IF;
  IF COALESCE(_operation_id,'') = '' THEN RAISE EXCEPTION 'معرّف العملية مطلوب'; END IF;
  PERFORM 1 FROM public.customers WHERE id=_customer_id AND user_id=_o FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود'; END IF;
  SELECT id INTO _id FROM public.customer_credit_ledger WHERE user_id=_o AND operation_id=_operation_id AND entry_type='issue';
  IF _id IS NOT NULL THEN RETURN _id; END IF;
  PERFORM public._begin_operation_time(_o, _occurred_at, NULL);
  PERFORM public.assert_period_open(_o, CURRENT_DATE, 'إصدار رصيد عميل');
  INSERT INTO public.customer_credit_ledger(user_id,customer_id,entry_type,amount,invoice_number,reason,operation_id,created_by)
  VALUES (_o,_customer_id,'issue',round(_amount,8),_invoice_number,_reason,_operation_id,auth.uid()) RETURNING id INTO _id;
  RETURN _id;
END $function$
;

REVOKE ALL ON FUNCTION public.issue_store_credit_atomic(_customer_id uuid, _amount numeric, _reason text, _invoice_number text, _operation_id text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_store_credit_atomic(_customer_id uuid, _amount numeric, _reason text, _invoice_number text, _operation_id text, timestamp with time zone) TO authenticated, service_role;

-- partner_withdrawal_atomic
DROP FUNCTION IF EXISTS public.partner_withdrawal_atomic(_partner_id uuid, _amount numeric, _withdrawal_type text, _notes text, _shift_id uuid, _currency text, _original_amount numeric, _exchange_rate numeric, _operation_id text);
CREATE FUNCTION public.partner_withdrawal_atomic(_partner_id uuid, _amount numeric, _withdrawal_type text, _notes text DEFAULT NULL::text, _shift_id uuid DEFAULT NULL::uuid, _currency text DEFAULT 'USD'::text, _original_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT 1.0, _operation_id text DEFAULT NULL::text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_owner uuid := public.get_owner_id(v_caller);
  v_partner public.partners%ROWTYPE;
  v_amt numeric := round(COALESCE(_amount, 0)::numeric, 8);
  v_ccy text := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  v_op_id text := NULLIF(trim(COALESCE(_operation_id, '')), '');
  v_orig_amt numeric;
  v_rate numeric;
  v_avail_profit numeric := 0;
  v_avail_capital numeric := 0;
  v_profit_part numeric := 0;
  v_capital_part numeric := 0;
  v_new_balance numeric;
  v_new_capital numeric;
  v_withdrawals jsonb := '[]'::jsonb;
  v_capital_entries jsonb := '[]'::jsonb;
  v_note_text text;
  v_shift_label text;
  v_request jsonb;
  v_recorded_request jsonb;
  v_result jsonb;
  v_profit_original numeric;
  v_capital_original numeric;
  v_cap_rate numeric;
BEGIN
  PERFORM set_config('app.partner_source', 'partner_withdrawal_atomic', true);
  IF v_op_id IS NOT NULL THEN
    PERFORM set_config('app.partner_ref', v_op_id, true);
  END IF;

  IF v_caller IS NULL OR v_owner IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  IF NOT public.is_store_owner(v_caller) THEN
    RAISE EXCEPTION 'هذه العملية مخصصة لمالك المتجر فقط' USING ERRCODE = '42501';
  END IF;

  IF _withdrawal_type IS NULL OR _withdrawal_type NOT IN ('profit', 'capital', 'auto') THEN
    RAISE EXCEPTION 'نوع السحب غير صالح: %', COALESCE(_withdrawal_type, 'NULL');
  END IF;

  IF v_amt <= 0 OR v_amt::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر';
  END IF;

  IF v_op_id IS NOT NULL AND length(v_op_id) > 128 THEN
    RAISE EXCEPTION 'معرّف العملية غير صالح';
  END IF;

  IF _original_amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR _exchange_rate::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'المبلغ أو سعر الصرف غير صالح';
  END IF;

  -- KD-08 / D-10: a capital withdrawal in a foreign currency is valued at the ORIGINAL deposit rate
  -- (weighted over the partner's capital deposits). The server computes the USD amount itself.
  IF _withdrawal_type = 'capital' AND v_ccy <> 'USD' THEN
    IF _original_amount IS NULL OR _original_amount <= 0 THEN
      RAISE EXCEPTION 'المبلغ الأصلي مطلوب لسحب رأس المال بعملة أجنبية';
    END IF;
    SELECT * INTO v_partner FROM public.partners WHERE id = _partner_id AND user_id = v_owner;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الشريك غير موجود أو غير تابع للمتجر';
    END IF;
    SELECT COALESCE(SUM((h->>'originalAmount')::numeric) / NULLIF(SUM((h->>'amount')::numeric), 0), 0)
      INTO v_cap_rate
      FROM jsonb_array_elements(COALESCE(v_partner.capital_history, '[]'::jsonb)) h
     WHERE h->>'type' = 'deposit'
       AND COALESCE(NULLIF(h->>'target', ''), 'capital') = 'capital'
       AND upper(COALESCE(NULLIF(trim(h->>'currency'), ''),
             CASE WHEN (h->>'originalAmount')::numeric = (h->>'amount')::numeric THEN 'USD' ELSE v_ccy END)) = v_ccy
       AND COALESCE((h->>'amount')::numeric, 0) > 0
       AND COALESCE((h->>'originalAmount')::numeric, 0) > 0;
    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      -- no capital deposit in this currency: today's rate sent by the app (owner 2026-12-06)
      IF _exchange_rate IS NULL OR _exchange_rate <= 0 THEN
        RAISE EXCEPTION 'لا يوجد إيداع رأس مال لهذا الشريك بعملة % ولم يُرسل سعر صرف اليوم', v_ccy;
      END IF;
      v_cap_rate := _exchange_rate;
    END IF;
    v_amt := round(_original_amount / v_cap_rate, 8);
  END IF;

  -- Strict FX validation
  IF v_ccy = 'USD' THEN
    IF _exchange_rate IS NOT NULL AND abs(_exchange_rate - 1.0) > 0.0001 THEN
      RAISE EXCEPTION 'سعر الصرف لعملة USD يجب أن يساوي 1 (المستلم: %)', _exchange_rate;
    END IF;
    v_rate := 1.0;
    IF _original_amount IS NOT NULL THEN
      IF _original_amount <= 0 THEN
        RAISE EXCEPTION 'المبلغ الأصلي غير صالح';
      END IF;
      v_orig_amt := round(_original_amount, 2);
      IF abs(v_orig_amt - round(v_amt, 2)) > 0.005 THEN
        RAISE EXCEPTION 'تعارض في المبلغ بالدولار: المبلغ الأصلي (%) لا يطابق المبلغ (%)',
          v_orig_amt, round(v_amt, 2);
      END IF;
    ELSE
      v_orig_amt := round(v_amt, 2);
    END IF;
  ELSE
    IF _withdrawal_type = 'capital' THEN
      v_rate := v_cap_rate;
    ELSE
      v_rate := COALESCE(_exchange_rate, 0);
    END IF;
    IF v_rate <= 0 THEN
      RAISE EXCEPTION 'سعر الصرف غير صالح لعملة %', v_ccy;
    END IF;
    IF _original_amount IS NOT NULL AND _original_amount <= 0 THEN
      RAISE EXCEPTION 'المبلغ الأصلي غير صالح';
    END IF;
    v_orig_amt := round(COALESCE(_original_amount, v_amt * v_rate), 2);
    IF v_orig_amt <= 0 THEN
      RAISE EXCEPTION 'المبلغ الأصلي غير صالح';
    END IF;
    IF _original_amount IS NOT NULL THEN
      IF abs(v_orig_amt - round(v_amt * v_rate, 2)) > (0.005 + 0.005 * v_rate) THEN
        RAISE EXCEPTION 'تعارض في تحويل العملة: المبلغ الأصلي (%) لا يطابق المبلغ بالدولار (%) × سعر الصرف (%)',
          v_orig_amt, v_amt, v_rate;
      END IF;
    END IF;
  END IF;

  -- KD-08 / D-10: automatic split (profit first, then capital) is for USD only. A foreign-currency withdrawal
  -- is sent as two separate rows (profit row, capital row), each valued at its own rate.
  IF _withdrawal_type = 'auto' AND v_ccy <> 'USD' THEN
    RAISE EXCEPTION 'السحب التلقائي بعملة أجنبية غير مدعوم: اسحب الربح ورأس المال في سطرين منفصلين';
  END IF;

  IF v_op_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('partner_withdraw_op:' || v_owner::text || ':' || v_op_id));
    v_request := jsonb_build_object(
      'partner_id', _partner_id, 'amount', v_amt, 'withdrawal_type', _withdrawal_type,
      'currency', v_ccy, 'original_amount', v_orig_amt, 'exchange_rate', v_rate,
      'shift_id', _shift_id, 'notes', NULLIF(trim(_notes), '')
    );
    SELECT request, result INTO v_recorded_request, v_result
      FROM public.accounting_rpc_receipts
     WHERE user_id = v_owner AND kind = 'partner_withdrawal' AND operation_id = v_op_id;
    IF FOUND THEN
      IF v_recorded_request IS DISTINCT FROM v_request THEN
        RAISE EXCEPTION 'معرّف السحب مرتبط بطلب مختلف';
      END IF;
      RETURN v_result || jsonb_build_object('already_processed', true);
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.partner_ledger_entries ple
       WHERE ple.user_id = v_owner AND ple.source = 'partner_withdrawal_atomic' AND ple.reference = v_op_id
    ) OR EXISTS (
      SELECT 1 FROM public.partners p
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p.withdrawal_history, '[]'::jsonb)) h
       WHERE p.user_id = v_owner AND h->>'operationId' = v_op_id
    ) THEN
      RAISE EXCEPTION 'تم ترحيل معرّف السحب سابقاً دون إيصال كامل. راجع دفتر الشريك قبل إعادة المحاولة';
    END IF;
  END IF;

  PERFORM public._begin_operation_time(v_owner, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(v_owner, CURRENT_DATE, 'سحب شريك');

  IF _shift_id IS NOT NULL THEN
    PERFORM 1 FROM public.cash_shifts
    WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الوردية غير موجودة أو مغلقة أو لا تتبع لهذا المتجر';
    END IF;
  END IF;

  SELECT * INTO v_partner FROM public.partners WHERE id = _partner_id AND user_id = v_owner FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الشريك غير موجود أو غير تابع للمتجر';
  END IF;

  v_note_text := COALESCE(_notes, '');
  IF v_ccy <> 'USD' AND v_orig_amt IS NOT NULL THEN
    v_note_text := v_note_text || ' (' || v_orig_amt::text || ' ' || v_ccy || ')';
  END IF;

  IF _withdrawal_type = 'profit' THEN
    IF v_amt > COALESCE(v_partner.current_balance, 0) THEN
      RAISE EXCEPTION 'رصيد أرباح الشريك لا يكفي (المتاح: %)', v_partner.current_balance;
    END IF;
    v_profit_part := v_amt;
    v_capital_part := 0;

    v_withdrawals := jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object(
        'id', gen_random_uuid()::text,
        'operationId', v_op_id,
        'amount', v_profit_part,
        'currency', v_ccy,
        'originalAmount', v_orig_amt,
        'exchangeRate', v_rate,
        'type', 'profit',
        'date', public._operation_time()::text,
        'notes', v_note_text
      ))
    );

  ELSIF _withdrawal_type = 'capital' THEN
    IF v_amt > COALESCE(v_partner.current_capital, 0) THEN
      RAISE EXCEPTION 'رأس مال الشريك لا يكفي (المتاح: %)', v_partner.current_capital;
    END IF;
    v_profit_part := 0;
    v_capital_part := v_amt;

    v_withdrawals := jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object(
        'id', gen_random_uuid()::text,
        'operationId', v_op_id,
        'amount', v_capital_part,
        'currency', v_ccy,
        'originalAmount', v_orig_amt,
        'exchangeRate', v_rate,
        'type', 'capital',
        'date', public._operation_time()::text,
        'notes', v_note_text
      ))
    );

    v_capital_entries := jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object(
        'id', gen_random_uuid()::text || '_cap',
        'operationId', v_op_id,
        'amount', v_capital_part,
        'currency', v_ccy,
        'originalAmount', v_orig_amt,
        'exchangeRate', v_rate,
        'type', 'withdrawal',
        'date', public._operation_time()::text,
        'notes', v_note_text
      ))
    );

  ELSE
    -- _withdrawal_type = 'auto': deduct available profit first, remainder from capital
    v_avail_profit := GREATEST(COALESCE(v_partner.current_balance, 0), 0);
    v_avail_capital := GREATEST(COALESCE(v_partner.current_capital, 0), 0);

    IF v_amt > round(v_avail_profit + v_avail_capital, 8) THEN
      RAISE EXCEPTION 'الرصيد الإجمالي للشريك لا يكفي (أرباح متاحة: %، رأس مال متاح: %)',
        v_avail_profit, v_avail_capital;
    END IF;

    v_profit_part := round(LEAST(v_amt, v_avail_profit), 8);
    v_capital_part := round(v_amt - v_profit_part, 8);
    v_profit_original := round(v_orig_amt * v_profit_part / v_amt, 2);
    v_capital_original := v_orig_amt - v_profit_original;

    IF v_profit_part > 0 THEN
      v_withdrawals := v_withdrawals || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'id', gen_random_uuid()::text,
          'operationId', v_op_id,
          'amount', v_profit_part,
          'currency', v_ccy,
          'originalAmount', v_profit_original,
          'exchangeRate', v_rate,
          'type', 'profit',
          'autoSplit', (v_capital_part > 0),
          'date', public._operation_time()::text,
          'notes', v_note_text
        ))
      );
    END IF;

    IF v_capital_part > 0 THEN
      v_withdrawals := v_withdrawals || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'id', gen_random_uuid()::text,
          'operationId', v_op_id,
          'amount', v_capital_part,
          'currency', v_ccy,
          'originalAmount', v_capital_original,
          'exchangeRate', v_rate,
          'type', 'capital',
          'autoSplit', (v_profit_part > 0),
          'date', public._operation_time()::text,
          'notes', v_note_text
        ))
      );

      v_capital_entries := jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'id', gen_random_uuid()::text || '_cap',
          'operationId', v_op_id,
          'amount', v_capital_part,
          'currency', v_ccy,
          'originalAmount', v_capital_original,
          'exchangeRate', v_rate,
          'type', 'withdrawal',
          'autoSplit', (v_profit_part > 0),
          'date', public._operation_time()::text,
          'notes', v_note_text
        ))
      );
    END IF;
  END IF;

  v_new_balance := round(COALESCE(v_partner.current_balance, 0) - v_profit_part, 8);
  v_new_capital := round(COALESCE(v_partner.current_capital, 0) - v_capital_part, 8);

  UPDATE public.partners
     SET current_balance = v_new_balance,
         current_capital = v_new_capital,
         total_withdrawn = round(COALESCE(total_withdrawn, 0) + v_amt, 8),
         withdrawal_history = COALESCE(withdrawal_history, '[]'::jsonb) || v_withdrawals,
         capital_history = CASE
           WHEN jsonb_array_length(v_capital_entries) > 0
           THEN COALESCE(capital_history, '[]'::jsonb) || v_capital_entries
           ELSE capital_history
         END,
         updated_at = now()
   WHERE id = _partner_id;

  IF _shift_id IS NOT NULL THEN
    v_shift_label := CASE
      WHEN _withdrawal_type = 'capital' THEN 'رأس مال'
      WHEN _withdrawal_type = 'auto' THEN
        CASE
          WHEN v_profit_part > 0 AND v_capital_part > 0 THEN 'أرباح ورأس مال (تلقائي)'
          WHEN v_capital_part > 0 THEN 'رأس مال (تلقائي)'
          ELSE 'أرباح (تلقائي)'
        END
      ELSE 'أرباح'
    END;

    INSERT INTO public.shift_transactions (
      shift_id, user_id, type, amount, currency_amount, currency, exchange_rate, notes, reference_id
    ) VALUES (
      _shift_id, v_owner, 'withdrawal', v_amt, v_orig_amt, v_ccy, v_rate,
      'سحب ' || v_shift_label || ' للشريك: ' || v_partner.name || CASE WHEN v_note_text <> '' THEN ' - ' || v_note_text ELSE '' END,
      COALESCE(v_op_id, _partner_id::text || ':' || gen_random_uuid()::text)
    );

    UPDATE public.cash_shifts
       SET expected_balance = round(COALESCE(expected_balance, 0) - v_amt, 8),
           updated_at = now()
     WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL;
  END IF;

  v_result := jsonb_build_object(
    'success', true,
    'already_processed', false,
    'partner_id', _partner_id,
    'operation_id', v_op_id,
    'amount', v_amt,
    'currency', v_ccy,
    'original_amount', v_orig_amt,
    'exchange_rate', v_rate,
    'withdrawal_type', _withdrawal_type,
    'profit_deducted', v_profit_part,
    'capital_deducted', v_capital_part,
    'new_balance', v_new_balance,
    'new_capital', v_new_capital
  );
  IF v_op_id IS NOT NULL THEN
    INSERT INTO public.accounting_rpc_receipts(user_id, kind, operation_id, request, result)
    VALUES (v_owner, 'partner_withdrawal', v_op_id, v_request, v_result);
  END IF;
  RETURN v_result;
END;
$function$
;

REVOKE ALL ON FUNCTION public.partner_withdrawal_atomic(_partner_id uuid, _amount numeric, _withdrawal_type text, _notes text, _shift_id uuid, _currency text, _original_amount numeric, _exchange_rate numeric, _operation_id text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.partner_withdrawal_atomic(_partner_id uuid, _amount numeric, _withdrawal_type text, _notes text, _shift_id uuid, _currency text, _original_amount numeric, _exchange_rate numeric, _operation_id text, timestamp with time zone) TO authenticated, service_role;

-- payout_store_credit_atomic
DROP FUNCTION IF EXISTS public.payout_store_credit_atomic(_customer_id uuid, _amount numeric, _shift_id uuid, _operation_id text, _currency text, _currency_amount numeric, _rate numeric);
CREATE FUNCTION public.payout_store_credit_atomic(_customer_id uuid, _amount numeric, _shift_id uuid, _operation_id text, _currency text DEFAULT 'USD'::text, _currency_amount numeric DEFAULT NULL::numeric, _rate numeric DEFAULT NULL::numeric, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _o uuid := public._credit_actor(true);
  _id uuid;
  _bal numeric;
  _amt numeric := round(COALESCE(_amount, 0), 8);
  _ccy text := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  _eff_rate numeric;
  _eff_ccy_amt numeric;
BEGIN
  IF _amt <= 0 THEN RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر'; END IF;
  IF _shift_id IS NULL THEN RAISE EXCEPTION 'صرف الرصيد نقداً يتطلب وردية مفتوحة'; END IF;
  IF COALESCE(_operation_id,'') = '' THEN RAISE EXCEPTION 'معرّف العملية مطلوب'; END IF;

  PERFORM public._begin_operation_time(_o, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(_o, CURRENT_DATE, 'صرف رصيد عميل');

  IF _ccy = 'USD' THEN
    _eff_rate := 1;
    _eff_ccy_amt := _amt;
  ELSE
    _eff_rate := COALESCE(_rate, (SELECT NULLIF((ss.exchange_rates->>_ccy)::numeric, 0) FROM public.store_settings ss WHERE ss.user_id = _o LIMIT 1));
    IF _eff_rate IS NULL OR _eff_rate <= 0 THEN
      RAISE EXCEPTION 'سعر صرف العملة % غير صالح', _ccy;
    END IF;
    _eff_ccy_amt := round(COALESCE(NULLIF(_currency_amount, 0), _amt * _eff_rate), 8);
    IF _eff_ccy_amt <= 0 THEN
      RAISE EXCEPTION 'مبلغ العملة % غير صالح', _ccy;
    END IF;
    IF _currency_amount IS NOT NULL AND _currency_amount > 0 THEN
      IF abs(_eff_ccy_amt - (_amount * _eff_rate)) > GREATEST(0.05, (_amount * _eff_rate) * 0.01) THEN
        RAISE EXCEPTION 'مبلغ العملة (%) لا يطابق القيمة المحوّلة (% × %)', _eff_ccy_amt, _amount, _eff_rate;
      END IF;
    END IF;
  END IF;

  PERFORM 1 FROM public.customers WHERE id=_customer_id AND user_id=_o FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود'; END IF;
  SELECT id INTO _id FROM public.customer_credit_ledger WHERE user_id=_o AND operation_id=_operation_id AND entry_type='payout';
  IF _id IS NOT NULL THEN RETURN _id; END IF;

  SELECT round(COALESCE(SUM(amount),0), 8) INTO _bal FROM public.customer_credit_ledger WHERE customer_id=_customer_id;
  IF _amt > _bal THEN RAISE EXCEPTION 'رصيد العميل (%) أقل من المبلغ المطلوب', round(_bal,2); END IF;

  PERFORM 1 FROM public.cash_shifts WHERE id=_shift_id AND user_id=_o AND closed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد وردية مفتوحة'; END IF;

  INSERT INTO public.shift_transactions(shift_id,user_id,type,amount,reference_id,notes,currency,currency_amount,exchange_rate)
  VALUES (_shift_id,_o,'store_credit_refund',_amt,_operation_id,'صرف رصيد عميل نقداً',_ccy,_eff_ccy_amt,_eff_rate);

  UPDATE public.cash_shifts
     SET expected_balance = round(COALESCE(expected_balance, 0) - _amt, 8),
         updated_at = now()
   WHERE id = _shift_id AND user_id = _o AND closed_at IS NULL;

  INSERT INTO public.customer_credit_ledger(user_id,customer_id,entry_type,amount,shift_id,reason,operation_id,created_by)
  VALUES (_o,_customer_id,'payout',-_amt,_shift_id,'صرف رصيد نقداً',_operation_id,auth.uid()) RETURNING id INTO _id;
  RETURN _id;
END
$function$
;

REVOKE ALL ON FUNCTION public.payout_store_credit_atomic(_customer_id uuid, _amount numeric, _shift_id uuid, _operation_id text, _currency text, _currency_amount numeric, _rate numeric, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payout_store_credit_atomic(_customer_id uuid, _amount numeric, _shift_id uuid, _operation_id text, _currency text, _currency_amount numeric, _rate numeric, timestamp with time zone) TO authenticated, service_role;

-- process_quick_purchase_atomic
DROP FUNCTION IF EXISTS public.process_quick_purchase_atomic(_operation_id uuid, _purchase jsonb);
CREATE FUNCTION public.process_quick_purchase_atomic(_operation_id uuid, _purchase jsonb, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _existing public.purchase_invoices%ROWTYPE;
  _product_id uuid := NULLIF(_purchase->>'productId', '')::uuid;
  _shift_id uuid := NULLIF(_purchase->>'shiftId', '')::uuid;
  _supplier_id uuid := NULLIF(_purchase->>'supplierId', '')::uuid;
  _name text := NULLIF(btrim(_purchase->>'productName'), '');
  _barcode text := NULLIF(btrim(_purchase->>'barcode'), '');
  _category text := NULLIF(btrim(_purchase->>'category'), '');
  _image text := NULLIF(_purchase->>'imageUrl', '');
  _method text := _purchase->>'paymentMethod';
  _qty numeric := (_purchase->>'quantity')::numeric;
  _cost numeric := (_purchase->>'costPrice')::numeric;
  _price numeric := COALESCE((_purchase->>'salePrice')::numeric, _cost);
  _total numeric;
  _invoice_number text := 'QP-' || _operation_id::text;
  _result jsonb;
  _cash_amount numeric;
  _cash_shift_id uuid;
  _creates_product boolean;
BEGIN
  IF _caller IS NULL OR _operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID are required';
  END IF;
  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Store context is required';
  END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  IF _name IS NULL OR _method IS NULL OR _method NOT IN ('cash', 'credit')
     OR _qty IS NULL OR NOT (_qty > 0 AND _qty < 1000000000)
     OR _cost IS NULL OR NOT (_cost >= 0 AND _cost < 1000000000)
     OR _price IS NULL OR NOT (_price >= 0 AND _price < 1000000000) THEN
    RAISE EXCEPTION 'Invalid quick purchase input';
  END IF;
  _total := round(_qty * _cost, 8);

  -- F7 (audit 2026-11-24): a credit quick purchase must name an active supplier of this store.
  IF _method = 'credit' THEN
    IF _supplier_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.suppliers sp WHERE sp.id = _supplier_id AND sp.user_id = _owner AND COALESCE(sp.is_active, true)
    ) THEN
      RAISE EXCEPTION 'يلزم اختيار مورد للشراء الآجل';
    END IF;
  END IF;

  -- Serialize duplicate requests and product resolution for quick purchases within the same store.
  PERFORM pg_advisory_xact_lock(hashtextextended('flowpos-quick-purchase:' || _owner::text, 0));
  SELECT * INTO _existing FROM public.purchase_invoices
    WHERE id = _operation_id AND user_id = _owner;
  IF FOUND THEN
    IF _existing.invoice_number <> _invoice_number OR _existing.status IS DISTINCT FROM 'finalized' THEN
      RAISE EXCEPTION 'Operation ID is already used by a different purchase';
    END IF;
    SELECT amount, shift_id INTO _cash_amount, _cash_shift_id FROM public.shift_transactions
      WHERE user_id = _owner AND type = 'withdrawal' AND reference_id = _operation_id::text
      LIMIT 1;
    RETURN jsonb_build_object('success', true, 'already_processed', true, 'invoice_id', _existing.id,
      'cash_amount', _cash_amount, 'shift_id', _cash_shift_id);
  END IF;

  -- Lock the specific drawer before writing stock. Closure and payment must agree on the shift.
  IF _method = 'cash' AND _total > 0 THEN
    PERFORM 1 FROM public.cash_shifts
    WHERE id = _shift_id AND user_id = _owner AND closed_at IS NULL
      AND (cashier_id::text = _caller::text OR is_general OR _caller = _owner)
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An open cash shift for this purchase is required';
    END IF;
  END IF;

  IF _product_id IS NOT NULL THEN
    PERFORM 1 FROM public.products
      WHERE id = _product_id AND user_id = _owner AND NOT COALESCE(archived, false);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product is not available in this store';
    END IF;
  ELSE
    IF _barcode IS NOT NULL THEN
      SELECT id INTO _product_id FROM public.products WHERE user_id = _owner AND barcode = _barcode
        ORDER BY created_at, id LIMIT 1;
    END IF;
    IF _product_id IS NULL THEN
      SELECT id INTO _product_id FROM public.products
        WHERE user_id = _owner AND lower(btrim(name)) = lower(_name)
        ORDER BY created_at, id LIMIT 1;
    END IF;
    IF _product_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.products WHERE id = _product_id AND COALESCE(archived, false)
    ) THEN
      RAISE EXCEPTION 'Matching product is archived';
    END IF;
  END IF;
  _creates_product := _product_id IS NULL;

  INSERT INTO public.purchase_invoices (
    id, user_id, invoice_number, supplier_name, invoice_date, status, payment_method, image_url, supplier_id,
    expected_items_count, expected_total_quantity, expected_grand_total,
    actual_items_count, actual_total_quantity, actual_grand_total
  ) VALUES (
    _operation_id, _owner, _invoice_number, CASE WHEN _method = 'credit' THEN (SELECT sp.name FROM public.suppliers sp WHERE sp.id = _supplier_id) ELSE _name END, CURRENT_DATE, 'draft', _method, _image, CASE WHEN _method = 'credit' THEN _supplier_id ELSE NULL END,
    1, _qty, _total, 1, _qty, _total
  );
  INSERT INTO public.purchase_invoice_items (
    invoice_id, product_id, product_name, barcode, category, quantity, cost_price, sale_price, total_cost
  ) VALUES (_operation_id, _product_id, _name, _barcode, _category, _qty, _cost, _price, _total);

  _result := public.finalize_purchase_invoice_atomic(_operation_id);
  IF NOT COALESCE((_result->>'success')::boolean, false) THEN
    RAISE EXCEPTION 'Purchase finalization failed';
  END IF;
  SELECT product_id INTO STRICT _product_id FROM public.purchase_invoice_items WHERE invoice_id = _operation_id;

  PERFORM set_config('app.product_rpc', 'on', true);  -- W-6: this server function may set the sale price
  UPDATE public.products
  SET sale_price = CASE WHEN _price > 0 THEN _price ELSE sale_price END,
      barcode = COALESCE(_barcode, barcode),
      category = COALESCE(_category, category),
      expiry_date = COALESCE(NULLIF(_purchase->>'expiryDate', '')::date, expiry_date),
      image_url = COALESCE(_image, image_url),
      custom_fields = CASE WHEN _purchase ? 'wholesalePrice'
        THEN COALESCE(custom_fields, '{}'::jsonb) || jsonb_build_object('wholesalePrice', (_purchase->>'wholesalePrice')::numeric)
        ELSE custom_fields END,
      min_stock_level = CASE WHEN _creates_product THEN COALESCE((_purchase->>'minStockLevel')::integer, min_stock_level) ELSE min_stock_level END,
      track_by_unit = CASE WHEN _creates_product AND _purchase->>'trackByUnit' IN ('piece','bulk') THEN _purchase->>'trackByUnit' ELSE track_by_unit END,
      bulk_unit = CASE WHEN _creates_product THEN COALESCE(_purchase->>'bulkUnit', bulk_unit) ELSE bulk_unit END,
      small_unit = CASE WHEN _creates_product THEN COALESCE(_purchase->>'smallUnit', small_unit) ELSE small_unit END,
      conversion_factor = CASE WHEN _creates_product THEN GREATEST(COALESCE((_purchase->>'conversionFactor')::numeric, 1), 1) ELSE conversion_factor END,
      bulk_cost_price = CASE WHEN _creates_product THEN COALESCE((_purchase->>'bulkCostPrice')::numeric, bulk_cost_price) ELSE bulk_cost_price END,
      bulk_sale_price = CASE WHEN _creates_product THEN COALESCE((_purchase->>'bulkSalePrice')::numeric, bulk_sale_price) ELSE bulk_sale_price END,
      updated_at = now()
  WHERE id = _product_id AND user_id = _owner;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unable to update product details';
  END IF;

  IF _method = 'cash' AND _total > 0 THEN
    PERFORM set_config('app.drawer_rpc', 'on', true);  -- W-1: this server function may insert the movement
    INSERT INTO public.shift_transactions (
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, reference_id, notes
    ) VALUES (
      _shift_id, _owner, 'withdrawal', _total, 'USD', _total, 1, _operation_id::text, 'Quick purchase'
    );
    -- Keep the drawer cache in step with the movement (the row is already locked above; replays return earlier)
    UPDATE public.cash_shifts
       SET expected_balance = round(COALESCE(expected_balance, 0) - _total, 8)
     WHERE id = _shift_id AND user_id = _owner;
  END IF;

  RETURN jsonb_build_object('success', true, 'already_processed', false, 'invoice_id', _operation_id,
    'cash_amount', CASE WHEN _method = 'cash' THEN _total END,
    'shift_id', CASE WHEN _method = 'cash' AND _total > 0 THEN _shift_id END);
END;
$function$
;

REVOKE ALL ON FUNCTION public.process_quick_purchase_atomic(_operation_id uuid, _purchase jsonb, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_quick_purchase_atomic(_operation_id uuid, _purchase jsonb, timestamp with time zone) TO authenticated, service_role;

-- record_debt_payment_atomic
DROP FUNCTION IF EXISTS public.record_debt_payment_atomic(_debt_id uuid, _amount numeric, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _payment_method text);
CREATE FUNCTION public.record_debt_payment_atomic(_debt_id uuid, _amount numeric, _operation_id text, _shift_id uuid DEFAULT NULL::uuid, _currency text DEFAULT NULL::text, _currency_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric, _payment_method text DEFAULT 'cash'::text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_owner uuid := public.get_owner_id(auth.uid());
  v_debt public.debts%ROWTYPE;
  v_existing_payment public.debt_payments%ROWTYPE;
  v_request jsonb;
  v_response jsonb;
  v_legacy_currency_amount numeric;
  v_amount numeric := round(COALESCE(_amount, 0)::numeric, 8);
  v_cash_amount numeric := round(COALESCE(_amount, 0)::numeric, 8);
  v_settlement numeric;
  v_rounding_adjustment numeric := 0;
  v_prev_remaining numeric;
  v_new_remaining numeric;
  v_new_total_paid numeric;
  v_rounding_note text := '';
  v_payment_method text := COALESCE(NULLIF(lower(trim(_payment_method)), ''), 'cash');
  v_tx_currency text := 'USD';
  v_tx_currency_amount numeric := 0;
  v_tx_exchange_rate numeric := 1;
  v_resolved_customer_id uuid;
  v_installment_ratio numeric := 1.0;
  v_inv_currency text;
  v_inv_rate numeric;
  v_pay_currency text;
  v_fx_credit_rate numeric := NULL;
  v_credit numeric;
  v_fx_difference numeric := 0;
  p record;
  _updated_details jsonb;
  _updated_history jsonb;
  _total_confirmed numeric := 0;
  _item jsonb;
  _item_amt numeric;
  _confirm_amt numeric;
BEGIN
  PERFORM set_config('app.partner_source', 'record_debt_payment_atomic', true);
  IF auth.uid() IS NULL OR v_owner IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  IF _operation_id IS NULL OR length(_operation_id) < 8 THEN
    RAISE EXCEPTION 'رقم العملية غير صالح';
  END IF;

  IF v_payment_method NOT IN ('cash', 'transfer') THEN RAISE EXCEPTION 'طريقة قبض الدين غير صالحة'; END IF;
  v_request := jsonb_build_object('debt_id', _debt_id, 'amount', _amount, 'shift_id', _shift_id,
    'currency', upper(COALESCE(NULLIF(trim(_currency), ''), 'USD')), 'currency_amount', _currency_amount,
    'exchange_rate', _exchange_rate, 'payment_method', v_payment_method);
  v_response := public._read_sales_settlement_replay(v_owner, 'debt_payment', _operation_id, v_request);
  IF v_response IS NOT NULL THEN RETURN v_response || jsonb_build_object('already_processed', true); END IF;

  -- A refund locks the invoice first. Debt collection takes the same lock order.
  PERFORM 1 FROM public.invoices i
    JOIN public.debts d ON d.user_id = i.user_id AND d.id = _debt_id
   WHERE i.user_id = v_owner AND NOT COALESCE(d.is_cash_debt, false)
     AND d.invoice_id IN (i.invoice_number, i.id::text)
   ORDER BY i.id FOR UPDATE OF i;
  SELECT * INTO v_debt FROM public.debts WHERE id = _debt_id AND user_id = v_owner FOR UPDATE;
  IF NOT FOUND OR v_debt.user_id <> v_owner THEN
    RAISE EXCEPTION 'الدين غير موجود أو لا يتبع للمتجر';
  END IF;

  -- FINANCE LAW F-27 / D-04: a debt paid in the SAME foreign currency as its invoice is credited at the INVOICE's
  -- original rate. _amount stays the cash value in USD at the payment-day rate (it feeds the drawer);
  -- the difference between the two is the FX difference (D-06), kept apart from sales profit.
  v_pay_currency := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  IF v_pay_currency <> 'USD' AND COALESCE(_currency_amount, 0) > 0
     AND v_debt.invoice_id IS NOT NULL AND NOT COALESCE(v_debt.is_cash_debt, false) THEN
    SELECT upper(NULLIF(trim(i.currency), '')), i.exchange_rate
      INTO v_inv_currency, v_inv_rate
      FROM public.invoices i
     WHERE i.user_id = v_owner
       AND (i.invoice_number = v_debt.invoice_id OR i.id::text = v_debt.invoice_id)
     LIMIT 1;
    IF v_inv_currency = v_pay_currency AND COALESCE(v_inv_rate, 0) > 0 THEN
      v_fx_credit_rate := v_inv_rate;
    END IF;
  END IF;
  v_credit := CASE WHEN v_fx_credit_rate IS NOT NULL THEN round(_currency_amount / v_fx_credit_rate, 8) ELSE v_amount END;

  -- Only an exactly corroborated historical payment may satisfy a new replay request.
  SELECT dp.*
    INTO v_existing_payment
    FROM public.debt_payments dp
   WHERE dp.user_id = v_owner
     AND dp.operation_id = _operation_id
   LIMIT 1;

  IF FOUND THEN
    v_legacy_currency_amount := COALESCE(v_existing_payment.currency_amount,
      CASE WHEN v_existing_payment.currency = 'USD' THEN v_existing_payment.amount END);
    IF v_legacy_currency_amount IS NULL AND v_existing_payment.shift_id IS NOT NULL THEN
      SELECT t.currency_amount INTO v_legacy_currency_amount
        FROM public.shift_transactions t
       WHERE t.user_id = v_owner AND t.shift_id = v_existing_payment.shift_id
         AND t.type = 'debt_payment' AND t.reference_id = _operation_id
         AND t.amount = v_existing_payment.amount AND t.currency = v_existing_payment.currency
         AND t.exchange_rate = v_existing_payment.exchange_rate;
    END IF;
    IF v_existing_payment.debt_id IS DISTINCT FROM _debt_id
       OR v_existing_payment.shift_id IS DISTINCT FROM _shift_id
       OR v_existing_payment.payment_method IS DISTINCT FROM v_payment_method
       OR v_existing_payment.currency IS DISTINCT FROM (v_request->>'currency')
       OR v_existing_payment.exchange_rate IS DISTINCT FROM
          (CASE WHEN v_request->>'currency' = 'USD' THEN 1 ELSE _exchange_rate END)
       OR v_existing_payment.amount IS DISTINCT FROM v_cash_amount
       OR (v_existing_payment.settled_amount - COALESCE(v_existing_payment.rounding_adjustment, 0)) IS DISTINCT FROM v_credit
       OR v_existing_payment.fx_credit_rate IS DISTINCT FROM v_fx_credit_rate
       OR v_legacy_currency_amount IS NULL
       OR v_legacy_currency_amount IS DISTINCT FROM COALESCE(round(_currency_amount, 8),
          round(v_cash_amount * v_existing_payment.exchange_rate, 8)) THEN
      RAISE EXCEPTION 'تعارض في معرّف العملية (%): تعذّر إثبات تطابق بيانات الدفعة السابقة', _operation_id
        USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'total_debt', v_debt.total_debt,
      'total_paid', v_debt.total_paid,
      'remaining_debt', v_debt.remaining_debt,
      'status', v_debt.status,
      'amount', v_existing_payment.amount,
      'settled_amount', v_existing_payment.settled_amount,
      'rounding_adjustment', v_existing_payment.rounding_adjustment
    );
  END IF;

  IF COALESCE(v_debt.status, '') IN ('fully_paid', 'cancelled', 'written_off') THEN
    RAISE EXCEPTION 'لا يمكن تسديد دين مغلق';
  END IF;
  IF v_payment_method NOT IN ('cash', 'transfer') THEN
    RAISE EXCEPTION 'طريقة قبض الدين غير صالحة';
  END IF;
  IF (v_payment_method = 'cash' AND _shift_id IS NULL)
     OR (v_payment_method = 'transfer' AND _shift_id IS NOT NULL) THEN
    RAISE EXCEPTION 'القبض النقدي يتطلب وردية أصلية، والتحويل لا يُرحّل إلى الصندوق';
  END IF;

  PERFORM public._begin_operation_time(v_owner, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(v_owner, CURRENT_DATE, 'تسديد دين');

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'أدخل مبلغًا صحيحًا أكبر من الصفر';
  END IF;

  v_prev_remaining := round(COALESCE(v_debt.remaining_debt, v_debt.total_debt - COALESCE(v_debt.total_paid, 0))::numeric, 8);

  IF v_credit > v_prev_remaining + 0.05 THEN
    RAISE EXCEPTION 'المبلغ المدخل (%) أكبر من المتبقي (%)', v_credit, v_prev_remaining;
  END IF;

  -- Separate cash tendered from debt settlement (snapping within 0.05 USD, F-26; the difference is kept in rounding_adjustment)
  IF abs(v_prev_remaining - v_credit) <= 0.05 THEN
    v_settlement := v_prev_remaining;
    v_new_remaining := 0;
    v_new_total_paid := v_debt.total_debt;
    v_rounding_adjustment := round(v_settlement - v_cash_amount, 8);
    IF abs(v_rounding_adjustment) > 0 THEN
      v_rounding_note := ' (تعديل تقريب: ' || v_rounding_adjustment::text || ' USD)';
    END IF;
  ELSE
    v_settlement := v_credit;
    v_rounding_adjustment := round(v_settlement - v_cash_amount, 8);
    v_new_remaining := GREATEST(round(v_prev_remaining - v_credit, 8), 0);
    v_new_total_paid := round(COALESCE(v_debt.total_paid, 0) + v_credit, 8);
  END IF;

  IF v_fx_credit_rate IS NOT NULL THEN
    v_fx_difference := round(v_cash_amount - v_credit, 8);   -- > 0 gain, < 0 loss (rate difference only)
    v_rounding_adjustment := round(v_settlement - v_credit, 8);   -- F-26 snapping, kept apart from the FX difference
    v_rounding_note := CASE WHEN v_fx_difference <> 0 THEN ' (فرق صرف: ' || v_fx_difference::text || ' USD)' ELSE '' END
      || CASE WHEN v_rounding_adjustment <> 0 THEN ' (تعديل تقريب: ' || v_rounding_adjustment::text || ' USD)' ELSE '' END;
  END IF;

  v_tx_currency := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  v_tx_exchange_rate := CASE WHEN v_tx_currency = 'USD' THEN 1 ELSE _exchange_rate END;
  IF COALESCE(v_tx_exchange_rate, 0) <= 0 THEN RAISE EXCEPTION 'سعر صرف الدفعة غير صالح'; END IF;
  v_tx_currency_amount := COALESCE(round(_currency_amount, 8), round(v_cash_amount * v_tx_exchange_rate, 8));
  IF v_tx_currency_amount < 0 OR abs(v_tx_currency_amount / v_tx_exchange_rate - v_cash_amount) > 0.005
     OR (v_cash_amount > 0 AND v_tx_currency_amount <= 0) THEN
    RAISE EXCEPTION 'مبلغ العملة الأصلية لا يطابق مبلغ الدفعة';
  END IF;

  IF _shift_id IS NOT NULL THEN
    PERFORM 1 FROM public.cash_shifts
     WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL
       FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الوردية غير موجودة أو مغلقة أو لا تتبع لهذا المتجر';
    END IF;
  END IF;

  UPDATE public.debts
     SET total_paid = v_new_total_paid,
         remaining_debt = v_new_remaining,
         status = CASE WHEN v_new_remaining <= 0 THEN 'fully_paid' ELSE 'partially_paid' END,
         notes = CASE WHEN v_rounding_note <> '' THEN concat_ws(E'\n', NULLIF(notes, ''), 'تسديد دين' || v_rounding_note) ELSE notes END,
         updated_at = now()
   WHERE id = _debt_id
  RETURNING * INTO v_debt;

  INSERT INTO public.debt_payments(
    user_id, debt_id, operation_id, amount,
    settled_amount, rounding_adjustment,
    currency, currency_amount, exchange_rate, payment_method,
    paid_by, shift_id, fx_difference_usd, fx_credit_rate
  ) VALUES (
    v_owner, _debt_id, _operation_id, v_cash_amount,
    v_settlement, v_rounding_adjustment,
    v_tx_currency, v_tx_currency_amount, v_tx_exchange_rate, v_payment_method,
    auth.uid(), _shift_id, v_fx_difference, v_fx_credit_rate
  );

  IF _shift_id IS NOT NULL AND v_cash_amount > 0 THEN
    INSERT INTO public.shift_transactions(
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, reference_id, notes
    ) VALUES (
      _shift_id, v_owner, 'debt_payment', v_cash_amount,
      v_tx_currency, v_tx_currency_amount, v_tx_exchange_rate,
      _operation_id,
      'تسديد دين للعميل: ' || COALESCE(v_debt.customer_name, '') || v_rounding_note
    );

    IF FOUND THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) + v_cash_amount, 8),
             updated_at = now()
       WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL;
    END IF;
  END IF;

  IF v_debt.invoice_id IS NOT NULL AND NOT COALESCE(v_debt.is_cash_debt, false) THEN
    UPDATE public.invoices i
       SET debt_paid = v_debt.total_paid,
           debt_remaining = v_debt.remaining_debt,
           status = CASE
             WHEN i.status IN ('refunded', 'cancelled') THEN i.status
             WHEN v_debt.remaining_debt <= 0 THEN 'paid'
             ELSE 'pending'
           END,
           updated_at = now()
     WHERE i.user_id = v_owner
       AND (i.invoice_number = v_debt.invoice_id OR i.id::text = v_debt.invoice_id);

    IF v_prev_remaining > 0 THEN
      IF v_new_remaining <= 0 THEN
        v_installment_ratio := 1.0;
      ELSE
        v_installment_ratio := LEAST(1.0, round(v_settlement / v_prev_remaining, 6));
      END IF;

      FOR p IN
        SELECT * FROM public.partners
         WHERE user_id = v_owner
           AND pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', v_debt.invoice_id))
         FOR UPDATE
      LOOP
        _updated_details := '[]'::jsonb;
        _total_confirmed := 0;

        FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(p.pending_profit_details, '[]'::jsonb))
        LOOP
          IF (_item->>'invoiceId') = v_debt.invoice_id THEN
            _item_amt := (_item->>'amount')::numeric;

            IF v_new_remaining <= 0 THEN
              _confirm_amt := _item_amt;
            ELSE
              _confirm_amt := round(_item_amt * v_installment_ratio, 8);
              IF abs(_item_amt - _confirm_amt) > 0.0001 THEN
                _updated_details := _updated_details || jsonb_set(_item, '{amount}', to_jsonb(round(_item_amt - _confirm_amt, 8)));
              END IF;
            END IF;

            _total_confirmed := _total_confirmed + _confirm_amt;
          ELSE
            _updated_details := _updated_details || _item;
          END IF;
        END LOOP;

        IF _total_confirmed <> 0 THEN
          _updated_history := '[]'::jsonb;
          FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(p.profit_history, '[]'::jsonb))
          LOOP
            IF (_item->>'invoiceId') = v_debt.invoice_id AND (_item->>'isDebt')::boolean = true AND v_new_remaining <= 0 THEN
              _updated_history := _updated_history || jsonb_set(_item, '{isDebt}', 'false'::jsonb);
            ELSIF (_item->>'invoiceId') = v_debt.invoice_id AND v_new_remaining <= 0
                  AND (COALESCE((_item->>'isRelease')::boolean, false) OR COALESCE(_item->>'id', '') LIKE '%-rel')
                  AND NOT COALESCE((_item->>'superseded')::boolean, false) THEN
              _updated_history := _updated_history || jsonb_set(_item, '{superseded}', 'true'::jsonb);
            ELSE
              _updated_history := _updated_history || _item;
            END IF;
          END LOOP;

          IF v_new_remaining > 0 THEN
            _updated_history := _updated_history || jsonb_build_object(
              'id', extract(epoch from now())::text || p.id::text || '-rel',
              'invoiceId', v_debt.invoice_id,
              'amount', _total_confirmed,
              'category', 'تحرير دفعة دين',
              'isRelease', true,
              'isDebt', false,
              'createdAt', public._operation_time()
            );
          END IF;

          UPDATE public.partners
             SET pending_profit = round((SELECT COALESCE(SUM((x->>'amount')::numeric), 0) FROM jsonb_array_elements(_updated_details) x), 8),
                 confirmed_profit = round(COALESCE(confirmed_profit, 0) + _total_confirmed, 8),
                 current_balance = round(COALESCE(current_balance, 0) + _total_confirmed, 8),
                 total_profit_earned = round(COALESCE(total_profit_earned, 0) + _total_confirmed, 8),
                 pending_profit_details = _updated_details,
                 profit_history = _updated_history,
                 updated_at = now()
           WHERE id = p.id;
        END IF;
      END LOOP;
    END IF;
  END IF;

  -- Deterministic single-customer lookup (strict uniqueness for both phone and name)
  v_resolved_customer_id := v_debt.customer_id;
  IF v_resolved_customer_id IS NULL THEN
    IF NULLIF(trim(COALESCE(v_debt.customer_phone, '')), '') IS NOT NULL THEN
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] ELSE NULL END
        INTO v_resolved_customer_id
        FROM public.customers
       WHERE user_id = v_owner
         AND trim(COALESCE(phone, '')) = trim(v_debt.customer_phone);
    END IF;
    IF v_resolved_customer_id IS NULL AND NULLIF(trim(COALESCE(v_debt.customer_name, '')), '') IS NOT NULL THEN
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] ELSE NULL END
        INTO v_resolved_customer_id
        FROM public.customers
       WHERE user_id = v_owner
         AND trim(COALESCE(name, '')) = trim(v_debt.customer_name);
    END IF;
  END IF;

  IF v_resolved_customer_id IS NOT NULL THEN
    PERFORM public.recalc_customer_open_debt(v_owner, v_resolved_customer_id);
  END IF;

  v_response := jsonb_build_object(
    'success', true,
    'total_debt', v_debt.total_debt,
    'total_paid', v_debt.total_paid,
    'remaining_debt', v_debt.remaining_debt,
    'status', v_debt.status,
    'amount', v_cash_amount,
    'settled_amount', v_settlement,
    'rounding_adjustment', v_rounding_adjustment,
    'fx_difference_usd', v_fx_difference,
    'fx_credit_rate', v_fx_credit_rate,
    'confirmed_profit', _total_confirmed
  );
  INSERT INTO public.sales_settlement_replays(user_id, kind, operation_id, request, response)
  VALUES (v_owner, 'debt_payment', _operation_id, v_request, v_response);
  RETURN v_response;
END;
$function$
;

REVOKE ALL ON FUNCTION public.record_debt_payment_atomic(_debt_id uuid, _amount numeric, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _payment_method text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_debt_payment_atomic(_debt_id uuid, _amount numeric, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _payment_method text, timestamp with time zone) TO authenticated, service_role;

-- record_shift_movement_atomic
DROP FUNCTION IF EXISTS public.record_shift_movement_atomic(_id uuid, _shift_id uuid, _type text, _amount numeric, _reference_id text, _notes text, _currency text, _currency_amount numeric, _exchange_rate numeric);
CREATE FUNCTION public.record_shift_movement_atomic(_id uuid, _shift_id uuid, _type text, _amount numeric, _reference_id text DEFAULT NULL::text, _notes text DEFAULT NULL::text, _currency text DEFAULT NULL::text, _currency_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _amt numeric := round(COALESCE(_amount, 0)::numeric, 8);
  _shift record;
  _row public.shift_transactions%ROWTYPE;
  _ref text := NULLIF(trim(COALESCE(_reference_id, '')), '');
  _delta numeric;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF _id IS NULL THEN RAISE EXCEPTION 'معرّف حركة الصندوق مطلوب'; END IF;
  -- Replay of the same client id: the stored row, nothing new.
  SELECT * INTO _row FROM public.shift_transactions WHERE id = _id;
  IF FOUND THEN
    IF _row.user_id <> _owner THEN RAISE EXCEPTION 'غير مصرح'; END IF;
    RETURN jsonb_build_object('id', _row.id, 'status', 'replayed');
  END IF;
  IF _type IS NULL OR _type NOT IN ('sale', 'digital_sale', 'refund', 'deposit_capital', 'deposit_revenue', 'deposit_purchase_cover') THEN
    RAISE EXCEPTION 'نوع حركة الصندوق غير مسموح من التطبيق: %', COALESCE(_type, '-');
  END IF;
  IF _amt <= 0 THEN RAISE EXCEPTION 'مبلغ حركة الصندوق يجب أن يكون أكبر من الصفر'; END IF;
  SELECT id, user_id, closed_at INTO _shift FROM public.cash_shifts WHERE id = _shift_id FOR UPDATE;
  IF NOT FOUND OR _shift.user_id <> _owner THEN RAISE EXCEPTION 'الوردية غير موجودة لهذا المتجر'; END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  IF _shift.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'حركة لوردية مغلقة: تبقى معلقة للمطابقة اليدوية من المالك (F-20)';
  END IF;

  IF _ref IS NOT NULL AND EXISTS (SELECT 1 FROM public.shift_transactions
                                   WHERE shift_id = _shift_id AND type = _type AND reference_id = _ref) THEN
    -- Same rule as the old client path.
    IF _type = 'sale' THEN RETURN jsonb_build_object('status', 'duplicate_reference'); END IF;
    _ref := _ref || '#' || left(_id::text, 8);
  END IF;

  INSERT INTO public.shift_transactions(id, shift_id, user_id, type, amount, reference_id, notes, currency, currency_amount, exchange_rate)
  VALUES (_id, _shift_id, _owner, _type, _amt, _ref, NULLIF(_notes, ''),
          COALESCE(NULLIF(upper(trim(COALESCE(_currency, ''))), ''), 'USD'),
          CASE WHEN _currency_amount IS NULL THEN NULL ELSE round(_currency_amount::numeric, 8) END,
          COALESCE(_exchange_rate, 1))
  ON CONFLICT (shift_id, type, reference_id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'duplicate_reference'); END IF;

  -- Q-11: the cache follows the movement just written (same sign table as close_cash_shift_atomic).
  _delta := CASE WHEN _type IN ('sale', 'deposit_capital', 'deposit_revenue', 'deposit_purchase_cover') THEN _amt
                 WHEN _type = 'refund' THEN -_amt
                 ELSE 0 END;
  IF _delta <> 0 THEN
    UPDATE public.cash_shifts SET expected_balance = round(COALESCE(expected_balance, 0) + _delta, 8), updated_at = now()
     WHERE id = _shift_id;
  END IF;
  RETURN jsonb_build_object('id', _id, 'status', 'inserted');
END $function$
;

REVOKE ALL ON FUNCTION public.record_shift_movement_atomic(_id uuid, _shift_id uuid, _type text, _amount numeric, _reference_id text, _notes text, _currency text, _currency_amount numeric, _exchange_rate numeric, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_shift_movement_atomic(_id uuid, _shift_id uuid, _type text, _amount numeric, _reference_id text, _notes text, _currency text, _currency_amount numeric, _exchange_rate numeric, timestamp with time zone) TO authenticated, service_role;

-- refund_invoice_atomic
DROP FUNCTION IF EXISTS public.refund_invoice_atomic(_invoice_number text, _source text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text);
CREATE FUNCTION public.refund_invoice_atomic(_invoice_number text, _source text DEFAULT 'online'::text, _shift_id uuid DEFAULT NULL::uuid, _currency text DEFAULT NULL::text, _currency_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric, _settlement_mode text DEFAULT 'drawer'::text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(success boolean, already_refunded boolean, invoice_id uuid, invoice_number text, invoice_total numeric, invoice_currency text, restored_item_count integer, restored_unit_count numeric, deleted_debt_amount numeric, customer_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _invoice public.invoices%ROWTYPE;
  _restored_items integer := 0;
  _restored_units numeric := 0;
  _deleted_debt numeric := 0;
  _has_refund boolean := false;
  _track_inventory boolean := true;
  _store_type text;
  _row record;
  _main constant uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  _settlement jsonb;
  _request jsonb;
  _response jsonb;
  _norm_settlement_mode text := lower(COALESCE(NULLIF(trim(_settlement_mode), ''), 'drawer'));

BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  _owner := public.get_owner_id(_caller);

  IF public.can_refund_invoices(auth.uid()) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ليست لديك صلاحية الاسترداد. اطلبها من مالك المتجر' USING ERRCODE = '42501';
  END IF;

  IF _norm_settlement_mode NOT IN ('drawer', 'external_cash') THEN
    RAISE EXCEPTION 'وضع التسوية غير صالح: %', _settlement_mode;
  END IF;

  _request := jsonb_build_object('invoice_number', _invoice_number, 'shift_id', _shift_id,
    'currency', _currency, 'currency_amount', _currency_amount, 'exchange_rate', _exchange_rate, 'settlement_mode', _norm_settlement_mode);
  _response := public._read_sales_settlement_replay(_owner, 'full_refund', _invoice_number, _request);

  SELECT i.* INTO _invoice
  FROM public.invoices i
  WHERE i.invoice_number = _invoice_number AND i.user_id = _owner
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, NULL::uuid, _invoice_number, 0::numeric, NULL::text, 0, 0::numeric, 0::numeric, NULL::text;
    RETURN;
  END IF;

  IF COALESCE(_invoice.status, '') IN ('cancelled', 'written_off') THEN
    RAISE EXCEPTION 'لا يمكن استرداد فاتورة ملغاة أو مشطوبة';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.stock_movements sm
    WHERE sm.user_id = _owner AND sm.invoice_id = _invoice.id AND sm.movement_type = 'refund'
  ) INTO _has_refund;

  -- Idempotent retry: return previously recorded result only (never create a new drawer tx)
  IF _invoice.status = 'refunded' OR _has_refund THEN
    RETURN QUERY SELECT false, true, _invoice.id, _invoice.invoice_number, COALESCE(_invoice.total, 0)::numeric, _invoice.currency::text, 0, 0::numeric, 0::numeric, _invoice.customer_name::text;
    RETURN;
  END IF;

  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'استرداد الفاتورة');

  _settlement := public._allocate_sales_refund(_invoice, 'full_refund', _invoice_number,
    CASE WHEN _invoice.payment_type = 'debt' THEN _invoice.debt_paid ELSE _invoice.total END,
    _shift_id, _norm_settlement_mode);
  PERFORM public._assert_sales_refund_currency(_settlement, _currency, _currency_amount, _exchange_rate);

  SELECT s.store_type INTO _store_type FROM public.stores s WHERE s.user_id = _owner ORDER BY s.created_at LIMIT 1;
  _track_inventory := NOT (COALESCE(_store_type, 'general') IN ('bakery', 'repair', 'restaurant'));

  CREATE TEMP TABLE IF NOT EXISTS pg_temp.refund_items(
    product_id uuid NOT NULL,
    warehouse_key uuid NOT NULL,
    quantity numeric(14,3) NOT NULL,
    PRIMARY KEY(product_id, warehouse_key)
  ) ON COMMIT DROP;
  TRUNCATE pg_temp.refund_items;

  INSERT INTO pg_temp.refund_items(product_id, warehouse_key, quantity)
  SELECT
    ii.product_id,
    COALESCE(ii.stock_warehouse_id, _main),
    SUM(GREATEST(COALESCE(ii.quantity, 0), 0) * (CASE WHEN ii.unit = 'bulk' THEN GREATEST(COALESCE(ii.conversion_factor, 1), 1) ELSE 1 END))
  FROM public.invoice_items ii
  WHERE ii.invoice_id = _invoice.id AND ii.product_id IS NOT NULL
  GROUP BY ii.product_id, COALESCE(ii.stock_warehouse_id, _main)
  ON CONFLICT(product_id, warehouse_key) DO UPDATE SET quantity = pg_temp.refund_items.quantity + EXCLUDED.quantity;

  PERFORM set_config('app.stock_movement_type', 'refund', true);
  PERFORM set_config('app.stock_invoice_id', _invoice.id::text, true);
  PERFORM set_config('app.stock_invoice_number', _invoice.invoice_number, true);
  PERFORM set_config('app.stock_actor_id', _caller::text, true);
  PERFORM set_config('app.stock_source', CASE WHEN _source = 'offline-sync' THEN 'offline-sync' ELSE 'online' END, true);
  PERFORM set_config('app.refund_context', 'allowed', true);

  IF _track_inventory THEN
    FOR _row IN
      SELECT ii.product_id,
             SUM(GREATEST(COALESCE(ii.quantity, 0), 0) * (CASE WHEN ii.unit = 'bulk' THEN GREATEST(COALESCE(ii.conversion_factor, 1), 1) ELSE 1 END)) AS units,
             SUM(GREATEST(COALESCE(ii.quantity, 0), 0) * COALESCE(ii.cost_price, 0)) AS cost_value
        FROM public.invoice_items ii
       WHERE ii.invoice_id = _invoice.id AND ii.product_id IS NOT NULL
       GROUP BY ii.product_id
    LOOP
      IF _row.units > 0 THEN
        PERFORM public._return_stock_wac(_owner, _row.product_id, _row.units, _row.cost_value / _row.units);
      END IF;
    END LOOP;
    FOR _row IN SELECT * FROM pg_temp.refund_items WHERE quantity > 0 LOOP
      IF _row.warehouse_key = _main THEN
        UPDATE public.products SET quantity = COALESCE(quantity, 0) + _row.quantity WHERE id = _row.product_id AND user_id = _owner;
      ELSE
        UPDATE public.warehouse_stock ws SET quantity = COALESCE(ws.quantity, 0) + _row.quantity, last_updated = now()
        WHERE ws.warehouse_id = _row.warehouse_key AND ws.product_id = _row.product_id;
        IF NOT FOUND THEN
          UPDATE public.products SET quantity = COALESCE(quantity, 0) + _row.quantity WHERE id = _row.product_id AND user_id = _owner;
        END IF;
      END IF;
    END LOOP;
    SELECT COUNT(*)::integer, COALESCE(SUM(quantity), 0)::numeric INTO _restored_items, _restored_units FROM pg_temp.refund_items WHERE quantity > 0;
  END IF;

  SELECT COALESCE(SUM(d.remaining_debt), 0)::numeric INTO _deleted_debt FROM public.debts d WHERE d.user_id = _owner AND (d.invoice_id = _invoice.invoice_number OR d.invoice_id = _invoice.id::text);

  UPDATE public.debts d SET status = 'cancelled', remaining_debt = 0, notes = concat_ws(E'\n', NULLIF(d.notes,''), 'ملغى بسبب مرتجع الفاتورة '||public._operation_time()::text), updated_at = now() WHERE d.user_id = _owner AND (d.invoice_id = _invoice.invoice_number OR d.invoice_id = _invoice.id::text);

  IF _invoice.customer_id IS NOT NULL THEN
    UPDATE public.customers c SET total_purchases = s.total_purchases, total_debt = s.total_debt, invoice_count = s.invoice_count
    FROM (
      SELECT
        COALESCE(SUM(i.total) FILTER(WHERE i.id <> _invoice.id AND COALESCE(i.status, '') NOT IN ('refunded', 'cancelled')), 0)::numeric AS total_purchases,
        COALESCE(SUM(i.debt_remaining) FILTER(WHERE i.id <> _invoice.id AND COALESCE(i.status, '') NOT IN ('refunded', 'cancelled', 'paid') AND i.payment_type = 'debt'), 0)::numeric AS total_debt,
        COUNT(*) FILTER(WHERE i.id <> _invoice.id AND COALESCE(i.status, '') NOT IN ('refunded', 'cancelled'))::integer AS invoice_count
      FROM public.invoices i
      WHERE i.user_id = _owner AND i.customer_id = _invoice.customer_id
    ) s
    WHERE c.id = _invoice.customer_id AND c.user_id = _owner;
    PERFORM public.recalc_customer_open_debt(_owner, _invoice.customer_id);
  END IF;

  UPDATE public.invoice_items ii SET profit = 0 WHERE ii.invoice_id = _invoice.id;

  UPDATE public.invoices
  SET status = 'refunded',
      profit = 0,
      debt_remaining = 0,
      notes = concat_ws(E'\n', NULLIF(_invoice.notes, ''), 'Refunded at ' || public._operation_time()::text),
      updated_at = now()
  WHERE id = _invoice.id;

  PERFORM public.revert_invoice_partner_profits_atomic(_invoice.id, 1.0);

  -- Atomically reverse profit_records within the same transaction
  UPDATE public.profit_records
     SET is_reversed = true,
         reversed_at = public._operation_time()
   WHERE user_id = _owner
     AND profit_records.invoice_id IN (_invoice.invoice_number, _invoice.id::text)
     AND is_reversed = false;

  INSERT INTO public.activity_log(user_id, actor_id, actor_name, actor_role, action_type, entity_type, entity_id, entity_name, description, metadata)
  SELECT
    _owner, _caller, COALESCE(p.full_name, _invoice.cashier_name, 'مستخدم'), ur.role::text,
    'invoice_refunded', 'invoice', _invoice.id::text, _invoice.invoice_number,
    'تم استرداد الفاتورة ' || _invoice.invoice_number,
    jsonb_build_object(
      'invoice_number', _invoice.invoice_number,
      'invoice_total', COALESCE(_invoice.total, 0),
      'invoice_currency', _invoice.currency,
      'cash_refund_amount', (_settlement->>'cash')::numeric,
      'digital_to_refund', (_settlement->>'digital')::numeric,
      'receipt_allocation', true,
      'settlement_allocations', _settlement->'allocations',
      'shift_id', _shift_id,
      'settlement_mode', _norm_settlement_mode,
      'restored_items', _restored_items,
      'restored_units', _restored_units,
      'deleted_debt_amount', _deleted_debt,
      'source', CASE WHEN _source = 'offline-sync' THEN 'offline-sync' ELSE 'online' END
    )
  FROM (SELECT 1) seed
  LEFT JOIN public.profiles p ON p.user_id = _caller
  LEFT JOIN public.user_roles ur ON ur.user_id = _caller
  LIMIT 1;

  _response := _settlement || jsonb_build_object('invoice_id', _invoice.id, 'invoice_number', _invoice.invoice_number,
    'restored_item_count', _restored_items, 'restored_unit_count', _restored_units, 'deleted_debt_amount', _deleted_debt);
  INSERT INTO public.sales_settlement_replays(user_id, kind, operation_id, request, response)
  VALUES (_owner, 'full_refund', _invoice_number, _request, _response);

  RETURN QUERY SELECT true, false, _invoice.id, _invoice.invoice_number, COALESCE(_invoice.total, 0)::numeric, _invoice.currency::text, _restored_items, _restored_units, _deleted_debt, _invoice.customer_name::text;
END;
$function$
;

REVOKE ALL ON FUNCTION public.refund_invoice_atomic(_invoice_number text, _source text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refund_invoice_atomic(_invoice_number text, _source text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text, timestamp with time zone) TO authenticated, service_role;

-- refund_invoice_partial_atomic
DROP FUNCTION IF EXISTS public.refund_invoice_partial_atomic(_invoice_number text, _items jsonb, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text);
CREATE FUNCTION public.refund_invoice_partial_atomic(_invoice_number text, _items jsonb, _operation_id text, _shift_id uuid DEFAULT NULL::uuid, _currency text DEFAULT NULL::text, _currency_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric, _settlement_mode text DEFAULT 'drawer'::text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.invoices%ROWTYPE; _owner uuid; _item jsonb; _pid uuid; _pname text; _qty numeric; _avail numeric;
  _line record; _take numeric; _factor numeric;
  _gross numeric := 0; _refund numeric := 0; _cogs numeric := 0; _restored numeric := 0;
  _returned_lines jsonb := '[]'::jsonb;
  _new_sub numeric; _new_disc numeric; _new_tax numeric; _new_total numeric; _new_profit numeric;
  _remaining_units numeric; _full boolean; _debt_red numeric := 0; _cash numeric := 0; _paid_red numeric := 0; _new_debt numeric;
  _digital_to_refund numeric := 0;
  _drawer_tx_recorded boolean := false;
  _drawer_refund_usd numeric := 0;
  _norm_settlement_mode text := lower(COALESCE(NULLIF(trim(_settlement_mode), ''), 'drawer'));
  _profit_ratio numeric := 0;
  _f numeric := 1;
  _disc_ratio numeric := 0;
  _profit_red numeric := 0;
  _unit_factor numeric := 1;
  _track_inventory boolean := true;
  _store_type text;
  _category_profits jsonb := '{}'::jsonb;
  _line_cat text;
  _line_profit_red numeric;
  _prev_meta jsonb;
  _prev_cash numeric := 0;
  _ccy text;
  _rate numeric;
  _ccy_amt numeric;
  _shift_ref text;
  _inserted int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  _owner := public.get_owner_id(auth.uid());

  IF NOT public.can_refund_invoices(auth.uid()) THEN
    RAISE EXCEPTION 'ليست لديك صلاحية الاسترداد. اطلبها من مالك المتجر' USING ERRCODE = '42501';
  END IF;

  IF _norm_settlement_mode NOT IN ('drawer', 'external_cash') THEN
    RAISE EXCEPTION 'وضع التسوية غير صالح: %', _settlement_mode;
  END IF;

  SELECT * INTO _inv FROM public.invoices WHERE invoice_number=_invoice_number AND user_id=_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'error','invoice_not_found'); END IF;
  IF COALESCE(_inv.status, '') IN ('cancelled', 'written_off') THEN
    RAISE EXCEPTION 'لا يمكن استرداد فاتورة ملغاة أو مشطوبة';
  END IF;
  IF _inv.status='refunded' THEN
    SELECT COALESCE((al.metadata->>'cash_to_refund')::numeric, 0)
      INTO _prev_cash
    FROM public.activity_log al
    WHERE al.user_id = _owner
      AND al.action_type = 'partial_refund'
      AND al.entity_id = _inv.id::text
    ORDER BY al.created_at DESC
    LIMIT 1;
    RETURN jsonb_build_object(
      'success', true,
      'already_refunded', true,
      'already_processed', true,
      'invoice_id', _inv.id,
      'invoice_number', _inv.invoice_number,
      'new_total', _inv.total,
      'cash_to_refund', COALESCE(_prev_cash, 0),
      'drawer_tx_recorded', false,
      'drawer_refund_usd', 0,
      'digital_to_refund', 0
    );
  END IF;
  IF _operation_id IS NOT NULL THEN
    SELECT al.metadata INTO _prev_meta
    FROM public.activity_log al
    WHERE al.user_id = _owner
      AND al.action_type = 'partial_refund'
      AND al.metadata->>'operation_id' = _operation_id
    ORDER BY al.created_at DESC
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'success', true,
        'already_processed', true,
        'invoice_id', _inv.id,
        'invoice_number', _inv.invoice_number,
        'new_total', _inv.total,
        'new_profit', _inv.profit,
        'new_debt_remaining', _inv.debt_remaining,
        'cash_to_refund', COALESCE((_prev_meta->>'cash_to_refund')::numeric, 0),
        'drawer_tx_recorded', false,
        'drawer_refund_usd', 0,
        'digital_to_refund', COALESCE((_prev_meta->>'digital_to_refund')::numeric, 0)
      );
    END IF;
  END IF;

  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'الاسترداد الجزئي');

  SELECT s.store_type INTO _store_type FROM public.stores s WHERE s.user_id = _owner ORDER BY s.created_at LIMIT 1;
  _track_inventory := NOT (COALESCE(_store_type, 'general') IN ('bakery', 'repair', 'restaurant'));

  _factor := CASE WHEN COALESCE(_inv.subtotal,0) > 0 THEN COALESCE(_inv.total,0)/_inv.subtotal ELSE 1 END;
  IF COALESCE(_inv.tax_inclusive, false) AND COALESCE(_inv.tax_rate, 0) > 0 THEN
    _f := 1 / (1 + _inv.tax_rate / 100);
  END IF;
  IF COALESCE(_inv.subtotal,0) > 0 THEN
    _disc_ratio := LEAST(GREATEST(COALESCE(_inv.discount,0) / _inv.subtotal, 0), 1);
  END IF;

  PERFORM set_config('app.stock_movement_type','partial_refund',true);
  PERFORM set_config('app.stock_invoice_id',_inv.id::text,true);
  PERFORM set_config('app.stock_invoice_number',_inv.invoice_number,true);
  PERFORM set_config('app.stock_actor_id',auth.uid()::text,true);
  PERFORM set_config('app.stock_source','partial_refund',true);

  FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_items,'[]'::jsonb)) LOOP
    _pid := NULLIF(_item->>'product_id','')::uuid;
    _pname := NULLIF(regexp_replace(trim(COALESCE(_item->>'product_name','')),'\s+',' ','g'),'');
    _qty := round(COALESCE(NULLIF(_item->>'quantity','')::numeric,0),3);
    IF _qty <= 0 THEN CONTINUE; END IF;

    SELECT COALESCE(SUM(quantity),0) INTO _avail FROM public.invoice_items ii
    WHERE ii.invoice_id=_inv.id AND ((_pid IS NOT NULL AND ii.product_id=_pid) OR (_pid IS NULL AND regexp_replace(trim(ii.product_name),'\s+',' ','g')=_pname));
    IF _avail < _qty THEN RAISE EXCEPTION 'Refund quantity % exceeds remaining % for %',_qty,_avail,COALESCE(_pname,'item'); END IF;

    FOR _line IN SELECT * FROM public.invoice_items ii
      WHERE ii.invoice_id=_inv.id AND ii.quantity>0 AND ((_pid IS NOT NULL AND ii.product_id=_pid) OR (_pid IS NULL AND regexp_replace(trim(ii.product_name),'\s+',' ','g')=_pname))
      ORDER BY ii.id FOR UPDATE
    LOOP
      EXIT WHEN _qty <= 0;
      _take := LEAST(_qty, _line.quantity);
      UPDATE public.invoice_items SET quantity=quantity-_take,
        amount_original=CASE
          WHEN COALESCE(_line.quantity, 0) > 0 AND COALESCE(_line.amount_original, 0) <> 0
            THEN round(_line.amount_original * (quantity - _take) / _line.quantity, 8)
          ELSE round(COALESCE(unit_price, 0) * (quantity - _take) * COALESCE(_inv.exchange_rate, 1), 8)
        END,
        amount_usd=round(COALESCE(unit_price,0)*(quantity-_take),8),
        profit=round(COALESCE(unit_price,0)*(quantity-_take)*(1-_disc_ratio)*_f - COALESCE(cost_price,0)*(quantity-_take),8)
      WHERE id=_line.id;
      _unit_factor := CASE WHEN COALESCE(_line.unit,'piece') = 'bulk' THEN GREATEST(COALESCE(_line.conversion_factor,1),1) ELSE 1 END;
      _gross := _gross + _take*COALESCE(_line.unit_price,0);
      _cogs := _cogs + _take*COALESCE(_line.cost_price,0);

      -- Accumulate per-category refunded profit for exact category partner reversal
      -- Prefer category_snapshot frozen at sale time; fall back to current product category
      _line_cat := NULLIF(trim(_line.category_snapshot), '');
      IF _line_cat IS NULL AND _line.product_id IS NOT NULL THEN
        SELECT NULLIF(trim(p.category), '')
          INTO _line_cat
        FROM public.products p
        WHERE p.id = _line.product_id AND p.user_id = _owner;
      END IF;
      _line_cat := COALESCE(_line_cat, 'عام');
      _line_profit_red := round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f - _take * COALESCE(_line.cost_price, 0), 8);
      _returned_lines := _returned_lines || jsonb_build_array(jsonb_build_object(
        'line_id', _line.id, 'product_id', _line.product_id, 'product_name', _line.product_name,
        'quantity', _take, 'unit_price', COALESCE(_line.unit_price, 0), 'unit', COALESCE(_line.unit, 'piece'),
        'net_revenue', round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f, 8),
        'cost', round(_take * COALESCE(_line.cost_price, 0), 8),
        'profit', _line_profit_red));
      IF _line_profit_red <> 0 THEN
        _category_profits := jsonb_set(
          _category_profits,
          ARRAY[_line_cat],
          to_jsonb(round(COALESCE((_category_profits->>_line_cat)::numeric, 0) + _line_profit_red, 8)),
          true
        );
      END IF;

      IF _track_inventory AND _line.product_id IS NOT NULL THEN
        PERFORM public._return_stock_wac(_owner, _line.product_id, _take * _unit_factor, COALESCE(_line.cost_price, 0) / _unit_factor);
        IF _line.stock_warehouse_id IS NOT NULL THEN
          UPDATE public.warehouse_stock SET quantity=COALESCE(quantity,0)+_take*_unit_factor,last_updated=now()
          WHERE warehouse_id=_line.stock_warehouse_id AND product_id=_line.product_id;
          IF NOT FOUND THEN
            UPDATE public.products SET quantity=COALESCE(quantity,0)+_take*_unit_factor WHERE id=_line.product_id AND user_id=_owner;
          END IF;
        ELSE
          UPDATE public.products SET quantity=COALESCE(quantity,0)+_take*_unit_factor WHERE id=_line.product_id AND user_id=_owner;
        END IF;
      END IF;
      _restored := _restored + _take;
      _qty := _qty - _take;
    END LOOP;
  END LOOP;

  IF _restored <= 0 THEN RAISE EXCEPTION 'No items selected for refund'; END IF;

  -- Run explicit serial validation/release BEFORE updating invoices.status to 'refunded'
  -- so trg_release_serials_on_refund does not pre-release serials and break final partial refunds.
  DECLARE _ri record; _sid uuid; _released int; -- _refund_serial_release_v2
  BEGIN
    FOR _ri IN
      SELECT (e->>'product_id')::uuid AS pid,
             floor(COALESCE((e->>'quantity')::numeric,0) * COALESCE((SELECT CASE WHEN ii.unit='bulk' THEN GREATEST(COALESCE(ii.conversion_factor,1),1) ELSE 1 END FROM public.invoice_items ii WHERE ii.invoice_id=_inv.id AND ii.product_id=(e->>'product_id')::uuid LIMIT 1),1))::int AS q,
             CASE WHEN jsonb_typeof(e->'serials') = 'array' THEN ARRAY(SELECT lower(trim(x)) FROM jsonb_array_elements_text(e->'serials') x WHERE trim(x) <> '') ELSE NULL END AS req_serials
      FROM jsonb_array_elements(_items) e
      WHERE NULLIF(e->>'product_id','') IS NOT NULL
    LOOP
      IF _ri.q > 0 AND EXISTS (SELECT 1 FROM public.products WHERE id=_ri.pid AND track_serials) THEN
        IF _ri.req_serials IS NOT NULL AND cardinality(_ri.req_serials) > 0 THEN
          IF cardinality(_ri.req_serials) <> _ri.q THEN
            RAISE EXCEPTION 'عدد الأرقام التسلسلية المحددة للاسترداد (%) لا يطابق الكمية (%)', cardinality(_ri.req_serials), _ri.q;
          END IF;
          _released := 0;
          FOR _sid IN
            SELECT id FROM public.product_serials
             WHERE user_id=_owner AND sold_invoice_id=_inv.id AND product_id=_ri.pid AND status='sold'
               AND lower(serial) = ANY(_ri.req_serials)
             FOR UPDATE
          LOOP
            UPDATE public.product_serials SET status='in_stock', sold_invoice_id=NULL, sold_invoice_number=NULL, sold_at=NULL, customer_name=NULL, warranty_until=NULL, updated_at=now() WHERE id=_sid;
            INSERT INTO public.product_serial_events(user_id,serial_id,event,ref,actor) VALUES (_owner,_sid,'customer_return',_inv.invoice_number,auth.uid());
            _released := _released + 1;
          END LOOP;
          IF _released <> cardinality(_ri.req_serials) THEN
            RAISE EXCEPTION 'بعض الأرقام التسلسلية المحددة غير مرتبطة بهذه الفاتورة أو سبق إرجاعها';
          END IF;
        ELSE
          FOR _sid IN SELECT id FROM public.product_serials WHERE user_id=_owner AND sold_invoice_id=_inv.id AND product_id=_ri.pid AND status='sold' ORDER BY sold_at DESC, id LIMIT _ri.q FOR UPDATE LOOP
            UPDATE public.product_serials SET status='in_stock', sold_invoice_id=NULL, sold_invoice_number=NULL, sold_at=NULL, customer_name=NULL, warranty_until=NULL, updated_at=now() WHERE id=_sid;
            INSERT INTO public.product_serial_events(user_id,serial_id,event,ref,actor) VALUES (_owner,_sid,'customer_return',_inv.invoice_number,auth.uid());
          END LOOP;
        END IF;
      END IF;
    END LOOP;
  END;

  _refund := round(_gross*_factor,8);
  _profit_red := round(_gross*(1-_disc_ratio)*_f - _cogs, 8);
  _new_sub := GREATEST(round(COALESCE(_inv.subtotal,0)-_gross,8),0);
  IF COALESCE(_inv.subtotal,0) > 0 THEN
    _new_disc := round(COALESCE(_inv.discount,0)*_new_sub/_inv.subtotal,8);
    _new_tax := round(COALESCE(_inv.tax_amount,0)*_new_sub/_inv.subtotal,8);
  ELSE _new_disc := 0; _new_tax := 0; END IF;
  _new_total := GREATEST(round(COALESCE(_inv.total,0)-_refund,8),0);
  _new_profit := round(COALESCE(_inv.profit,0)-_profit_red,8);

  SELECT COALESCE(SUM(quantity),0) INTO _remaining_units FROM public.invoice_items WHERE invoice_id=_inv.id;
  _full := _remaining_units <= 0;
  IF _full THEN _new_total := 0; _new_profit := 0; _new_sub := 0; _new_disc := 0; _new_tax := 0; END IF;

  IF _full THEN
    _profit_ratio := 1.0;
  ELSIF COALESCE(_inv.profit, 0) <> 0 THEN
    _profit_ratio := LEAST(GREATEST(_profit_red / _inv.profit, 0.0), 1.0);
  ELSE
    _profit_ratio := LEAST(GREATEST(_refund / GREATEST(COALESCE(_inv.total, 0.0001), 0.0001), 0.0), 1.0);
  END IF;

  IF _inv.payment_type='debt' THEN
    _debt_red := LEAST(_refund, GREATEST(COALESCE(_inv.debt_remaining,0),0));
    _paid_red := round(_refund-_debt_red,8);
  ELSE
    _debt_red := 0;
    _paid_red := 0;
  END IF;

  IF COALESCE(_inv.payment_method, 'cash') = 'digital' THEN
    _cash := 0;
    _digital_to_refund := CASE WHEN _inv.payment_type='debt' THEN _paid_red ELSE _refund END;
  ELSIF _inv.payment_type='debt' THEN
    _cash := _paid_red;
    _digital_to_refund := 0;
  ELSE
    _cash := _refund;
    _digital_to_refund := 0;
  END IF;

  _new_debt := CASE WHEN _inv.payment_type='debt' THEN GREATEST(round(COALESCE(_inv.debt_remaining,0)-_debt_red,8),0) ELSE COALESCE(_inv.debt_remaining,0) END;

  -- Drawer shift guard & atomic cash drawer refund when _cash > 0
  IF _cash > 0 AND COALESCE(_inv.payment_method, 'cash') = 'cash' AND _norm_settlement_mode <> 'external_cash' THEN
    IF _shift_id IS NULL THEN
      RAISE EXCEPTION 'يجب فتح وردية صندوق نشطة لتنفيذ الاسترداد النقدي أو اختيار التسوية النقدية الخارجية';
    END IF;

    PERFORM 1 FROM public.cash_shifts
    WHERE id = _shift_id AND user_id = _owner AND closed_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الوردية غير موجودة أو مغلقة أو لا تتبع لهذا المتجر';
    END IF;

    _ccy := upper(COALESCE(NULLIF(trim(_currency), ''), NULLIF(trim(_inv.currency), ''), 'USD'));
    IF _ccy = 'USD' THEN
      _rate := 1.0;
      _ccy_amt := round(_cash, 2);
    ELSE
      _rate := COALESCE(_exchange_rate, NULLIF(_inv.exchange_rate, 0), 0);
      IF _rate <= 0 THEN
        RAISE EXCEPTION 'سعر الصرف غير صالح';
      END IF;
      _ccy_amt := round(COALESCE(_currency_amount, _cash * _rate), 2);
      IF _ccy_amt <= 0 THEN
        RAISE EXCEPTION 'المبلغ الأصلي غير صالح';
      END IF;
      IF _currency_amount IS NOT NULL AND _currency_amount > 0 THEN
        IF abs(_ccy_amt - round(_cash * _rate, 2)) > GREATEST(0.05, _ccy_amt * 0.01) THEN
          RAISE EXCEPTION 'تعارض في تحويل العملة: المبلغ الأصلي (%) لا يطابق المبلغ بالدولار (%) × سعر الصرف (%)',
            _ccy_amt, round(_cash, 2), _rate;
        END IF;
      END IF;
    END IF;

    _shift_ref := COALESCE(NULLIF(trim(_operation_id), ''), _inv.invoice_number || ':' || gen_random_uuid()::text);
    INSERT INTO public.shift_transactions (
      shift_id, user_id, type, amount, currency_amount, currency, exchange_rate, notes, reference_id
    ) VALUES (
      _shift_id, _owner, 'refund', round(_cash, 8), _ccy_amt, _ccy, _rate,
      'استرداد جزئي للفاتورة ' || _inv.invoice_number,
      _shift_ref
    )
    ON CONFLICT (shift_id, type, reference_id) DO NOTHING;

    GET DIAGNOSTICS _inserted = ROW_COUNT;
    IF _inserted > 0 THEN
      UPDATE public.cash_shifts
      SET expected_balance = round(COALESCE(expected_balance, 0) - _cash, 8),
          updated_at = now()
      WHERE id = _shift_id;
      _drawer_tx_recorded := true;
      _drawer_refund_usd := round(_cash, 8);
    END IF;
  END IF;

  IF _full THEN PERFORM set_config('app.refund_context','allowed',true); END IF;
  UPDATE public.invoices SET subtotal=_new_sub, discount=_new_disc, tax_amount=_new_tax, total=_new_total, profit=_new_profit,
    debt_remaining=_new_debt, debt_paid=CASE WHEN payment_type='debt' THEN GREATEST(round(COALESCE(debt_paid,0)-_paid_red,8),0) ELSE debt_paid END,
    status=CASE WHEN _full THEN 'refunded' WHEN payment_type='debt' AND _new_debt<=0 THEN 'paid' ELSE status END,
    notes=concat_ws(E'\n',NULLIF(notes,''),'Partial refund '||_refund::text||' at '||public._operation_time()::text),
    updated_at=now()
  WHERE id=_inv.id;

  IF _profit_ratio > 0 OR (_category_profits IS NOT NULL AND _category_profits <> '{}'::jsonb) THEN
    PERFORM public.revert_invoice_partner_profits_atomic(
      _inv.id,
      _profit_ratio,
      CASE WHEN _full THEN NULL ELSE NULLIF(_category_profits, '{}'::jsonb) END
    );
  END IF;
  IF _inv.payment_type='debt' AND NOT _full AND _new_debt<=0 THEN
    PERFORM public.release_pending_partner_profits_for_invoice(_inv.id);
  END IF;

  -- Record profit_records reversal atomically (no physical delete)
  IF _full THEN
    UPDATE public.profit_records
       SET is_reversed = true,
           reversed_at = public._operation_time()
     WHERE user_id = _owner
       AND invoice_id IN (_inv.invoice_number, _inv.id::text)
       AND is_reversed = false;
  ELSIF _profit_red <> 0 THEN
    INSERT INTO public.profit_records (
      user_id, invoice_id, gross_profit, cogs, revenue, currency, recorded_at, is_reversed
    ) VALUES (
      _owner,
      _inv.invoice_number,
      -round(_profit_red, 8),
      -round(_cogs, 8),
      -round(_refund - (COALESCE(_inv.tax_amount, 0) - _new_tax), 8),
      COALESCE(_inv.currency, 'USD'),
      public._operation_time(),
      false
    );
  END IF;

  IF _inv.payment_type='debt' THEN
    IF _full THEN
      UPDATE public.debts SET status='cancelled', remaining_debt=0, notes=concat_ws(E'\n',NULLIF(notes,''),'ملغى بسبب مرتجع كامل '||public._operation_time()::text), updated_at=now() WHERE user_id=_owner AND (invoice_id=_inv.invoice_number OR invoice_id=_inv.id::text);
    ELSIF _debt_red > 0 OR _paid_red > 0 THEN
      UPDATE public.debts SET total_debt=GREATEST(round(COALESCE(total_debt,0)-_refund,8),0), total_paid=GREATEST(round(COALESCE(total_paid,0)-_paid_red,8),0),
        remaining_debt=GREATEST(round(COALESCE(remaining_debt,0)-_debt_red,8),0),
        status=CASE WHEN GREATEST(round(COALESCE(remaining_debt,0)-_debt_red,8),0)<=0 THEN 'fully_paid' ELSE status END,
        updated_at=now()
      WHERE user_id=_owner AND (invoice_id=_inv.invoice_number OR invoice_id=_inv.id::text);
    END IF;
  END IF;

  IF _inv.customer_id IS NOT NULL THEN
    UPDATE public.customers c SET total_purchases=s.tp,total_debt=s.td,invoice_count=s.ic,updated_at=now()
    FROM (SELECT COALESCE(SUM(i.total) FILTER (WHERE i.status NOT IN ('refunded','cancelled')),0)::numeric tp,
      COALESCE(SUM(i.debt_remaining) FILTER (WHERE i.status NOT IN ('refunded','cancelled','paid') AND i.payment_type='debt'),0)::numeric td,
      COUNT(*) FILTER (WHERE i.status NOT IN ('refunded','cancelled'))::int ic
      FROM public.invoices i WHERE i.user_id=_owner AND i.customer_id=_inv.customer_id) s
    WHERE c.id=_inv.customer_id AND c.user_id=_owner;
    PERFORM public.recalc_customer_open_debt(_owner, _inv.customer_id);
  END IF;

  INSERT INTO public.activity_log(user_id, actor_id, actor_name, actor_role, action_type, entity_type, entity_id, entity_name, description, metadata)
  SELECT _owner, auth.uid(), COALESCE(p.full_name, 'مستخدم'), ur.role::text,
    'partial_refund', 'invoice', _inv.id::text, _inv.invoice_number,
    'استرداد جزئي للفاتورة ' || _inv.invoice_number,
    jsonb_build_object(
      'operation_id', _operation_id,
      'invoice_number', _inv.invoice_number,
      'refund_amount', _refund,
      'profit_reduction', _profit_red,
      'cash_to_refund', _cash,
      'drawer_tx_recorded', _drawer_tx_recorded,
      'drawer_refund_usd', _drawer_refund_usd,
      'digital_to_refund', _digital_to_refund,
      'settlement_mode', _norm_settlement_mode,
      'debt_reduced', _debt_red,
      'restored_units', _restored,
      'returned_lines', _returned_lines
    )
  FROM (SELECT 1) seed
  LEFT JOIN public.profiles p ON p.user_id = auth.uid()
  LEFT JOIN public.user_roles ur ON ur.user_id = auth.uid()
  LIMIT 1;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_id', _inv.id,
    'invoice_number', _inv.invoice_number,
    'refund_amount', _refund,
    'restored_units', _restored,
    'new_total', _new_total,
    'new_profit', _new_profit,
    'new_debt_remaining', _new_debt,
    'cash_to_refund', _cash,
    'debt_reduced', _debt_red,
    'is_fully_refunded', _full,
    'drawer_tx_recorded', _drawer_tx_recorded,
    'drawer_refund_usd', _drawer_refund_usd,
    'digital_to_refund', _digital_to_refund
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.refund_invoice_partial_atomic(_invoice_number text, _items jsonb, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refund_invoice_partial_atomic(_invoice_number text, _items jsonb, _operation_id text, _shift_id uuid, _currency text, _currency_amount numeric, _exchange_rate numeric, _settlement_mode text, timestamp with time zone) TO authenticated, service_role;

-- settle_invoice_debts_atomic
DROP FUNCTION IF EXISTS public.settle_invoice_debts_atomic(_invoice_number text, _shift_id uuid, _operation_id uuid);
CREATE FUNCTION public.settle_invoice_debts_atomic(_invoice_number text, _shift_id uuid, _operation_id uuid, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _owner uuid := public.get_owner_id(auth.uid());
  _invoice public.invoices%ROWTYPE;
  _debt public.debts%ROWTYPE;
  _request jsonb := jsonb_build_object('invoice', _invoice_number, 'shift', _shift_id);
  _received numeric := 0;
  _paid_balance numeric := 0;
  _count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR _owner IS NULL OR _operation_id IS NULL THEN
    RAISE EXCEPTION 'تعذّر تحديد المستخدم أو عملية السداد';
  END IF;
  IF public._read_sales_settlement_replay(_owner, 'invoice_cash_settlement', _operation_id::text, _request) IS NOT NULL THEN
    RETURN 0; -- No new receipt to add to the local drawer.
  END IF;
  SELECT * INTO _invoice FROM public.invoices
    WHERE user_id = _owner AND invoice_number = _invoice_number FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;
  PERFORM public._begin_operation_time(_owner, _occurred_at, _shift_id);
  IF _invoice.payment_type IS DISTINCT FROM 'debt' OR _invoice.status IN ('cancelled','refunded','written_off') THEN
    RAISE EXCEPTION 'حالة الفاتورة لا تسمح بسداد الدين';
  END IF;
  FOR _debt IN SELECT * FROM public.debts
    WHERE user_id = _owner AND invoice_id IN (_invoice.invoice_number, _invoice.id::text)
      AND NOT coalesce(is_cash_debt, false) AND status IN ('due','overdue','partially_paid','fully_paid')
    ORDER BY id FOR UPDATE
  LOOP
    _count := _count + 1;
    _paid_balance := _paid_balance + coalesce(_debt.total_paid, 0);
    IF _debt.remaining_debt > 0 THEN
      PERFORM public.record_debt_payment_atomic(_debt.id, _debt.remaining_debt,
        _operation_id::text || ':' || _debt.id::text, _shift_id, 'USD', _debt.remaining_debt, 1, 'cash');
      _received := _received + _debt.remaining_debt;
    END IF;
  END LOOP;
  IF _count = 0 OR (_received = 0 AND _invoice.status IS DISTINCT FROM 'paid') THEN
    RAISE EXCEPTION 'لم يتم العثور على دين مفتوح لتسديد هذه الفاتورة';
  END IF;
  -- Each nested payment updates the invoice from one debt. Preserve the combined
  -- paid balance when historical data contains multiple linked debt rows.
  IF _count > 1 AND _received > 0 THEN
    IF _received IS DISTINCT FROM _invoice.debt_remaining THEN
      RAISE EXCEPTION 'مجموع الديون المرتبطة لا يطابق رصيد الفاتورة. راجع الديون قبل السداد';
    END IF;
    UPDATE public.invoices SET debt_paid = _paid_balance + _received, debt_remaining = 0,
      status = 'paid', updated_at = now() WHERE id = _invoice.id;
  END IF;
  INSERT INTO public.sales_settlement_replays(user_id, kind, operation_id, request, response)
    VALUES (_owner, 'invoice_cash_settlement', _operation_id::text, _request, jsonb_build_object('received', _received));
  RETURN _received;
END;
$function$
;

REVOKE ALL ON FUNCTION public.settle_invoice_debts_atomic(_invoice_number text, _shift_id uuid, _operation_id uuid, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_invoice_debts_atomic(_invoice_number text, _shift_id uuid, _operation_id uuid, timestamp with time zone) TO authenticated, service_role;

-- writeoff_debt_atomic
DROP FUNCTION IF EXISTS public.writeoff_debt_atomic(_debt_id uuid, _reason text, _operation_id text);
CREATE FUNCTION public.writeoff_debt_atomic(_debt_id uuid, _reason text, _operation_id text, _occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid := public.get_owner_id(_caller);
  _debt public.debts%ROWTYPE;
  _partner record;
  _clean_details jsonb;
  _item jsonb;
  _inv_id uuid;
  _inv_total numeric := 0;
  _inv_profit numeric := 0;
  _inv_tax numeric := 0;
  _has_inv boolean := false;
  _amount numeric := 0;
  _pending_cancelled numeric := 0;
  _tax_cancelled numeric := 0;
  _loss numeric := 0;
  _total_cost numeric := 0;
  _cat record;
  _cat_loss numeric;
  _remaining_loss numeric;
  _cat_share jsonb;
  _part numeric;
  _impact jsonb := '[]'::jsonb;
  _partners_total numeric := 0;
  _wo_key text;
  _resolved_customer_id uuid;
BEGIN
  PERFORM set_config('app.partner_source', 'writeoff_debt_atomic', true);
  IF _caller IS NULL OR _owner IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  IF NOT public.is_store_owner(_caller) THEN
    RAISE EXCEPTION 'شطب الدين مخصص لمالك المتجر فقط' USING ERRCODE = '42501';
  END IF;

  IF _operation_id IS NULL OR length(_operation_id) < 8 THEN
    RAISE EXCEPTION 'معرف العملية غير صالح';
  END IF;

  SELECT * INTO _debt
    FROM public.debts
   WHERE id = _debt_id AND user_id = _owner
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الدين غير موجود أو لا يتبع لهذا المتجر';
  END IF;

  IF _debt.status = 'written_off' THEN
    RETURN jsonb_build_object('success', true, 'already_written_off', true, 'debt_id', _debt_id);
  END IF;

  IF COALESCE(_debt.status, '') IN ('cancelled', 'fully_paid') THEN
    RAISE EXCEPTION 'لا يمكن شطب دين ملغى أو مسدد بالكامل';
  END IF;

  PERFORM public._begin_operation_time(_owner, _occurred_at, NULL);
  PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'شطب دين');

  _amount := round(GREATEST(COALESCE(_debt.remaining_debt, 0), 0), 8);
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'لا يوجد مبلغ متبقٍ لشطبه';
  END IF;
  _wo_key := 'WO-' || COALESCE(_debt.invoice_id, _debt_id::text);

  IF _debt.invoice_id IS NOT NULL AND NOT COALESCE(_debt.is_cash_debt, false) THEN
    SELECT i.id, COALESCE(i.total, 0), COALESCE(i.profit, 0), COALESCE(i.tax_amount, 0)
      INTO _inv_id, _inv_total, _inv_profit, _inv_tax
      FROM public.invoices i
     WHERE i.user_id = _owner
       AND (i.invoice_number = _debt.invoice_id OR i.id::text = _debt.invoice_id)
     ORDER BY i.created_at
     LIMIT 1;
    _has_inv := FOUND;
  END IF;

  IF _has_inv AND _inv_total > 0 THEN
    _pending_cancelled := round(_inv_profit * LEAST(_amount, _inv_total) / _inv_total, 8);
    _tax_cancelled := round(_inv_tax * LEAST(_amount, _inv_total) / _inv_total, 8);
  END IF;
  _loss := GREATEST(round(_amount - _pending_cancelled - _tax_cancelled, 8), 0);

  PERFORM set_config('app.debt_writeoff_internal', '1', true);

  UPDATE public.debts
     SET status = 'written_off',
         notes = concat_ws(E'\n', notes, '[شطب دين]: ' || COALESCE(_reason, 'شطب إداري')),
         updated_at = now()
   WHERE id = _debt_id;

  IF _debt.invoice_id IS NOT NULL AND NOT COALESCE(_debt.is_cash_debt, false) THEN
    UPDATE public.invoices
       SET status = 'written_off',
           debt_remaining = 0,
           notes = concat_ws(E'\n', notes, '[دين مشطوب]: ' || COALESCE(_reason, '')),
           updated_at = now()
     WHERE user_id = _owner
       AND (invoice_number = _debt.invoice_id OR id::text = _debt.invoice_id);
  END IF;

  _resolved_customer_id := _debt.customer_id;
  IF _resolved_customer_id IS NULL THEN
    IF NULLIF(trim(COALESCE(_debt.customer_phone, '')), '') IS NOT NULL THEN
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] ELSE NULL END
        INTO _resolved_customer_id
        FROM public.customers
       WHERE user_id = _owner
         AND trim(COALESCE(phone, '')) = trim(_debt.customer_phone);
    END IF;
    IF _resolved_customer_id IS NULL AND NULLIF(trim(COALESCE(_debt.customer_name, '')), '') IS NOT NULL THEN
      SELECT id INTO _resolved_customer_id
        FROM public.customers
       WHERE user_id = _owner
         AND name = _debt.customer_name
       ORDER BY created_at ASC
       LIMIT 1;
    END IF;
  END IF;

  IF _resolved_customer_id IS NOT NULL THEN
    PERFORM public.recalc_customer_open_debt(_owner, _resolved_customer_id);
  END IF;

  IF _debt.invoice_id IS NOT NULL THEN
    FOR _partner IN
      SELECT * FROM public.partners
       WHERE user_id = _owner
         AND pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _debt.invoice_id))
       FOR UPDATE
    LOOP
      _clean_details := '[]'::jsonb;
      FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb))
      LOOP
        IF (_item->>'invoiceId') <> _debt.invoice_id THEN
          _clean_details := _clean_details || _item;
        END IF;
      END LOOP;

      UPDATE public.partners
         SET pending_profit_details = _clean_details,
             pending_profit = (
               SELECT COALESCE(SUM((x->>'amount')::numeric), 0)
                 FROM jsonb_array_elements(_clean_details) AS x
             ),
             updated_at = now()
       WHERE id = _partner.id;
    END LOOP;
  END IF;

  IF _loss > 0 AND _has_inv THEN
    SELECT COALESCE(SUM(COALESCE(ii.cost_price, 0) * COALESCE(ii.quantity, 0)), 0)
      INTO _total_cost
      FROM public.invoice_items ii
     WHERE ii.invoice_id = _inv_id;

    FOR _cat IN
      SELECT c.category_name, c.cat_cost
        FROM (
          SELECT COALESCE(NULLIF(trim(p.category), ''), 'عام') AS category_name,
                 SUM(COALESCE(ii.cost_price, 0) * COALESCE(ii.quantity, 0)) AS cat_cost
            FROM public.invoice_items ii
            LEFT JOIN public.products p ON p.id = ii.product_id AND p.user_id = _owner
           WHERE _total_cost > 0 AND ii.invoice_id = _inv_id
           GROUP BY COALESCE(NULLIF(trim(p.category), ''), 'عام')
          HAVING SUM(COALESCE(ii.cost_price, 0) * COALESCE(ii.quantity, 0)) > 0
          UNION ALL
          SELECT 'عام'::text, 1::numeric WHERE NOT (_total_cost > 0)
        ) c
    LOOP
      _cat_loss := CASE WHEN _total_cost > 0
                        THEN round(_loss * _cat.cat_cost / _total_cost, 8)
                        ELSE _loss END;
      _remaining_loss := _cat_loss;

      BEGIN
        FOR _partner IN
          SELECT * FROM public.partners
           WHERE user_id = _owner
             AND COALESCE(access_all, false) = false
             AND category_shares IS NOT NULL
           FOR UPDATE
        LOOP
          SELECT cs INTO _cat_share
            FROM jsonb_array_elements(_partner.category_shares) cs
           WHERE (cs->>'enabled')::boolean = true
             AND cs->>'categoryName' = _cat.category_name
           LIMIT 1;

          IF _cat_share IS NOT NULL AND COALESCE((_cat_share->>'percentage')::numeric, 0) > 0 THEN
            _part := round(_cat_loss * (_cat_share->>'percentage')::numeric / 100.0, 8);
            IF _part > 0 THEN
              _remaining_loss := _remaining_loss - _part;
              _partners_total := _partners_total + _part;

              UPDATE public.partners SET
                confirmed_profit = round(COALESCE(confirmed_profit, 0) - _part, 8),
                current_balance = round(COALESCE(current_balance, 0) - _part, 8),
                total_profit_earned = round(COALESCE(total_profit_earned, 0) - _part, 8),
                profit_history = COALESCE(profit_history, '[]'::jsonb) || jsonb_build_object(
                  'id', 'wo-' || _debt_id::text || '-' || _partner.id::text || '-' || _cat.category_name,
                  'invoiceId', _wo_key,
                  'amount', -_part,
                  'category', 'خسارة دين معدوم',
                  'isDebt', false,
                  'isWriteoff', true,
                  'createdAt', public._operation_time()
                ),
                updated_at = now()
              WHERE id = _partner.id;

              _impact := _impact || jsonb_build_object(
                'partnerId', _partner.id,
                'partnerName', _partner.name,
                'amount', _part,
                'category', _cat.category_name
              );
            END IF;
          END IF;
        END LOOP;
      END;

      IF _remaining_loss > 0 THEN
        FOR _partner IN
          SELECT * FROM public.partners
           WHERE user_id = _owner
             AND COALESCE(access_all, false) = true
             AND COALESCE(share_percentage, 0) > 0
           FOR UPDATE
        LOOP
          _part := round(_remaining_loss * _partner.share_percentage / 100.0, 8);
          IF _part > 0 THEN
            _partners_total := _partners_total + _part;

            UPDATE public.partners SET
              confirmed_profit = round(COALESCE(confirmed_profit, 0) - _part, 8),
              current_balance = round(COALESCE(current_balance, 0) - _part, 8),
              total_profit_earned = round(COALESCE(total_profit_earned, 0) - _part, 8),
              profit_history = COALESCE(profit_history, '[]'::jsonb) || jsonb_build_object(
                'id', 'wo-' || _debt_id::text || '-' || _partner.id::text || '-' || _cat.category_name,
                'invoiceId', _wo_key,
                'amount', -_part,
                'category', 'خسارة دين معدوم',
                'isDebt', false,
                'isWriteoff', true,
                'createdAt', public._operation_time()
              ),
              updated_at = now()
            WHERE id = _partner.id;

            _impact := _impact || jsonb_build_object(
              'partnerId', _partner.id,
              'partnerName', _partner.name,
              'amount', _part,
              'category', _cat.category_name
            );
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.debt_writeoffs(
    user_id, debt_id, customer_name, amount, reason, written_off_at, written_off_by, notes,
    loss_amount, pending_profit_cancelled, partner_impact, capital_impact
  ) VALUES (
    _owner, _debt_id, _debt.customer_name, _amount, COALESCE(_reason, 'شطب إداري'), public._operation_time(), _caller, _debt.invoice_id,
    _loss, _pending_cancelled, _impact, round(_loss - _partners_total, 8)
  );

  RETURN jsonb_build_object(
    'success', true,
    'debt_id', _debt_id,
    'written_off_amount', _amount,
    'pending_profit_cancelled', _pending_cancelled,
    'loss_amount', _loss,
    'partners_loss', _partners_total,
    'owner_loss', round(_loss - _partners_total, 8),
    'partner_impact', _impact,
    'status', 'written_off'
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.writeoff_debt_atomic(_debt_id uuid, _reason text, _operation_id text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.writeoff_debt_atomic(_debt_id uuid, _reason text, _operation_id text, timestamp with time zone) TO authenticated, service_role;

-- revert_invoice_partner_profits_atomic (same signature; partner history dated with the operation time)
CREATE OR REPLACE FUNCTION public.revert_invoice_partner_profits_atomic(_invoice_id uuid, _revert_ratio numeric DEFAULT 1.0, _category_profits jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.invoices%ROWTYPE;
  _owner uuid;
  _partner record;
  _ratio numeric := LEAST(GREATEST(COALESCE(_revert_ratio, 1.0), 0.0), 1.0);
  _full boolean;
  _use_cat_map boolean;
  _updated_details jsonb;
  _revert_record jsonb;
  _rev_entries jsonb;
  _pending_reverted numeric;
  _confirmed_reverted numeric;
  _orig_share numeric;
  _pending_now numeric;
  _already_reverted numeric;
  _confirmed_net numeric;
  _target_rev numeric;
  _pending_scale numeric;
  _item jsonb;
  _amt numeric;
  _total_reverted numeric := 0;
  _cat_entry record;
  _cat_amt numeric;
  _cat_rev_list jsonb;
  _rev_item jsonb;
  _idx int;
  _cat_net numeric;
  _cat_after numeric;
  _cat_before numeric;
  _share_ratio numeric;
BEGIN
  PERFORM set_config('app.partner_source', 'revert_invoice_partner_profits_atomic', true);
  PERFORM pg_advisory_xact_lock(hashtext('partner_dist:' || _invoice_id::text));

  SELECT * INTO _inv FROM public.invoices WHERE id = _invoice_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invoice not found');
  END IF;

  _owner := _inv.user_id;
  _full := _ratio >= 0.9999;
  _use_cat_map := (_category_profits IS NOT NULL AND jsonb_typeof(_category_profits) = 'object' AND _category_profits <> '{}'::jsonb);

  IF _use_cat_map THEN
    -- Q-10: every partner who holds a share of this invoice gives back the SAME ratio of the refunded category profit as
    -- the ratio of the category profit he holds now (= his sale-time ratio), so he ends at ratio x the remaining profit.
    FOR _partner IN
      SELECT * FROM public.partners
      WHERE user_id = _owner
        AND (
          profit_history @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
          OR pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
        )
      ORDER BY id
      FOR UPDATE
    LOOP
      _target_rev := 0;
      _cat_rev_list := '[]'::jsonb;

      FOR _cat_entry IN
        SELECT key AS cat_name, COALESCE(NULLIF(value, '')::numeric, 0) AS cat_profit
        FROM jsonb_each_text(_category_profits)
      LOOP
        IF _cat_entry.cat_profit = 0 THEN
          CONTINUE;
        END IF;

        -- the partner's net share of this category on this invoice: sale entries plus earlier reversals (releases excluded)
        SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _cat_net
          FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
         WHERE x->>'invoiceId' = _inv.invoice_number
           AND trim(COALESCE(x->>'category', '')) = trim(_cat_entry.cat_name)
           AND COALESCE((x->>'isRelease')::boolean, false) = false
           AND COALESCE(x->>'id', '') NOT LIKE '%-rel';

        -- the category's profit left on the invoice (the caller already reduced the lines), same grouping as the sale
        SELECT round(COALESCE(SUM(COALESCE(ii.profit, 0)), 0), 8) INTO _cat_after
          FROM public.invoice_items ii
          LEFT JOIN public.products p ON p.id = ii.product_id AND p.user_id = _owner
         WHERE ii.invoice_id = _inv.id
           AND COALESCE(NULLIF(trim(ii.category_snapshot), ''), NULLIF(trim(p.category), ''), 'عام') = trim(_cat_entry.cat_name);
        _cat_before := round(_cat_after + _cat_entry.cat_profit, 8);

        _share_ratio := NULL;
        IF _cat_before <> 0 THEN
          IF _cat_net <> 0 THEN
            _share_ratio := _cat_net / _cat_before;
          END IF;
        ELSE
          -- the category profit passed exactly through 0: reuse the ratio stored by this partner's last reversal of it
          SELECT (h.x->>'shareRatio')::numeric INTO _share_ratio
            FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) WITH ORDINALITY AS h(x, n)
           WHERE h.x->>'invoiceId' = _inv.invoice_number
             AND trim(COALESCE(h.x->>'category', '')) = trim(_cat_entry.cat_name)
             AND h.x ? 'shareRatio'
           ORDER BY h.n DESC
           LIMIT 1;
        END IF;

        IF _share_ratio IS NULL OR _share_ratio <= 0 THEN
          CONTINUE;
        END IF;
        _share_ratio := LEAST(_share_ratio, 1.0);
        _cat_amt := round(_share_ratio * _cat_entry.cat_profit, 8);
        IF _cat_amt <> 0 THEN
          _target_rev := _target_rev + _cat_amt;
          _cat_rev_list := _cat_rev_list || jsonb_build_object('category', _cat_entry.cat_name, 'amount', _cat_amt,
                                                               'shareRatio', round(_share_ratio, 12));
        END IF;
      END LOOP;

      _target_rev := round(_target_rev, 8);
      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

      SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _pending_now
        FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) x
       WHERE x->>'invoiceId' = _inv.invoice_number;

      -- pending first (matches the debt reduction of the refund), the rest from the confirmed balance, no cap (Q-10)
      _pending_reverted := 0;
      IF _pending_now <> 0 AND ((_target_rev > 0 AND _pending_now > 0) OR (_target_rev < 0 AND _pending_now < 0)) THEN
        IF abs(_target_rev) >= abs(_pending_now) THEN
          _pending_reverted := _pending_now;
        ELSE
          _pending_reverted := _target_rev;
        END IF;
      END IF;
      _confirmed_reverted := round(_target_rev - _pending_reverted, 8);

      _updated_details := '[]'::jsonb;
      _pending_scale := CASE WHEN _pending_now <> 0 THEN 1.0 - (_pending_reverted / _pending_now) ELSE 1.0 END;
      FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) LOOP
        IF _item->>'invoiceId' = _inv.invoice_number THEN
          _amt := COALESCE((_item->>'amount')::numeric, 0);
          IF abs(round(_amt * _pending_scale, 8)) > 0.00005 THEN
            _updated_details := _updated_details || jsonb_set(_item, '{amount}', to_jsonb(round(_amt * _pending_scale, 8)));
          END IF;
        ELSE
          _updated_details := _updated_details || _item;
        END IF;
      END LOOP;

      _rev_entries := '[]'::jsonb;
      _idx := 0;
      FOR _rev_item IN SELECT * FROM jsonb_array_elements(_cat_rev_list) LOOP
        _idx := _idx + 1;
        _cat_amt := (_rev_item->>'amount')::numeric;
        _rev_entries := _rev_entries || jsonb_build_array(jsonb_build_object(
          'id', extract(epoch from now())::text || _partner.id::text || '-rev-' || _idx::text,
          'invoiceId', _inv.invoice_number,
          'amount', -_cat_amt,
          'pendingReverted', round(_pending_reverted * (_cat_amt / _target_rev), 8),
          'confirmedReverted', round(_confirmed_reverted * (_cat_amt / _target_rev), 8),
          'category', _rev_item->>'category',
          'shareRatio', (_rev_item->>'shareRatio')::numeric,
          'isReversal', true,
          'createdAt', public._operation_time()
        ));
      END LOOP;

      UPDATE public.partners SET
        pending_profit = round((SELECT COALESCE(SUM((x->>'amount')::numeric), 0) FROM jsonb_array_elements(_updated_details) x), 8),
        confirmed_profit = round(COALESCE(confirmed_profit, 0) - _confirmed_reverted, 8),
        current_balance = round(COALESCE(current_balance, 0) - _confirmed_reverted, 8),
        total_profit_earned = round(COALESCE(total_profit_earned, 0) - _confirmed_reverted, 8),
        pending_profit_details = _updated_details,
        profit_history = COALESCE(profit_history, '[]'::jsonb) || _rev_entries,
        updated_at = now()
      WHERE id = _partner.id;

      _total_reverted := _total_reverted + _pending_reverted + _confirmed_reverted;
    END LOOP;

    RETURN jsonb_build_object(
      'success', true,
      'invoice_number', _inv.invoice_number,
      'total_reverted', round(_total_reverted, 8)
    );
  END IF;

  -- Full refund (ratio 1) or the ratio path: revert the partner's whole remaining share of the invoice (or the ratio of it)
  FOR _partner IN
    SELECT * FROM public.partners
    WHERE user_id = _owner
      AND (
        profit_history @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
        OR pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
      )
    ORDER BY id
    FOR UPDATE
  LOOP
    _pending_reverted := 0;
    _updated_details := '[]'::jsonb;

    FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) LOOP
      IF _item->>'invoiceId' = _inv.invoice_number THEN
        _amt := COALESCE((_item->>'amount')::numeric, 0);
        IF _full THEN
          _pending_reverted := _pending_reverted + _amt;
        ELSE
          _pending_reverted := _pending_reverted + round(_amt * _ratio, 8);
          IF abs(round(_amt * (1.0 - _ratio), 8)) > 0.00005 THEN
            _updated_details := _updated_details || jsonb_set(_item, '{amount}', to_jsonb(round(_amt * (1.0 - _ratio), 8)));
          END IF;
        END IF;
      ELSE
        _updated_details := _updated_details || _item;
      END IF;
    END LOOP;

    SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _pending_now
      FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number;

    SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _orig_share
      FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number
       AND COALESCE((x->>'isReversal')::boolean, false) = false
       AND COALESCE((x->>'isRelease')::boolean, false) = false
       AND COALESCE(x->>'id', '') NOT LIKE '%-rel'
       AND COALESCE(x->>'category', '') <> 'تحرير دفعة دين';

    SELECT COALESCE(SUM(-COALESCE((x->>'amount')::numeric, 0)), 0) INTO _already_reverted
      FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number
       AND COALESCE((x->>'isReversal')::boolean, false) = true;

    -- Q-10: no clamp at 0 — a partner who went below zero on this invoice is brought back to exactly 0
    _confirmed_net := round(_orig_share - _pending_now - _already_reverted, 8);
    _confirmed_reverted := CASE WHEN _full THEN _confirmed_net ELSE round(_confirmed_net * _ratio, 8) END;

    IF _pending_reverted <> 0 OR _confirmed_reverted <> 0 THEN
      _revert_record := jsonb_build_object(
        'id', extract(epoch from now())::text || _partner.id::text || '-rev',
        'invoiceId', _inv.invoice_number,
        'amount', -round(_pending_reverted + _confirmed_reverted, 8),
        'pendingReverted', round(_pending_reverted, 8),
        'confirmedReverted', round(_confirmed_reverted, 8),
        'category', 'مرتجع فاتورة',
        'isReversal', true,
        'createdAt', public._operation_time()
      );

      UPDATE public.partners SET
        pending_profit = round((SELECT COALESCE(SUM((x->>'amount')::numeric), 0) FROM jsonb_array_elements(_updated_details) x), 8),
        confirmed_profit = round(COALESCE(confirmed_profit, 0) - _confirmed_reverted, 8),
        current_balance = round(COALESCE(current_balance, 0) - _confirmed_reverted, 8),
        total_profit_earned = round(COALESCE(total_profit_earned, 0) - _confirmed_reverted, 8),
        pending_profit_details = _updated_details,
        profit_history = COALESCE(profit_history, '[]'::jsonb) || public._split_reversal_by_category(_revert_record, profit_history, _inv.invoice_number),
        updated_at = now()
      WHERE id = _partner.id;

      _total_reverted := _total_reverted + _pending_reverted + _confirmed_reverted;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_number', _inv.invoice_number,
    'total_reverted', round(_total_reverted, 8)
  );
END;
$function$
;


-- process_pos_sale_atomic (same signature; W-19 operation time)
CREATE OR REPLACE FUNCTION public.process_pos_sale_atomic(_operation_id text, _payment_type text, _customer_name text, _customer_phone text, _subtotal numeric, _discount numeric, _discount_percentage numeric, _tax_rate numeric, _tax_amount numeric, _total numeric, _profit numeric, _currency text, _warehouse_id uuid, _items jsonb, _down_payment numeric DEFAULT 0, _exchange_rate numeric DEFAULT NULL::numeric, _tax_mode text DEFAULT NULL::text, _sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(success boolean, already_processed boolean, invoice_id uuid, invoice_number text, subtotal numeric, discount numeric, tax_amount numeric, total numeric, cogs numeric, profit numeric, debt_paid numeric, debt_remaining numeric, stock_shortage boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _sale_ts timestamptz;
  _inv_date date;
  _inv_time time;
  _owner uuid;
  _existing public.invoices%ROWTYPE;
  _new_invoice public.invoices%ROWTYPE;
  _new_debt_id uuid;
  _next bigint;
  _number text;
  _item jsonb;
  _product_id uuid;
  _quantity numeric;
  _available numeric;
  _product_name text;
  _warehouse_name text;
  _track_inventory boolean := true;
  _src uuid;
  _dp numeric := 0;
  _sub numeric;
  _disc numeric;
  _applied_tax_rate numeric := 0;
  _tax numeric;
  _tot numeric;
  _tax_enabled boolean;
  _store_tax_rate numeric;
  _shortage boolean := false;
  _cust uuid;
  _cname text;
  _remaining numeric;
  _cogs numeric;
  _clean_exchange_rate numeric;
  _clean_currency text;
  _inclusive boolean := false;
  _kind text := 'exact';
  _diff numeric := 0;
  _unit text;
  _conv numeric;
  _need numeric;
BEGIN
  IF _caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Owner context is required';
  END IF;

  IF _operation_id IS NULL OR length(trim(_operation_id)) < 8 OR length(_operation_id) > 128 THEN
    RAISE EXCEPTION 'Invalid operation id';
  END IF;

  IF _payment_type NOT IN ('cash', 'debt') THEN
    RAISE EXCEPTION 'Invalid payment type';
  END IF;

  IF COALESCE(_discount, 0) < 0 OR COALESCE(_down_payment, 0) < 0 THEN
    RAISE EXCEPTION 'Invalid financial values';
  END IF;

  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Sale items are required';
  END IF;

  _clean_currency := COALESCE(NULLIF(trim(_currency), ''), 'USD');

  IF _clean_currency = 'USD' THEN
    _clean_exchange_rate := COALESCE(_exchange_rate, 1.0);
  ELSE
    IF _exchange_rate IS NOT NULL AND _exchange_rate > 0 THEN
      _clean_exchange_rate := _exchange_rate;
    ELSE
      RAISE EXCEPTION 'Valid exchange rate is required for non-USD currency (%)', _clean_currency;
    END IF;
  END IF;

  -- فحص التكرار (Idempotency)
  SELECT i.* INTO _existing
  FROM public.invoices i
  WHERE i.user_id = _owner AND i.operation_id = trim(_operation_id)
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      true, true, _existing.id, _existing.invoice_number, _existing.subtotal,
      _existing.discount, _existing.tax_amount, _existing.total,
      (SELECT COALESCE(SUM(ii.cost_price * ii.quantity), 0) FROM public.invoice_items ii WHERE ii.invoice_id = _existing.id),
      _existing.profit, _existing.debt_paid, _existing.debt_remaining, false;
    RETURN;
  END IF;

  SELECT
    NOT (COALESCE(s.store_type, 'general') IN ('bakery', 'repair', 'restaurant')),
    COALESCE(s.tax_enabled, false),
    COALESCE(s.tax_rate, 0)
  INTO _track_inventory, _tax_enabled, _store_tax_rate
  FROM public.stores s WHERE s.user_id = _owner LIMIT 1;

  _track_inventory := COALESCE(_track_inventory, true);

  IF _warehouse_id IS NOT NULL THEN
    SELECT w.name INTO _warehouse_name
    FROM public.warehouses w
    WHERE w.id = _warehouse_id AND w.user_id = _owner AND COALESCE(w.is_active, true);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Warehouse not found or inactive';
    END IF;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS pg_temp.pos_sale_items(
    product_id uuid PRIMARY KEY,
    product_name text NOT NULL,
    quantity numeric(14,3) NOT NULL,
    unit_price numeric,
    cost_price numeric,
    amount_original numeric,
    amount_usd numeric,
    profit numeric,
    unit text,
    conversion_factor numeric,
    source_warehouse_id uuid
  ) ON COMMIT DROP;
  TRUNCATE pg_temp.pos_sale_items;

  FOR _item IN SELECT value FROM jsonb_array_elements(_items) LOOP
    BEGIN
      _product_id := (_item->>'product_id')::uuid;
      IF (_item->>'quantity') IS NULL OR (_item->>'quantity') !~ '^[0-9]+([.][0-9]+)?$' THEN
        RAISE EXCEPTION 'Invalid item quantity format';
      END IF;
      _quantity := round((_item->>'quantity')::numeric, 3);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Invalid sale item structure';
    END;

    IF _product_id IS NULL OR _quantity <= 0 THEN
      RAISE EXCEPTION 'Invalid item quantity';
    END IF;

    IF COALESCE(NULLIF(_item->>'unit_price','')::numeric, 0) < 0 OR COALESCE(NULLIF(_item->>'amount_usd','')::numeric, 0) < 0 THEN
      RAISE EXCEPTION 'Invalid item price';
    END IF;

    INSERT INTO pg_temp.pos_sale_items(product_id, product_name, quantity, unit_price, cost_price, amount_original, amount_usd, profit, unit, conversion_factor, source_warehouse_id)
    VALUES (
      _product_id,
      COALESCE(NULLIF(_item->>'product_name', ''), 'Product'),
      _quantity,
      round(COALESCE(NULLIF(_item->>'unit_price', '')::numeric, 0), 8),
      0,
      round(COALESCE(NULLIF(_item->>'amount_original', '')::numeric, 0), 8),
      round(COALESCE(NULLIF(_item->>'amount_usd', '')::numeric, 0), 8),
      0,
      COALESCE(NULLIF(_item->>'unit', ''), 'piece'),
      GREATEST(COALESCE(NULLIF(_item->>'conversion_factor', '')::numeric, 1), 1),
      NULL
    )
    ON CONFLICT(product_id) DO UPDATE SET
      quantity = CASE WHEN pg_temp.pos_sale_items.unit = EXCLUDED.unit AND pg_temp.pos_sale_items.conversion_factor = EXCLUDED.conversion_factor THEN pg_temp.pos_sale_items.quantity + EXCLUDED.quantity ELSE (CASE WHEN pg_temp.pos_sale_items.unit = 'bulk' THEN pg_temp.pos_sale_items.quantity * pg_temp.pos_sale_items.conversion_factor ELSE pg_temp.pos_sale_items.quantity END) + (CASE WHEN EXCLUDED.unit = 'bulk' THEN EXCLUDED.quantity * EXCLUDED.conversion_factor ELSE EXCLUDED.quantity END) END, /* mixed_unit_merge */
      unit_price = CASE WHEN pg_temp.pos_sale_items.unit = EXCLUDED.unit AND pg_temp.pos_sale_items.conversion_factor = EXCLUDED.conversion_factor THEN round((pg_temp.pos_sale_items.amount_usd + EXCLUDED.amount_usd) / NULLIF(pg_temp.pos_sale_items.quantity + EXCLUDED.quantity, 0), 8) /* same_unit_weighted_price */ ELSE round((pg_temp.pos_sale_items.amount_usd + EXCLUDED.amount_usd) / NULLIF((CASE WHEN pg_temp.pos_sale_items.unit = 'bulk' THEN pg_temp.pos_sale_items.quantity * pg_temp.pos_sale_items.conversion_factor ELSE pg_temp.pos_sale_items.quantity END) + (CASE WHEN EXCLUDED.unit = 'bulk' THEN EXCLUDED.quantity * EXCLUDED.conversion_factor ELSE EXCLUDED.quantity END), 0), 8) END,
      unit = CASE WHEN pg_temp.pos_sale_items.unit = EXCLUDED.unit AND pg_temp.pos_sale_items.conversion_factor = EXCLUDED.conversion_factor THEN pg_temp.pos_sale_items.unit ELSE 'piece' END,
      conversion_factor = CASE WHEN pg_temp.pos_sale_items.unit = EXCLUDED.unit AND pg_temp.pos_sale_items.conversion_factor = EXCLUDED.conversion_factor THEN pg_temp.pos_sale_items.conversion_factor ELSE 1 END,
      amount_original = pg_temp.pos_sale_items.amount_original + EXCLUDED.amount_original,
      amount_usd = pg_temp.pos_sale_items.amount_usd + EXCLUDED.amount_usd;
  END LOOP;

  -- فحص المخزون والكرتونة
  FOR _product_id, _product_name, _quantity, _unit, _conv IN SELECT psi.product_id, psi.product_name, psi.quantity, psi.unit, psi.conversion_factor FROM pg_temp.pos_sale_items psi LOOP
    PERFORM 1 FROM public.products p
    WHERE p.id = _product_id AND p.user_id = _owner AND COALESCE(p.archived, false) = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found or archived (%)', _product_id;
    END IF;

    IF NOT _track_inventory THEN CONTINUE; END IF;

    _src := NULL;
    _available := NULL;

    IF _warehouse_id IS NOT NULL THEN
      SELECT ws.quantity INTO _available
      FROM public.warehouse_stock ws
      WHERE ws.warehouse_id = _warehouse_id AND ws.product_id = _product_id FOR UPDATE;
      IF FOUND THEN _src := _warehouse_id; END IF;
    END IF;

    IF _src IS NULL THEN
      SELECT p.quantity INTO _available
      FROM public.products p
      WHERE p.id = _product_id AND p.user_id = _owner FOR UPDATE;
    END IF;

    -- ضرب الكرتونة في معامل التحويل
    _need := CASE WHEN _unit = 'bulk' THEN _quantity * GREATEST(COALESCE(_conv, 1), 1) ELSE _quantity END;
    IF COALESCE(_available, 0) < _need THEN
      -- F-11: stock never goes below zero unless the owner's allow-negative setting is on
      IF NOT COALESCE((SELECT st.allow_negative_stock FROM public.stores st WHERE st.user_id = _owner ORDER BY st.created_at LIMIT 1), false) THEN
        RAISE EXCEPTION 'الكمية المطلوبة أكبر من المخزون المتاح للمنتج %', _product_name;
      END IF;
      _shortage := true;
    END IF;

    UPDATE pg_temp.pos_sale_items SET source_warehouse_id = _src WHERE product_id = _product_id;
  END LOOP;

  SELECT round(COALESCE(SUM(amount_usd), 0), 8) INTO _sub FROM pg_temp.pos_sale_items;
  _disc := round(LEAST(GREATEST(COALESCE(_discount, 0), 0), _sub), 8);

  IF _tax_enabled THEN
    _applied_tax_rate := LEAST(GREATEST(COALESCE(_store_tax_rate, 0), 0), 100);
  ELSE
    _applied_tax_rate := 0;
  END IF;

  -- معالجة الضريبة الشاملة
  _inclusive := _applied_tax_rate > 0 AND (
    lower(COALESCE(_tax_mode, '')) IN ('inclusive', 'gross')
    OR (COALESCE(_tax_mode, '') = '' AND _total IS NOT NULL
        AND abs(_total - (COALESCE(_subtotal, _sub) - COALESCE(_discount, 0))) <= 0.0001)
  );
  IF _inclusive THEN
    _tax := round((_sub - _disc) * _applied_tax_rate / (100 + _applied_tax_rate), 8);
    _tot := round(_sub - _disc, 8);
  ELSE
    _tax := round((_sub - _disc) * _applied_tax_rate / 100, 8);
    _tot := round(_sub - _disc + _tax, 8);
  END IF;

  _dp := round(COALESCE(_down_payment, 0), 8);
  IF _payment_type <> 'debt' THEN _dp := 0; END IF;
  _dp := LEAST(_dp, _tot);
  _remaining := CASE WHEN _payment_type = 'debt' THEN round(_tot - _dp, 8) ELSE 0 END;

  IF _remaining > 0 THEN _kind := 'debt'; _diff := _remaining;
  ELSIF _disc > 0 THEN _kind := 'discount'; _diff := _disc;
  END IF;

  _cname := NULLIF(trim(_customer_name), '');
  IF _cname IS NOT NULL AND _cname NOT IN ('عميل نقدي', 'عميل بيع مؤجل') THEN
    SELECT c.id INTO _cust
    FROM public.customers c
    WHERE c.user_id = _owner AND lower(trim(c.name)) = lower(_cname)
    ORDER BY c.created_at LIMIT 1 FOR UPDATE;

    IF _cust IS NULL THEN
      INSERT INTO public.customers(user_id, name, phone, cashier_id)
      VALUES(_owner, _cname, NULLIF(trim(_customer_phone), ''), _caller)
      RETURNING id INTO _cust;
    END IF;
  END IF;

  -- Sale time (2026-11-24): a queued offline sale keeps the time it was made, never later than now.
  -- If that day falls inside a closed accounting period, the sale takes its real posting time instead.
  -- W-19: the same clamp as every queued operation (never later than now; a closed period in its own timezone takes the
  -- posting time), held for the whole operation so its debt, payment, stock, serial and profit rows carry the sale time.
  _sale_ts := public._begin_operation_time(_owner, _sale_at, NULL);
  _inv_date := (_sale_ts AT TIME ZONE 'UTC')::date;
  _inv_time := (_sale_ts AT TIME ZONE 'UTC')::time;

  _next := public.get_next_invoice_number(_owner);
  PERFORM public.assert_period_open(_owner, _inv_date, 'إنشاء فاتورة بيع');
  _number := to_char(_inv_date, 'YYYYMMDD') || '-' || lpad(_next::text, 5, '0');

  INSERT INTO public.invoices(
    user_id, invoice_number, invoice_sequence, operation_id, invoice_type,
    date, time, cashier_id, cashier_name, customer_id, customer_name, customer_phone,
    subtotal, discount, discount_percentage, tax_rate, tax_amount, total, profit,
    currency, exchange_rate, payment_type, status, debt_paid, debt_remaining, warehouse_id,
    tax_inclusive, settlement_kind, settlement_diff_usd, created_at
  )
  SELECT
    _owner, _number, _next, trim(_operation_id), 'sale',
    _inv_date, _inv_time, _caller::text, p.full_name, _cust, _cname, NULLIF(trim(_customer_phone), ''),
    _sub, _disc, COALESCE(_discount_percentage, 0), _applied_tax_rate, _tax, _tot, 0,
    _clean_currency, _clean_exchange_rate, _payment_type,
    CASE WHEN _remaining > 0 THEN 'pending' ELSE 'paid' END,
    CASE WHEN _payment_type = 'debt' THEN _dp ELSE 0 END,
    _remaining, _warehouse_id,
    _inclusive, _kind, _diff, _sale_ts
  FROM (SELECT 1) seed
  LEFT JOIN public.profiles p ON p.user_id = _caller
  LIMIT 1
  RETURNING * INTO _new_invoice;

  INSERT INTO public.invoice_items(
    invoice_id, product_id, product_name, quantity, unit_price, cost_price,
    currency, amount_original, amount_usd, profit, unit, conversion_factor, stock_warehouse_id,
    category_snapshot
  )
  SELECT
    _new_invoice.id, psi.product_id, psi.product_name, psi.quantity, psi.unit_price,
    0, _clean_currency, psi.amount_original, psi.amount_usd, 0, psi.unit, psi.conversion_factor,
    CASE WHEN _track_inventory THEN psi.source_warehouse_id ELSE NULL END,
    NULLIF(trim(p.category), '')
  FROM pg_temp.pos_sale_items psi
  LEFT JOIN public.products p ON p.id = psi.product_id AND p.user_id = _owner;

  DECLARE _sv record; _ser text[]; _cnt int;
  BEGIN
    FOR _sv IN SELECT psi.product_id, (psi.quantity * CASE WHEN psi.unit = 'bulk' THEN GREATEST(COALESCE(psi.conversion_factor,1),1) ELSE 1 END) AS quantity, p.name, COALESCE(p.warranty_months,0) AS wm FROM pg_temp.pos_sale_items psi JOIN public.products p ON p.id=psi.product_id WHERE p.track_serials LOOP
      SELECT COALESCE(array_agg(x),'{}'::text[]) INTO _ser FROM jsonb_array_elements(_items) it, LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(it.value->'serials')='array' THEN it.value->'serials' ELSE '[]'::jsonb END) x WHERE (it.value->>'product_id')::uuid=_sv.product_id;
      IF cardinality(_ser) <> _sv.quantity OR cardinality(_ser) <> (SELECT count(DISTINCT lower(trim(y))) FROM unnest(_ser) y) THEN RAISE EXCEPTION 'المنتج % يتطلب اختيار % رقم تسلسلي مختلف', _sv.name, _sv.quantity; END IF;
      UPDATE public.product_serials ps SET status='sold', sold_invoice_id=_new_invoice.id, sold_invoice_number=_new_invoice.invoice_number, sold_at=now(), customer_name=_cname, warranty_until=CASE WHEN _sv.wm>0 THEN (CURRENT_DATE + (_sv.wm||' months')::interval)::date END, updated_at=now() WHERE ps.user_id=_owner AND ps.product_id=_sv.product_id AND ps.status='in_stock' AND lower(ps.serial)=ANY(SELECT lower(trim(y)) FROM unnest(_ser) y);
      GET DIAGNOSTICS _cnt = ROW_COUNT;
      IF _cnt <> cardinality(_ser) THEN RAISE EXCEPTION 'رقم تسلسلي غير متوفر في المخزون للمنتج %', _sv.name; END IF;
      INSERT INTO public.product_serial_events(user_id,serial_id,event,ref,actor) SELECT _owner, ps.id, 'sold', _new_invoice.invoice_number, _caller FROM public.product_serials ps WHERE ps.sold_invoice_id=_new_invoice.id AND ps.product_id=_sv.product_id;
    END LOOP;
  END;

  -- 1) حساب الأرباح آلياً بدقة 8 منازل واستبعاد الضريبة
  PERFORM public.recalc_pos_invoice_profit(_new_invoice.id);

  -- 2) ✅ توزيع أرباح الشركاء ذرياً في نفس المعاملة
  PERFORM set_config('app.partner_dist_new_invoice', _new_invoice.id::text, true);
  PERFORM public.distribute_invoice_partner_profits_atomic(_new_invoice.id);

  IF _track_inventory THEN
    PERFORM set_config('app.stock_movement_type', 'sale', true);
    PERFORM set_config('app.stock_invoice_id', _new_invoice.id::text, true);
    PERFORM set_config('app.stock_invoice_number', _new_invoice.invoice_number, true);
    PERFORM set_config('app.stock_actor_id', _caller::text, true);
    PERFORM set_config('app.stock_source', 'atomic_pos_sale', true);

    UPDATE public.warehouse_stock ws
    SET quantity = ws.quantity - (CASE WHEN psi.unit = 'bulk' THEN psi.quantity * GREATEST(COALESCE(psi.conversion_factor, 1), 1) ELSE psi.quantity END), last_updated = now()
    FROM pg_temp.pos_sale_items psi
    WHERE psi.source_warehouse_id IS NOT NULL
      AND ws.warehouse_id = psi.source_warehouse_id
      AND ws.product_id = psi.product_id;

    UPDATE public.products p
    SET quantity = COALESCE(p.quantity, 0) - (CASE WHEN psi.unit = 'bulk' THEN psi.quantity * GREATEST(COALESCE(psi.conversion_factor, 1), 1) ELSE psi.quantity END), updated_at = now()
    FROM pg_temp.pos_sale_items psi
    WHERE psi.source_warehouse_id IS NULL
      AND p.id = psi.product_id
      AND p.user_id = _owner;
  END IF;

  IF _remaining > 0 AND _cust IS NOT NULL THEN
    DECLARE _lim numeric; _open numeric;
    BEGIN
      SELECT c.credit_limit,
             GREATEST(COALESCE(c.total_debt,0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
               WHERE d.user_id=_owner AND d.customer_id=_cust AND d.status NOT IN ('paid','written_off','cancelled')),0))
        INTO _lim, _open FROM public.customers c WHERE c.id=_cust;
      IF _lim IS NOT NULL AND _open + _remaining > _lim + 0.0001 THEN
        RAISE EXCEPTION 'تجاوز حد الائتمان للعميل: الحد %، الدين الحالي %، المطلوب %', round(_lim,2), round(_open,2), round(_remaining,2);
      END IF;
    END;
  END IF;

  IF _remaining > 0 THEN
    INSERT INTO public.debts(
      user_id, invoice_id, customer_id, customer_name, customer_phone, total_debt,
      total_paid, remaining_debt, due_date, status, is_cash_debt, cashier_id
    )
    VALUES(
      _owner, _new_invoice.invoice_number, _cust, COALESCE(_cname, 'عميل بيع مؤجل'),
      NULLIF(trim(_customer_phone), ''), _tot, _dp, _remaining,
      _inv_date + 30, CASE WHEN _dp > 0 THEN 'partial' ELSE 'due' END, false, _caller
    )
    RETURNING id INTO _new_debt_id;

    -- M-3: الدفعة المقدمة تُسجَّل كدفعة فعلية على الدين، فيتطابق دفتر الدفعات مع total_paid
    IF _dp > 0 THEN
      INSERT INTO public.debt_payments(
        user_id, debt_id, operation_id, amount, settled_amount,
        currency, exchange_rate, payment_method, paid_by
      )
      VALUES(
        _owner, _new_debt_id, trim(_operation_id) || ':down', _dp, _dp,
        'USD', 1, 'cash', _caller
      );
    END IF;
  END IF;

  IF _cust IS NOT NULL THEN
    UPDATE public.customers c SET
      total_purchases = round(COALESCE(c.total_purchases, 0) + _tot, 8),
      total_debt = round(COALESCE(c.total_debt, 0) + _remaining, 8),
      invoice_count = COALESCE(c.invoice_count, 0) + 1,
      last_purchase = now(),
      updated_at = now()
    WHERE c.id = _cust;
  END IF;

  SELECT i.* INTO _new_invoice FROM public.invoices i WHERE i.id = _new_invoice.id;
  SELECT COALESCE(SUM(ii.cost_price * ii.quantity), 0) INTO _cogs FROM public.invoice_items ii WHERE ii.invoice_id = _new_invoice.id;

  RETURN QUERY SELECT
    true, false, _new_invoice.id, _new_invoice.invoice_number, _sub, _disc, _tax, _tot,
    round(_cogs, 8), _new_invoice.profit, _new_invoice.debt_paid, _new_invoice.debt_remaining, _shortage;

EXCEPTION WHEN unique_violation THEN
  SELECT i.* INTO _existing
  FROM public.invoices i
  WHERE i.user_id = _owner AND i.operation_id = trim(_operation_id)
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      true, true, _existing.id, _existing.invoice_number, _existing.subtotal,
      _existing.discount, _existing.tax_amount, _existing.total, 0::numeric,
      _existing.profit, _existing.debt_paid, _existing.debt_remaining, false;
    RETURN;
  END IF;

  RAISE;
END;
$function$
;


-- process_maintenance_invoice_atomic (same signature; W-19 operation time)
CREATE OR REPLACE FUNCTION public.process_maintenance_invoice_atomic(_operation_id text, _payment_type text, _customer_name text, _customer_phone text, _service_price numeric, _parts_cost numeric, _description text, _currency text DEFAULT 'USD'::text, _exchange_rate numeric DEFAULT NULL::numeric, _shift_id uuid DEFAULT NULL::uuid, _currency_amount numeric DEFAULT NULL::numeric, _sale_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _op text := trim(COALESCE(_operation_id, ''));
  _existing public.invoices%ROWTYPE;
  _inv public.invoices%ROWTYPE;
  _ccy text := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  _rate numeric;
  _price numeric;
  _parts numeric;
  _cname text;
  _cust uuid;
  _remaining numeric;
  _sale_ts timestamptz;
  _inv_date date;
  _inv_time time;
  _next bigint;
  _number text;
  _lim numeric;
  _open numeric;
  _expected numeric;
  _tol numeric;
  _orig numeric;
  _ins int := 0;
  _drawer boolean := false;
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN RAISE EXCEPTION 'Owner context is required'; END IF;
  IF length(_op) < 8 OR length(_op) > 128 THEN RAISE EXCEPTION 'Invalid operation id'; END IF;
  IF _payment_type NOT IN ('cash', 'debt') THEN RAISE EXCEPTION 'Invalid payment type'; END IF;

  -- Idempotency first: a replay of a posted invoice returns it even if its shift has closed since.
  SELECT i.* INTO _existing FROM public.invoices i WHERE i.user_id = _owner AND i.operation_id = _op LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'already_processed', true, 'invoice_id', _existing.id,
      'invoice_number', _existing.invoice_number, 'total', _existing.total, 'profit', _existing.profit,
      'debt_remaining', _existing.debt_remaining, 'created_at', _existing.created_at);
  END IF;

  IF _service_price IS NULL OR _service_price::text IN ('NaN', 'Infinity', '-Infinity') OR _service_price <= 0 THEN
    RAISE EXCEPTION 'أدخل مبلغ الخدمة';
  END IF;
  IF _parts_cost IS NOT NULL AND (_parts_cost::text IN ('NaN', 'Infinity', '-Infinity') OR _parts_cost < 0) THEN
    RAISE EXCEPTION 'تكلفة القطع غير صالحة';
  END IF;
  _price := round(_service_price, 8);
  _parts := round(COALESCE(_parts_cost, 0), 8);

  -- F-05: a foreign currency needs its rate; never converted at 1
  IF _ccy = 'USD' THEN
    _rate := 1;
  ELSIF _exchange_rate IS NOT NULL AND _exchange_rate::text NOT IN ('NaN', 'Infinity', '-Infinity') AND _exchange_rate > 0 THEN
    _rate := _exchange_rate;
  ELSE
    RAISE EXCEPTION 'Valid exchange rate is required for non-USD currency (%)', _ccy;
  END IF;

  -- D-38 (owner 2026-12-07): a cash invoice needs a drawer (replays returned above are not refused)
  IF _payment_type = 'cash' AND _shift_id IS NULL AND COALESCE(_service_price, 0) > 0 THEN
    RAISE EXCEPTION 'لا يوجد صندوق يستلم هذا المبلغ النقدي: افتح وردية أولاً — العملية تنتظر المطابقة اليدوية (F-20)' USING ERRCODE = 'P0001';
  END IF;
  -- F-20: the drawer shift is checked BEFORE anything is written
  IF _payment_type = 'cash' AND _shift_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.cash_shifts cs WHERE cs.id = _shift_id AND cs.user_id = _owner AND cs.closed_at IS NULL) THEN
    RAISE EXCEPTION 'الوردية مغلقة أو غير موجودة: فاتورة الصيانة تنتظر المطابقة اليدوية من المالك (F-20)';
  END IF;

  -- Customer: an exact (case-insensitive) match of a registered customer; a credit invoice needs one (as before).
  _cname := NULLIF(trim(COALESCE(_customer_name, '')), '');
  IF _cname IS NOT NULL THEN
    SELECT c.id INTO _cust FROM public.customers c
     WHERE c.user_id = _owner AND lower(trim(c.name)) = lower(_cname)
     ORDER BY c.created_at LIMIT 1 FOR UPDATE;
  END IF;
  IF _payment_type = 'debt' AND _cust IS NULL THEN
    RAISE EXCEPTION 'العميل المحدد غير مسجل في النظام. لا يمكن تسجيل صيانة بالدين بدون عميل مسجل.';
  END IF;
  _cname := COALESCE(_cname, 'فاتورة صيانة نقدي');
  _remaining := CASE WHEN _payment_type = 'debt' THEN _price ELSE 0 END;

  IF _remaining > 0 THEN
    SELECT c.credit_limit,
           GREATEST(COALESCE(c.total_debt, 0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
             WHERE d.user_id = _owner AND d.customer_id = _cust AND d.status NOT IN ('paid', 'written_off', 'cancelled')), 0))
      INTO _lim, _open FROM public.customers c WHERE c.id = _cust;
    IF _lim IS NOT NULL AND _open + _remaining > _lim + 0.0001 THEN
      RAISE EXCEPTION 'تجاوز حد الائتمان للعميل: الحد %، الدين الحالي %، المطلوب %', round(_lim, 2), round(_open, 2), round(_remaining, 2);
    END IF;
  END IF;

  -- Time: a queued offline invoice keeps the time it was made (never later than now); inside a closed period it takes
  -- its posting time, as a POS sale does.
  -- W-19: the same clamp as every queued operation (never later than now; a closed period in its own timezone takes the
  -- posting time), held for the whole operation so its debt, payment, stock, serial and profit rows carry the sale time.
  _sale_ts := public._begin_operation_time(_owner, _sale_at, NULL);
  _inv_date := (_sale_ts AT TIME ZONE 'UTC')::date;
  _inv_time := (_sale_ts AT TIME ZONE 'UTC')::time;

  _next := public.get_next_invoice_number(_owner);
  PERFORM public.assert_period_open(_owner, _inv_date, 'إنشاء فاتورة صيانة');
  _number := to_char(_inv_date, 'YYYYMMDD') || '-' || lpad(_next::text, 5, '0');

  INSERT INTO public.invoices(
    user_id, invoice_number, invoice_sequence, operation_id, invoice_type,
    date, time, cashier_id, cashier_name, customer_id, customer_name, customer_phone,
    subtotal, discount, discount_percentage, tax_rate, tax_amount, total, profit,
    currency, exchange_rate, payment_type, payment_method, status, debt_paid, debt_remaining, notes,
    tax_inclusive, settlement_kind, settlement_diff_usd, created_at
  )
  SELECT
    _owner, _number, _next, _op, 'maintenance',
    _inv_date, _inv_time, _caller::text, p.full_name, _cust, _cname, NULLIF(trim(COALESCE(_customer_phone, '')), ''),
    _price, 0, 0, 0, 0, _price, 0,
    _ccy, _rate, _payment_type, 'cash',
    CASE WHEN _remaining > 0 THEN 'pending' ELSE 'paid' END, 0, _remaining,
    NULLIF(trim(COALESCE(_description, '')), ''),
    false, CASE WHEN _remaining > 0 THEN 'debt' ELSE 'exact' END, _remaining, _sale_ts
  FROM (SELECT 1) seed
  LEFT JOIN public.profiles p ON p.user_id = _caller
  LIMIT 1
  RETURNING * INTO _inv;

  -- One service line without a product: the parts cost is its cost, so the invoice profit = price - parts cost.
  INSERT INTO public.invoice_items(
    invoice_id, product_id, product_name, quantity, unit_price, cost_price, currency, exchange_rate,
    amount_original, amount_usd, profit, unit, conversion_factor, category_snapshot
  ) VALUES (
    _inv.id, NULL, COALESCE(NULLIF(trim(COALESCE(_description, '')), ''), 'خدمة صيانة'), 1, _price, _parts, _ccy, _rate,
    round(_price * _rate, 8), _price, round(_price - _parts, 8), 'piece', 1, 'صيانة'
  );

  PERFORM public.recalc_pos_invoice_profit(_inv.id);
  -- the invoice was written in this transaction: distribute even when an offline invoice keeps an earlier time (20261207040000)
  PERFORM set_config('app.partner_dist_new_invoice', _inv.id::text, true);
  PERFORM public.distribute_invoice_partner_profits_atomic(_inv.id);

  IF _remaining > 0 THEN
    INSERT INTO public.debts(
      user_id, invoice_id, customer_id, customer_name, customer_phone, total_debt,
      total_paid, remaining_debt, due_date, status, is_cash_debt, cashier_id
    ) VALUES (
      _owner, _inv.invoice_number, _cust, _cname, NULLIF(trim(COALESCE(_customer_phone, '')), ''), _price,
      0, _remaining, _inv_date + 30, 'due', false, _caller
    );
  END IF;

  IF _cust IS NOT NULL THEN
    UPDATE public.customers c SET
      total_purchases = round(COALESCE(c.total_purchases, 0) + _price, 8),
      total_debt = round(COALESCE(c.total_debt, 0) + _remaining, 8),
      invoice_count = COALESCE(c.invoice_count, 0) + 1,
      last_purchase = now(),
      updated_at = now()
    WHERE c.id = _cust;
  END IF;

  -- Cash: the drawer movement of the open shift, in the same transaction (the row a POS cash sale writes).
  IF _payment_type = 'cash' AND _shift_id IS NOT NULL THEN
    _expected := round(_price * _rate, 8);
    _tol := CASE WHEN _ccy = 'USD' THEN 0.01 ELSE GREATEST(1, abs(_expected) * 0.001) END;
    IF _currency_amount IS NOT NULL AND abs(_currency_amount - _expected) > _tol THEN
      RAISE EXCEPTION 'مبلغ العملة المستلمة لا يطابق قيمة الخدمة بسعر الصرف المحدد';
    END IF;
    _orig := COALESCE(_currency_amount, _expected);
    INSERT INTO public.shift_transactions (
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, notes, reference_id, created_at
    ) VALUES (
      _shift_id, _owner, 'sale', _price, _ccy, _orig, _rate,
      'خدمة صيانة - ' || _cname || ' - ' || _inv.invoice_number, _op, _inv.created_at
    )
    ON CONFLICT (shift_id, type, reference_id) DO NOTHING;
    GET DIAGNOSTICS _ins = ROW_COUNT;
    IF _ins = 1 THEN
      UPDATE public.cash_shifts SET expected_balance = round(COALESCE(expected_balance, 0) + _price, 8), updated_at = now()
       WHERE id = _shift_id AND user_id = _owner AND closed_at IS NULL;
      _drawer := true;
    END IF;
  END IF;

  SELECT i.* INTO _inv FROM public.invoices i WHERE i.id = _inv.id;
  RETURN jsonb_build_object('success', true, 'already_processed', false, 'invoice_id', _inv.id,
    'invoice_number', _inv.invoice_number, 'total', _inv.total, 'profit', _inv.profit,
    'debt_remaining', _inv.debt_remaining, 'created_at', _inv.created_at, 'drawer_posted', _drawer);

EXCEPTION WHEN unique_violation THEN
  SELECT i.* INTO _existing FROM public.invoices i WHERE i.user_id = _owner AND i.operation_id = _op LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'already_processed', true, 'invoice_id', _existing.id,
      'invoice_number', _existing.invoice_number, 'total', _existing.total, 'profit', _existing.profit,
      'debt_remaining', _existing.debt_remaining, 'created_at', _existing.created_at);
  END IF;
  RAISE;
END;
$function$
;


-- _capture_invoice_accounting_state (same signature; W-19 operation time)
CREATE OR REPLACE FUNCTION public._capture_invoice_accounting_state(_invoice_id uuid, _owner_hint uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _previous public.invoice_accounting_events%ROWTYPE;
  _state record;
  _owner uuid;
  _txid bigint := txid_current();
  _revenue numeric;
  _cogs numeric;
  _realized numeric;
  _pending numeric;
BEGIN
  SELECT * INTO _state FROM public._invoice_accounting_state WHERE invoice_id = _invoice_id;
  IF FOUND THEN
    _owner := _state.user_id;
    _revenue := _state.net_revenue;
    _cogs := _state.cogs;
    _realized := _state.realized_profit;
    _pending := _state.pending_profit;
  ELSE
    _owner := _owner_hint;
    _revenue := 0;
    _cogs := 0;
    _realized := 0;
    _pending := 0;
  END IF;

  SELECT * INTO _previous
    FROM public.invoice_accounting_events
   WHERE invoice_id = _invoice_id AND txid <> _txid
   ORDER BY id DESC
   LIMIT 1;

  _owner := COALESCE(_owner, _previous.user_id);
  IF _owner IS NULL THEN RETURN; END IF;
  IF _previous.user_id IS NOT NULL AND _previous.user_id <> _owner THEN
    RAISE EXCEPTION 'لا يمكن نقل فاتورة مرحّلة بين حسابات المتاجر';
  END IF;

  IF ROW(_revenue, _cogs, _realized, _pending) IS NOT DISTINCT FROM
     ROW(COALESCE(_previous.net_revenue, 0), COALESCE(_previous.cogs, 0),
         COALESCE(_previous.realized_profit, 0), COALESCE(_previous.pending_profit, 0)) THEN
    DELETE FROM public.invoice_accounting_events WHERE invoice_id = _invoice_id AND txid = _txid;
    RETURN;
  END IF;

  INSERT INTO public.invoice_accounting_events(
    user_id, invoice_id, txid, posted_at, net_revenue, cogs, realized_profit, pending_profit,
    revenue_delta, cogs_delta, realized_delta
  ) VALUES (
    _owner, _invoice_id, _txid, COALESCE(NULLIF(current_setting('app.occurred_at', true), '')::timestamptz, clock_timestamp()), _revenue, _cogs, _realized, _pending,
    _revenue - COALESCE(_previous.net_revenue, 0), _cogs - COALESCE(_previous.cogs, 0),
    _realized - COALESCE(_previous.realized_profit, 0)
  )
  ON CONFLICT (invoice_id, txid) DO UPDATE SET
    net_revenue = EXCLUDED.net_revenue,
    cogs = EXCLUDED.cogs,
    realized_profit = EXCLUDED.realized_profit,
    pending_profit = EXCLUDED.pending_profit,
    revenue_delta = EXCLUDED.revenue_delta,
    cogs_delta = EXCLUDED.cogs_delta,
    realized_delta = EXCLUDED.realized_delta;
END;
$function$
;


NOTIFY pgrst, 'reload schema';
