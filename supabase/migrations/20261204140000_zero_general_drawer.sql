-- Zero the general drawer (owner decision 2026-12-04): empty the store's permanent drawer to zero WITHOUT
-- deleting history. The current balance of each currency is pushed out as a normal movement (a withdrawal when
-- positive, a deposit when the currency was negative) tagged 'zero:<op>:<ccy>', so:
--   * every past movement stays in place and is still viewable as the "previous drawer" report, and
--   * the balance becomes exactly zero and a fresh period can start on top of it.
-- Money law: owner-only, row lock, idempotent via operation_id, 8-dp, period-open guard, no hard delete (F-25, inv #3).
CREATE OR REPLACE FUNCTION public.zero_general_drawer_atomic(_note text DEFAULT NULL, _operation_id text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _owner uuid := public.get_owner_id(auth.uid());
  _gen record;
  _op text := COALESCE(NULLIF(_operation_id, ''), gen_random_uuid()::text);
  _c text; _bal numeric; _rate numeric;
  _details jsonb := '[]'::jsonb;
  _inflow  text[] := ARRAY['sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in'];
  _outflow text[] := ARRAY['expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out','transfer_out'];
BEGIN
  IF _uid IS NULL OR _owner IS NULL OR _uid <> _owner THEN RAISE EXCEPTION 'تصفير الصندوق العام للمالك فقط'; END IF;
  SELECT * INTO _gen FROM public.cash_shifts WHERE user_id = _owner AND is_general FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا يوجد صندوق عام لهذا المتجر'; END IF;
  -- Idempotency: a replayed zero with the same operation_id does nothing twice.
  IF EXISTS (SELECT 1 FROM public.shift_transactions WHERE shift_id = _gen.id AND reference_id LIKE 'zero:' || _op || ':%') THEN
    RETURN jsonb_build_object('success', true, 'replayed', true);
  END IF;
  PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'تصفير الصندوق العام');

  FOR _c, _bal IN
    SELECT upper(COALESCE(currency, 'USD')) AS code,
      round(CASE WHEN upper(COALESCE(currency, 'USD')) = 'USD' THEN COALESCE(_gen.opening_balance, 0) ELSE 0 END
        + SUM(CASE WHEN type = ANY(_inflow) THEN COALESCE(currency_amount, amount)
                   WHEN type = ANY(_outflow) THEN -COALESCE(currency_amount, amount)
                   ELSE 0 END), 8) AS bal
    FROM public.shift_transactions
    WHERE shift_id = _gen.id
    GROUP BY 1
  LOOP
    CONTINUE WHEN _bal = 0;
    IF _c = 'USD' THEN
      _rate := 1;
    ELSE
      SELECT exchange_rate INTO _rate FROM public.shift_transactions
       WHERE shift_id = _gen.id AND upper(COALESCE(currency, 'USD')) = _c AND exchange_rate > 0
       ORDER BY created_at DESC LIMIT 1;
      IF _rate IS NULL OR _rate <= 0 THEN RAISE EXCEPTION 'لا يوجد سعر صرف للعملة % لتصفيرها', _c; END IF;
    END IF;
    -- Positive balance leaves as a withdrawal; a negative balance is topped up with a deposit. Either way → 0.
    INSERT INTO public.shift_transactions(shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, reference_id, notes, created_at)
    VALUES (_gen.id, _owner, CASE WHEN _bal > 0 THEN 'withdrawal' ELSE 'deposit' END,
            round(abs(_bal) / _rate, 8), _c, abs(_bal), _rate,
            'zero:' || _op || ':' || _c,
            'تصفير الصندوق العام' || COALESCE(': ' || NULLIF(_note, ''), ''), now());
    _details := _details || jsonb_build_object('code', _c, 'cleared', _bal, 'rate', _rate);
  END LOOP;

  UPDATE public.cash_shifts SET expected_balance = 0, updated_at = now() WHERE id = _gen.id;
  RETURN jsonb_build_object('success', true, 'zeroed', _details);
END $function$;
REVOKE EXECUTE ON FUNCTION public.zero_general_drawer_atomic(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.zero_general_drawer_atomic(text, text) TO authenticated, service_role;
