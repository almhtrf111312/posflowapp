-- Follow-up of the external audit of w42 (2026-12-06), items that need SQL. Owner: «المشاكل اللي ما في داعي ترجع لي
-- فيها صلحها» — each item below was verified in the code and on the live data before writing it.
--
-- (1) Debt due date from the invoice date (process_pos_sale_atomic, process_maintenance_invoice_atomic): an offline sale
--     posted days later got CURRENT_DATE + 30, so its due date (debts report, aging report) moved by the sync delay.
--     Now: the invoice's own date + 30 (the same for an online sale, where both are today).
-- (2) Credit limit against the REAL open debt: the open amount is the larger of customers.total_debt and the sum of the
--     customer's open debts (not paid / written off / cancelled). Before: customers.total_debt only, so a stale stored
--     figure could let a sale pass the limit. Live 2026-12-06: 0 customers drifted, 0 customers with a limit — no change today.
-- (3) A partner with money on the account (capital, profit balance, pending profit) cannot be deleted directly by the app
--     (invariant 3: nothing owed is lost). The store reset (reset_user_store_data, server side) is not affected.
-- (4) W-7 / S-5: CHECK constraints on money columns as the last line of defence (live data checked 2026-12-06: 0 rows
--     violate them): debts amounts >= 0, debt payment > 0, expense > 0, invoice total / debt paid / debt remaining >= 0.
--
-- Patches use an exact occurrence count (1); any mismatch aborts the whole migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207050000_audit_w42_followup.sql

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('process_pos_sale_atomic',
       $o$      SELECT c.credit_limit, COALESCE(c.total_debt,0) INTO _lim, _open FROM public.customers c WHERE c.id=_cust;$o$,
       $n$      SELECT c.credit_limit,
             GREATEST(COALESCE(c.total_debt,0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
               WHERE d.user_id=_owner AND d.customer_id=_cust AND d.status NOT IN ('paid','written_off','cancelled')),0))
        INTO _lim, _open FROM public.customers c WHERE c.id=_cust;$n$),
      ('process_pos_sale_atomic',
       $o$      CURRENT_DATE + 30, CASE WHEN _dp > 0 THEN 'partial' ELSE 'due' END, false, _caller$o$,
       $n$      _inv_date + 30, CASE WHEN _dp > 0 THEN 'partial' ELSE 'due' END, false, _caller$n$),
      ('process_maintenance_invoice_atomic',
       $o$    SELECT c.credit_limit, COALESCE(c.total_debt, 0) INTO _lim, _open FROM public.customers c WHERE c.id = _cust;$o$,
       $n$    SELECT c.credit_limit,
           GREATEST(COALESCE(c.total_debt, 0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
             WHERE d.user_id = _owner AND d.customer_id = _cust AND d.status NOT IN ('paid', 'written_off', 'cancelled')), 0))
      INTO _lim, _open FROM public.customers c WHERE c.id = _cust;$n$),
      ('process_maintenance_invoice_atomic',
       $o$      0, _remaining, CURRENT_DATE + 30, 'due', false, _caller$o$,
       $n$      0, _remaining, _inv_date + 30, 'due', false, _caller$n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'patch: function % not found', _p.fn; END IF;
    _src := replace(_src, E'\r', '');
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'patch: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    _new := replace(_src, _p.old_text, _p.new_text);
    EXECUTE _new;
  END LOOP;
END $patch$;

-- (3) partner delete guard
CREATE OR REPLACE FUNCTION public.guard_partner_delete_with_money()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
BEGIN
  -- server functions (the deliberate store reset) are not affected; only a direct delete from the app is checked
  IF NOT public._direct_client_write() THEN RETURN OLD; END IF;
  IF abs(COALESCE(OLD.current_capital, 0)) > 0.005 OR abs(COALESCE(OLD.current_balance, 0)) > 0.005
     OR abs(COALESCE(OLD.pending_profit, 0)) > 0.005 THEN
    RAISE EXCEPTION 'لا يمكن حذف شريك ما زال له رأس مال أو رصيد أرباح أو أرباح معلّقة' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END $function$;
REVOKE EXECUTE ON FUNCTION public.guard_partner_delete_with_money() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_guard_partner_delete ON public.partners;
CREATE TRIGGER a0_guard_partner_delete BEFORE DELETE ON public.partners
  FOR EACH ROW EXECUTE FUNCTION public.guard_partner_delete_with_money();

-- (4) W-7 money CHECK constraints (validated: 0 violating rows live)
ALTER TABLE public.debts ADD CONSTRAINT debts_amounts_non_negative
  CHECK (total_debt >= 0 AND total_paid >= 0 AND remaining_debt >= 0);
ALTER TABLE public.debt_payments ADD CONSTRAINT debt_payments_amount_positive CHECK (amount > 0);
ALTER TABLE public.expenses ADD CONSTRAINT expenses_amount_positive CHECK (amount > 0);
ALTER TABLE public.invoices ADD CONSTRAINT invoices_amounts_non_negative
  CHECK (total >= 0 AND COALESCE(debt_paid, 0) >= 0 AND COALESCE(debt_remaining, 0) >= 0);
