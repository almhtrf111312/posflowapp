-- ROLLBACK of 20261207100000_partial_refund_revenue_net_of_tax.sql (run only to undo that migration).
-- Restores refund_invoice_partial_atomic to its definition before it (reverse patch, exact occurrence counts 1 and 1).
-- profit_records rows written while the migration was live keep their net-of-tax revenue.

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old text := $o$      -round(_refund - (COALESCE(_inv.tax_amount, 0) - _new_tax), 8),
      COALESCE(_inv.currency, 'USD'),$o$;
  _rep text := $n$      -round(_refund, 8),
      COALESCE(_inv.currency, 'USD'),$n$;
  _old2 text := $o$  ELSIF _profit_red <> 0 THEN
    INSERT INTO public.profit_records ($o$;
  _rep2 text := $n$  ELSIF _profit_red > 0 THEN
    INSERT INTO public.profit_records ($n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'refund_invoice_partial_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'rollback: refund_invoice_partial_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: refund_invoice_partial_atomic has % occurrences of the target (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old2, ''))) / length(_old2);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: refund_invoice_partial_atomic has % occurrences of the row condition (expected 1)', _n; END IF;
  _new := replace(replace(_src, _old, _rep), _old2, _rep2);
  EXECUTE _new;
END $patch$;
