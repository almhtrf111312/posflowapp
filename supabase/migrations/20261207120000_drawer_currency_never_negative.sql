-- Accounting audit 2026-12-07, Q-8 (owner decision the same day: «رفض + صرف عملة»), law D-44: a cash-out can never take a
-- currency below zero in an open drawer (a cashier shift or the general drawer). Paying in a currency the drawer does not
-- hold needs a currency exchange first (record_shift_fx_atomic: fx_out in one currency, fx_in in the other, same operation).
-- Before: expenses, partner withdrawals, supplier payments, cash refunds and store-credit payouts checked the shift and the
-- currency but not the drawer's balance in that currency. Live (shift de42f083): 500 TRY paid to a supplier from a drawer
-- holding 120 TRY; the close showed a fake TRY surplus of 31.67 USD and a USD shortage of 30 USD (the net was right, the
-- split by currency hid that dollars were paid out without an exchange).
-- Fix: one BEFORE INSERT trigger on shift_transactions (it covers every writer: the atomic RPCs, their queue replays and
-- the exchange itself), with the same balance formula as close_cash_shift_atomic:
--   balance(currency) = opening_by_currency (or the USD opening) + inflows - outflows, in currency units
--   (COALESCE(currency_amount, amount)), for rows of that currency.
-- Guarded types: expense, refund, withdrawal, supplier_payment, store_credit_refund, fx_out.
-- Not guarded (corrections that follow existing cash, never a new cash-out): shortage (count/close), transfer_out
-- (reclassifying a sale as digital, general-drawer transfers), and the zeroing of the general drawer (reference 'zero:%',
-- it withdraws exactly the balance). A closed shift is left to the existing (F-20) refusals. A replay of a movement already
-- posted (same shift, type and reference) passes: its insert is a no-op (ON CONFLICT DO NOTHING).
-- Concurrency: an advisory lock per drawer serialises the check and the insert.
-- The message carries (D-44); the app parks a queued operation refused this way for manual reconciliation (like F-20),
-- so a valid offline operation is never lost: after an exchange the owner retries it.
-- Live check 2026-12-07: no open drawer has a negative balance in any currency (2 general drawers open, 0 cashier shifts).
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207120000_drawer_currency_never_negative.sql

CREATE OR REPLACE FUNCTION public._drawer_currency_balance(_shift_id uuid, _currency text)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT round(
      COALESCE((SELECT (COALESCE(s.opening_by_currency, jsonb_build_object('USD', COALESCE(s.opening_balance, 0)))
                        ->> upper(COALESCE(_currency, 'USD')))::numeric
                  FROM public.cash_shifts s WHERE s.id = _shift_id), 0)
    + COALESCE((SELECT SUM(CASE
              WHEN t.type IN ('sale','deposit','deposit_capital','deposit_revenue','deposit_purchase_cover','debt_payment','surplus',
                              'expense_refund','supplier_refund','fx_in','transfer_in') THEN COALESCE(t.currency_amount, t.amount)
              WHEN t.type IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund','shortage','fx_out',
                              'transfer_out') THEN -COALESCE(t.currency_amount, t.amount)
              ELSE 0 END)
          FROM public.shift_transactions t
         WHERE t.shift_id = _shift_id AND upper(COALESCE(t.currency, 'USD')) = upper(COALESCE(_currency, 'USD'))), 0), 8)
$function$;

REVOKE ALL ON FUNCTION public._drawer_currency_balance(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_drawer_currency_not_negative()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ccy text;
  _amt numeric;
  _bal numeric;
  _open boolean;
BEGIN
  IF NEW.type NOT IN ('expense','refund','withdrawal','supplier_payment','store_credit_refund','fx_out') THEN
    RETURN NEW;
  END IF;
  IF NEW.type = 'withdrawal' AND COALESCE(NEW.reference_id, '') LIKE 'zero:%' THEN
    RETURN NEW;  -- zeroing the general drawer withdraws exactly its balance
  END IF;
  IF NEW.reference_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.shift_transactions t
        WHERE t.shift_id = NEW.shift_id AND t.type = NEW.type AND t.reference_id = NEW.reference_id) THEN
    RETURN NEW;  -- replay of a posted movement: the insert does nothing (ON CONFLICT)
  END IF;
  SELECT s.closed_at IS NULL INTO _open FROM public.cash_shifts s WHERE s.id = NEW.shift_id;
  IF NOT COALESCE(_open, false) THEN
    RETURN NEW;  -- a closed or unknown drawer is refused by the existing checks (F-20)
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('drawer_ccy:' || NEW.shift_id::text));
  _ccy := upper(COALESCE(NULLIF(trim(NEW.currency), ''), 'USD'));
  _amt := COALESCE(NEW.currency_amount, NEW.amount, 0);
  _bal := public._drawer_currency_balance(NEW.shift_id, _ccy);
  IF round(_bal - _amt, 4) < -0.005 THEN
    RAISE EXCEPTION 'رصيد % في الدرج لا يكفي: المتاح %، المطلوب % — سجّل تحويل عملة أولاً (D-44)',
      _ccy, round(GREATEST(_bal, 0), 2), round(_amt, 2)
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_drawer_currency_not_negative() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS b_guard_drawer_currency ON public.shift_transactions;
CREATE TRIGGER b_guard_drawer_currency
  BEFORE INSERT ON public.shift_transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_drawer_currency_not_negative();
