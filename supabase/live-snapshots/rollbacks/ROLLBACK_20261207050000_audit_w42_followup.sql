-- ROLLBACK of 20261207050000_audit_w42_followup.sql (run only to undo that migration).
-- Reverse patch of process_pos_sale_atomic and process_maintenance_invoice_atomic (due date and credit limit back to
-- CURRENT_DATE + 30 and customers.total_debt), drops the partner delete guard and the four money CHECK constraints.

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('process_pos_sale_atomic',
       $o$      SELECT c.credit_limit,
             GREATEST(COALESCE(c.total_debt,0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
               WHERE d.user_id=_owner AND d.customer_id=_cust AND d.status NOT IN ('paid','written_off','cancelled')),0))
        INTO _lim, _open FROM public.customers c WHERE c.id=_cust;$o$,
       $n$      SELECT c.credit_limit, COALESCE(c.total_debt,0) INTO _lim, _open FROM public.customers c WHERE c.id=_cust;$n$),
      ('process_pos_sale_atomic',
       $o$      _inv_date + 30, CASE WHEN _dp > 0 THEN 'partial' ELSE 'due' END, false, _caller$o$,
       $n$      CURRENT_DATE + 30, CASE WHEN _dp > 0 THEN 'partial' ELSE 'due' END, false, _caller$n$),
      ('process_maintenance_invoice_atomic',
       $o$    SELECT c.credit_limit,
           GREATEST(COALESCE(c.total_debt, 0), COALESCE((SELECT sum(d.remaining_debt) FROM public.debts d
             WHERE d.user_id = _owner AND d.customer_id = _cust AND d.status NOT IN ('paid', 'written_off', 'cancelled')), 0))
      INTO _lim, _open FROM public.customers c WHERE c.id = _cust;$o$,
       $n$    SELECT c.credit_limit, COALESCE(c.total_debt, 0) INTO _lim, _open FROM public.customers c WHERE c.id = _cust;$n$),
      ('process_maintenance_invoice_atomic',
       $o$      0, _remaining, _inv_date + 30, 'due', false, _caller$o$,
       $n$      0, _remaining, CURRENT_DATE + 30, 'due', false, _caller$n$)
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

DROP TRIGGER IF EXISTS a0_guard_partner_delete ON public.partners;
DROP FUNCTION IF EXISTS public.guard_partner_delete_with_money();
ALTER TABLE public.debts DROP CONSTRAINT IF EXISTS debts_amounts_non_negative;
ALTER TABLE public.debt_payments DROP CONSTRAINT IF EXISTS debt_payments_amount_positive;
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_amount_positive;
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_amounts_non_negative;
