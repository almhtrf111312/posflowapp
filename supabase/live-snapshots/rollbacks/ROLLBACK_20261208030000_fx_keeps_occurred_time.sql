-- ROLLBACK of 20261208030000_fx_keeps_occurred_time.sql (run only to undo that migration).
-- Drops the 9-argument record_shift_fx_atomic and restores the 8-argument one of 20261208020000 (cache update kept).
-- Exchanges already written keep the created_at they were given.

DROP FUNCTION IF EXISTS public.record_shift_fx_atomic(uuid, text, numeric, numeric, text, numeric, numeric, text, timestamptz);

CREATE OR REPLACE FUNCTION public.record_shift_fx_atomic(_shift_id uuid, _from_ccy text, _from_amount numeric, _from_usd numeric, _to_ccy text, _to_amount numeric, _to_usd numeric, _operation_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _c uuid := auth.uid(); _o uuid; _delta numeric := 0;
BEGIN
  IF _c IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  _o := public.get_owner_id(_c);
  IF _o IS NULL THEN RAISE EXCEPTION 'Owner context is required'; END IF;
  IF COALESCE(length(_operation_id),0) < 8 THEN RAISE EXCEPTION 'معرّف العملية غير صالح'; END IF;
  IF COALESCE(_from_ccy,'') = '' OR COALESCE(_to_ccy,'') = '' OR upper(_from_ccy) = upper(_to_ccy) THEN RAISE EXCEPTION 'اختر عملتين مختلفتين'; END IF;
  IF COALESCE(_from_amount,0) <= 0 OR COALESCE(_to_amount,0) <= 0 OR COALESCE(_from_usd,0) <= 0 OR COALESCE(_to_usd,0) <= 0 THEN RAISE EXCEPTION 'المبالغ يجب أن تكون أكبر من الصفر'; END IF;
  PERFORM 1 FROM public.cash_shifts WHERE id=_shift_id AND user_id=_o AND closed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد وردية مفتوحة'; END IF;
  PERFORM public.assert_period_open(_o, CURRENT_DATE, 'تحويل عملة في الوردية');
  INSERT INTO public.shift_transactions(shift_id,user_id,type,amount,reference_id,notes,currency,currency_amount,exchange_rate)
  VALUES (_shift_id,_o,'fx_out',round(_from_usd, 8),_operation_id,'تحويل عملة (خارج)',upper(_from_ccy),round(_from_amount,4),round(_from_amount/_from_usd,8))
  ON CONFLICT (shift_id,type,reference_id) DO NOTHING;
  IF FOUND THEN _delta := _delta - round(_from_usd, 8); END IF;
  INSERT INTO public.shift_transactions(shift_id,user_id,type,amount,reference_id,notes,currency,currency_amount,exchange_rate)
  VALUES (_shift_id,_o,'fx_in',round(_to_usd, 8),_operation_id,'تحويل عملة (داخل)',upper(_to_ccy),round(_to_amount,4),round(_to_amount/_to_usd,8))
  ON CONFLICT (shift_id,type,reference_id) DO NOTHING;
  IF FOUND THEN _delta := _delta + round(_to_usd, 8); END IF;
  -- Audit 2026-12-08 item 4: the cache follows the rows just written (R-07 signs: fx_in +, fx_out −).
  IF _delta <> 0 THEN
    UPDATE public.cash_shifts SET expected_balance = round(COALESCE(expected_balance, 0) + _delta, 8), updated_at = now()
     WHERE id = _shift_id;
  END IF;
END $function$;
REVOKE EXECUTE ON FUNCTION public.record_shift_fx_atomic(uuid, text, numeric, numeric, text, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_shift_fx_atomic(uuid, text, numeric, numeric, text, numeric, numeric, text) TO authenticated, service_role;
