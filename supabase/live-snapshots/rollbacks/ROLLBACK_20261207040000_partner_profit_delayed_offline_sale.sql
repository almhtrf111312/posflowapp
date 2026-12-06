-- ROLLBACK of 20261207040000_partner_profit_delayed_offline_sale.sql (run only to undo that migration).
-- Restores distribute_invoice_partner_profits_atomic and process_pos_sale_atomic to their definitions before it (reverse
-- patch, exact occurrence count 1). process_maintenance_invoice_atomic keeps setting the flag; without this fix it is ignored.

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('distribute_invoice_partner_profits_atomic',
       $o$  IF COALESCE(_inv.created_at, now()) < now() - interval '1 hour'
     AND COALESCE(current_setting('app.partner_dist_new_invoice', true), '') <> _invoice_id::text THEN$o$,
       $n$  IF COALESCE(_inv.created_at, now()) < now() - interval '1 hour' THEN$n$),
      ('process_pos_sale_atomic',
       $o$  PERFORM set_config('app.partner_dist_new_invoice', _new_invoice.id::text, true);
  PERFORM public.distribute_invoice_partner_profits_atomic(_new_invoice.id);$o$,
       $n$  PERFORM public.distribute_invoice_partner_profits_atomic(_new_invoice.id);$n$)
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
