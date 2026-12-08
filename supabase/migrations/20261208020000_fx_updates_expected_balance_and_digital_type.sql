-- Audit 2026-12-08 items 4 and 5 (owner request: «صلح هدول كل المشاكل ... شوف شو بده تعديلات SQL»).
--
-- Item 4: record_shift_fx_atomic now keeps the shift's cached expected_balance in step with the exchange it writes
-- (F-18: «a cache updated by the RPCs that post movements»). Was: two rows (fx_out, fx_in) inserted, cache untouched, so an
-- exchange whose USD values differ (out 10 USD / in 11 USD) left a drift of +1 until the close recomputed it.
-- Body = the LIVE definition read on 2026-12-08 (md5 3940995ab05716a361554dc9b41e59c9; USD amounts round 8, not the
-- round 4 of the repo snapshot 20261120180000), plus: each inserted row moves the cache (fx_out −, fx_in +, 8 decimals,
-- F-02). A replay of the same operation inserts nothing and moves nothing. Same checks, messages and result (void).
--
-- Item 5: the repo migration 20261120130000 that added 'digital_sale' to shift_transactions_type_check is a stub (its body
-- was applied live only). A database rebuilt from the migrations alone refused digital_sale movements. This rebuilds the
-- check with the live list, only where 'digital_sale' is missing (live already has it: no change there).
--
-- One-time correction: open shifts whose cache differs from opening + signed movements (R-07). On 2026-12-08 every open
-- shift has drift 0, so this changes no live row; it is here for databases where an exchange already drifted the cache.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261208020000_fx_updates_expected_balance_and_digital_type.sql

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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'shift_transactions_type_check'
                    AND conrelid = 'public.shift_transactions'::regclass
                    AND pg_get_constraintdef(oid) LIKE '%digital_sale%') THEN
    ALTER TABLE public.shift_transactions DROP CONSTRAINT IF EXISTS shift_transactions_type_check;
    ALTER TABLE public.shift_transactions ADD CONSTRAINT shift_transactions_type_check CHECK (type = ANY (ARRAY[
      'sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','expense','expense_refund',
      'refund','writeoff','withdrawal','surplus','shortage','transfer_in','transfer_out','fx_in','fx_out','supplier_payment',
      'supplier_refund','store_credit_refund','digital_sale']));
  END IF;
END $$;

-- One-time correction of OPEN shifts only (closed shifts were recomputed by their close). LEFT JOIN: a shift with no
-- movements is checked against its opening balance too.
UPDATE public.cash_shifts s
   SET expected_balance = round(COALESCE(s.opening_balance, 0) + COALESCE(tx.net, 0), 8), updated_at = now()
  FROM public.cash_shifts s2
  LEFT JOIN (
    SELECT shift_id,
           SUM(CASE
                 WHEN type IN ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover',
                               'debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in') THEN amount
                 WHEN type IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund',
                               'shortage','fx_out','transfer_out') THEN -amount
                 ELSE 0 END) AS net
      FROM public.shift_transactions
     GROUP BY shift_id) tx ON tx.shift_id = s2.id
 WHERE s2.id = s.id
   AND s.closed_at IS NULL
   AND round(COALESCE(s.expected_balance, 0) - (COALESCE(s.opening_balance, 0) + COALESCE(tx.net, 0)), 8) <> 0;
