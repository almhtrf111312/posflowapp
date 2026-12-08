-- Q-11 (owner-approved 2026-12-08: «نعم، أوافق على التعديل الخادم الذي يصلح رصيد الدرج»).
-- record_shift_movement_atomic now keeps the shift's cached expected_balance in step with the movement it writes, like the
-- other RPCs that post drawer movements (F-18: «a cache updated by the RPCs that post movements»).
-- Live evidence (R-07, 2026-12-08): the open general drawer 75a07600… cached 290 while its movements give 390; the −100 is
-- exactly one general-drawer capital deposit written through this RPC, which left the cache untouched (D-33).
-- Sign table = close_cash_shift_atomic's: sale / deposit_capital / deposit_revenue / deposit_purchase_cover add, refund
-- subtracts, digital_sale never touches the drawer. USD amount, 8 decimals (F-02). Only an INSERTED row moves the cache
-- (a replay or a duplicate reference returns before it). The shift row is now locked FOR UPDATE (was FOR SHARE: two
-- concurrent movements holding share locks and both updating the row would deadlock).
-- Nothing else changes: same checks, same messages, same results. The close still recomputes from movements.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261208010000_shift_movement_updates_expected_balance.sql

CREATE OR REPLACE FUNCTION public.record_shift_movement_atomic(
  _id uuid, _shift_id uuid, _type text, _amount numeric, _reference_id text DEFAULT NULL, _notes text DEFAULT NULL,
  _currency text DEFAULT NULL, _currency_amount numeric DEFAULT NULL, _exchange_rate numeric DEFAULT NULL)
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
END $function$;
REVOKE EXECUTE ON FUNCTION public.record_shift_movement_atomic(uuid, uuid, text, numeric, text, text, text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_shift_movement_atomic(uuid, uuid, text, numeric, text, text, text, numeric, numeric) TO authenticated, service_role;

-- One-time correction of the cache of OPEN shifts (closed shifts were recomputed by their close and are not touched):
-- expected_balance := opening_balance + signed movements (the R-07 formula). On 2026-12-08 this changes exactly one row
-- (75a07600…: 290 → 390); every other open shift already has drift 0 and is left as is.
WITH tx AS (
  SELECT shift_id,
         SUM(CASE
               WHEN type IN ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover',
                             'debt_payment','surplus','expense_refund','supplier_refund','fx_in','transfer_in') THEN amount
               WHEN type IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund',
                             'shortage','fx_out','transfer_out') THEN -amount
               ELSE 0 END) AS net
  FROM public.shift_transactions
  GROUP BY shift_id
)
UPDATE public.cash_shifts s
   SET expected_balance = round(COALESCE(s.opening_balance, 0) + COALESCE(tx.net, 0), 8), updated_at = now()
  FROM tx
 WHERE tx.shift_id = s.id
   AND s.closed_at IS NULL
   AND round(COALESCE(s.expected_balance, 0) - (COALESCE(s.opening_balance, 0) + COALESCE(tx.net, 0)), 8) <> 0;
