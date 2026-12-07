-- Review of 1.5.305 (2026-12-07), products of a past period: a partial refund logged only its totals (refund_amount,
-- profit_reduction, restored_units), not WHICH lines it returned. The products report could date a return only through
-- stock_movements, which a product without stock tracking (service, restaurant/bakery/repair store) never writes, and which
-- cannot tell two lines of the same product apart. The client then showed «مرتجعات بلا منتج محدد».
-- Fix: the partial_refund activity_log row also carries `returned_lines`: one entry per invoice line touched, with
--   line_id, product_id, product_name, quantity (line units), unit_price, unit,
--   net_revenue = take x unit_price x (1 - discount ratio) x f   (net of tax and of the line's discount share, F-07..F-09),
--   cost        = take x cost_price,
--   profit      = net_revenue - cost   (the same _line_profit_red the function already computes per line).
-- Sum of `profit` = profit_reduction; sum of `net_revenue` = the refunded amount net of tax. Nothing else changes: no money,
-- stock, drawer, partner or profit_records effect. Recorded rows are not rewritten (older logs keep no lines; the client
-- falls back to stock movements for them).
-- Patch with exact occurrence counts (1, 1, 1); any mismatch aborts the migration. Pre-image md5 036cf60a… (live = repo).
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207130000_partial_refund_logs_returned_lines.sql

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old1 text := $o$  _gross numeric := 0; _refund numeric := 0; _cogs numeric := 0; _restored numeric := 0;
$o$;
  _rep1 text := $n$  _gross numeric := 0; _refund numeric := 0; _cogs numeric := 0; _restored numeric := 0;
  _returned_lines jsonb := '[]'::jsonb;
$n$;
  _old2 text := $o$      _line_profit_red := round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f - _take * COALESCE(_line.cost_price, 0), 8);
$o$;
  _rep2 text := $n$      _line_profit_red := round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f - _take * COALESCE(_line.cost_price, 0), 8);
      _returned_lines := _returned_lines || jsonb_build_array(jsonb_build_object(
        'line_id', _line.id, 'product_id', _line.product_id, 'product_name', _line.product_name,
        'quantity', _take, 'unit_price', COALESCE(_line.unit_price, 0), 'unit', COALESCE(_line.unit, 'piece'),
        'net_revenue', round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f, 8),
        'cost', round(_take * COALESCE(_line.cost_price, 0), 8),
        'profit', _line_profit_red));
$n$;
  _old3 text := $o$      'restored_units', _restored
    )
  FROM (SELECT 1) seed$o$;
  _rep3 text := $n$      'restored_units', _restored,
      'returned_lines', _returned_lines
    )
  FROM (SELECT 1) seed$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'refund_invoice_partial_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');
  _n := (length(_src) - length(replace(_src, _old1, ''))) / length(_old1);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic has % occurrences of the declaration (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old2, ''))) / length(_old2);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic has % occurrences of the line profit (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old3, ''))) / length(_old3);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: refund_invoice_partial_atomic has % occurrences of the log metadata end (expected 1)', _n; END IF;
  _new := replace(replace(replace(_src, _old1, _rep1), _old2, _rep2), _old3, _rep3);
  EXECUTE _new;
END $patch$;
