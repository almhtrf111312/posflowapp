-- ACC-03 (external audit 2026-12-06; owner: «فواتير الصيانة كمان صلحها ... نفذها»): a maintenance (repair) invoice is
-- posted in ONE server transaction. Before, the app made 4 separate requests (direct insert of the invoice rounded to
-- 2 decimals, partner profit, debt, drawer movement); a broken connection in the middle could leave an invoice without
-- its debt or drawer movement, or partner profit without an invoice.
--
-- process_maintenance_invoice_atomic writes, all or nothing:
--   invoice (type 'maintenance', 8 decimals) + one service line without a product (category «صيانة», cost = parts cost,
--   so profit = price - parts cost through recalc_pos_invoice_profit, F-07) + partner profit (distribute_invoice_partner_
--   profits_atomic, pending while a debt remains, D-08) + debt (credit sale, registered customer only, credit limit) +
--   cash drawer movement of the open shift (cash only, same row as a POS cash sale, F-18) + customer stats.
-- Idempotent by _operation_id (a replay returns the first result). A closed shift refuses with (F-20) so the offline
-- queue parks it for manual reconciliation (D-29). A refused call leaves nothing behind.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207030000_maintenance_invoice_atomic.sql

CREATE OR REPLACE FUNCTION public.process_maintenance_invoice_atomic(
  _operation_id text,
  _payment_type text,
  _customer_name text,
  _customer_phone text,
  _service_price numeric,
  _parts_cost numeric,
  _description text,
  _currency text DEFAULT 'USD',
  _exchange_rate numeric DEFAULT NULL,
  _shift_id uuid DEFAULT NULL,
  _currency_amount numeric DEFAULT NULL,
  _sale_at timestamptz DEFAULT NULL
) RETURNS jsonb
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
    SELECT c.credit_limit, COALESCE(c.total_debt, 0) INTO _lim, _open FROM public.customers c WHERE c.id = _cust;
    IF _lim IS NOT NULL AND _open + _remaining > _lim + 0.0001 THEN
      RAISE EXCEPTION 'تجاوز حد الائتمان للعميل: الحد %، الدين الحالي %، المطلوب %', round(_lim, 2), round(_open, 2), round(_remaining, 2);
    END IF;
  END IF;

  -- Time: a queued offline invoice keeps the time it was made (never later than now); inside a closed period it takes
  -- its posting time, as a POS sale does.
  _sale_ts := LEAST(COALESCE(_sale_at, now()), now());
  IF EXISTS (SELECT 1 FROM public.accounting_period_closures c WHERE c.user_id = _owner
             AND (_sale_ts AT TIME ZONE 'UTC')::date BETWEEN c.period_start AND c.period_end) THEN
    _sale_ts := now();
  END IF;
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
      0, _remaining, CURRENT_DATE + 30, 'due', false, _caller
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
$function$;

REVOKE ALL ON FUNCTION public.process_maintenance_invoice_atomic(text, text, text, text, numeric, numeric, text, text, numeric, uuid, numeric, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_maintenance_invoice_atomic(text, text, text, text, numeric, numeric, text, text, numeric, uuid, numeric, timestamptz) TO authenticated;
