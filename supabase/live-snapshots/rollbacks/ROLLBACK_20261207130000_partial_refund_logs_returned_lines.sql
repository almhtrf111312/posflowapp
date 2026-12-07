-- ROLLBACK of 20261207130000_partial_refund_logs_returned_lines.sql (run only to undo that migration).
-- Restores refund_invoice_partial_atomic to its definition before it (reverse patch, exact occurrence counts 1, 1, 1);
-- expected md5 after rollback: 036cf60ad5571e1a7c7f1b5177de210a. Logs written while it was live keep their returned_lines.

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old1 text := $o$  _gross numeric := 0; _refund numeric := 0; _cogs numeric := 0; _restored numeric := 0;
  _returned_lines jsonb := '[]'::jsonb;
$o$;
  _rep1 text := $n$  _gross numeric := 0; _refund numeric := 0; _cogs numeric := 0; _restored numeric := 0;
$n$;
  _old2 text := $o$      _returned_lines := _returned_lines || jsonb_build_array(jsonb_build_object(
        'line_id', _line.id, 'product_id', _line.product_id, 'product_name', _line.product_name,
        'quantity', _take, 'unit_price', COALESCE(_line.unit_price, 0), 'unit', COALESCE(_line.unit, 'piece'),
        'net_revenue', round(_take * COALESCE(_line.unit_price, 0) * (1 - _disc_ratio) * _f, 8),
        'cost', round(_take * COALESCE(_line.cost_price, 0), 8),
        'profit', _line_profit_red));
$o$;
  _rep2 text := '';
  _old3 text := $o$      'restored_units', _restored,
      'returned_lines', _returned_lines
    )
  FROM (SELECT 1) seed$o$;
  _rep3 text := $n$      'restored_units', _restored
    )
  FROM (SELECT 1) seed$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'refund_invoice_partial_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'rollback: refund_invoice_partial_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');
  _n := (length(_src) - length(replace(_src, _old1, ''))) / length(_old1);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: % occurrences of the declaration (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old2, ''))) / length(_old2);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: % occurrences of the line log (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old3, ''))) / length(_old3);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: % occurrences of the log metadata end (expected 1)', _n; END IF;
  _new := replace(replace(replace(_src, _old1, _rep1), _old2, _rep2), _old3, _rep3);
  EXECUTE _new;
END $patch$;
