-- Accounting audit 2026-12-07, W-17: the profit_records row a PARTIAL refund writes kept its revenue GROSS of tax, while
-- the sale snapshot (record_sale_profit_snapshot, D-12) stores revenue NET of tax (total - tax_amount), the basis the owner
-- decided for profit (T-4 / B-2: sales are shown with tax, profit stays net of tax). Measured on the golden build:
--   tax-inclusive 10%: sale 44 (net 40) -> refund of 1 unit wrote revenue -11, net is -10;
--   tax added 10% with a 10% discount: sale 99 (net 90) -> refund of 2 units wrote -19.8, net is -18.
-- gross_profit and cogs of the row were already right. Today the app reads only the SIGN of this column (a negative row is a
-- partial refund, profit-ledger-cloud.ts), so no screen changed; the fix keeps the two rows on the same basis.
-- Fix: revenue of the refund row = refunded total - the tax it removed (invoice tax_amount - the new tax_amount).
-- Only refund_invoice_partial_atomic changes; recorded rows are not recalculated (3 such rows live on 2026-12-07).
-- Patch with an exact occurrence count; any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207100000_partial_refund_revenue_net_of_tax.sql

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old text := $o$      -round(_refund, 8),
      COALESCE(_inv.currency, 'USD'),$o$;
  _rep text := $n$      -round(_refund - (COALESCE(_inv.tax_amount, 0) - _new_tax), 8),
      COALESCE(_inv.currency, 'USD'),$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'refund_invoice_partial_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic has % occurrences of the target (expected 1)', _n; END IF;
  _new := replace(_src, _old, _rep);
  EXECUTE _new;
END $patch$;
