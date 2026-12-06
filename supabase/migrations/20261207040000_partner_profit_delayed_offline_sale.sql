-- Found while building 20261207030000 (D-08, verified on the golden build): a POS sale made offline and posted more
-- than one hour later gave the partners NOTHING. Since 20261124080600 the invoice keeps its real sale time
-- (created_at = _sale_at), and distribute_invoice_partner_profits_atomic skips an invoice older than one hour
-- ('stale_invoice', added in 20261111080000 so that an OLD invoice is never distributed later to today's partners).
-- Reproduced: a cash sale with profit 4 and one general partner at 50%: posted now -> +2; posted with a sale time 3 hours
-- earlier -> +0. Live check 2026-12-06: no store with partners has atomic invoices yet, so no data needs correcting.
--
-- Fix: the RPC that has JUST written the invoice marks it for this transaction (app.partner_dist_new_invoice), and the
-- distribution skips the one-hour guard only for that invoice. Any other call on an old invoice is still skipped.
-- Patches with an exact occurrence count (1); any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207040000_partner_profit_delayed_offline_sale.sql

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('distribute_invoice_partner_profits_atomic',
       $o$  IF COALESCE(_inv.created_at, now()) < now() - interval '1 hour' THEN$o$,
       $n$  IF COALESCE(_inv.created_at, now()) < now() - interval '1 hour'
     AND COALESCE(current_setting('app.partner_dist_new_invoice', true), '') <> _invoice_id::text THEN$n$),
      ('process_pos_sale_atomic',
       $o$  PERFORM public.distribute_invoice_partner_profits_atomic(_new_invoice.id);$o$,
       $n$  PERFORM set_config('app.partner_dist_new_invoice', _new_invoice.id::text, true);
  PERFORM public.distribute_invoice_partner_profits_atomic(_new_invoice.id);$n$)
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
