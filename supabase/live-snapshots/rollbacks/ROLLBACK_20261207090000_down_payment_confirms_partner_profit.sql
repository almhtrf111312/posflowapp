-- ROLLBACK of 20261207090000_down_payment_confirms_partner_profit.sql (run only to undo that migration).
-- Restores distribute_invoice_partner_profits_atomic to its definition before it (reverse patch, exact occurrence
-- counts 1 and 2). Partner rows written while the migration was live are NOT recalculated.

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old_decl text := $o$  _pending_detail jsonb;
  _confirm_now numeric := 0;
$o$;
  _new_decl text := $n$  _pending_detail jsonb;
$n$;
  _old_upd text := $o$            -- F-12 / D-15: money already paid on this debt (the down payment) confirms its share now.
            _confirm_now := CASE WHEN COALESCE(_inv.total, 0) > 0 AND COALESCE(_inv.debt_paid, 0) > 0
                                 THEN round(_partner_share * LEAST(_inv.debt_paid / _inv.total, 1.0), 8)
                                 ELSE 0 END;
            _pending_detail := jsonb_set(_pending_detail, '{amount}', to_jsonb(round(_partner_share - _confirm_now, 8)));

            UPDATE public.partners SET
              pending_profit = round(COALESCE(pending_profit, 0) + _partner_share - _confirm_now, 8),
              pending_profit_details = COALESCE(pending_profit_details, '[]'::jsonb)
                || CASE WHEN round(_partner_share - _confirm_now, 8) <> 0
                        THEN jsonb_build_array(_pending_detail) ELSE '[]'::jsonb END,
              confirmed_profit = round(COALESCE(confirmed_profit, 0) + _confirm_now, 8),
              current_balance = round(COALESCE(current_balance, 0) + _confirm_now, 8),
              total_profit_earned = round(COALESCE(total_profit_earned, 0) + _confirm_now, 8),
              profit_history = COALESCE(profit_history, '[]'::jsonb) || _profit_record
                || CASE WHEN _confirm_now <> 0 THEN jsonb_build_array(jsonb_build_object(
                     'id', extract(epoch from now())::text || _partner.id::text || _cat_profit.category_name || '-rel',
                     'invoiceId', _inv.invoice_number,
                     'amount', _confirm_now,
                     'category', 'تحرير دفعة دين',
                     'isRelease', true,
                     'isDebt', false,
                     'createdAt', now()
                   )) ELSE '[]'::jsonb END,
              updated_at = now()
            WHERE id = _partner.id;$o$;
  _new_upd text := $n$            UPDATE public.partners SET
              pending_profit = round(COALESCE(pending_profit, 0) + _partner_share, 8),
              pending_profit_details = COALESCE(pending_profit_details, '[]'::jsonb) || _pending_detail,
              profit_history = COALESCE(profit_history, '[]'::jsonb) || _profit_record,
              updated_at = now()
            WHERE id = _partner.id;$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'distribute_invoice_partner_profits_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'rollback: distribute_invoice_partner_profits_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');

  _n := (length(_src) - length(replace(_src, _old_decl, ''))) / length(_old_decl);
  IF _n <> 1 THEN RAISE EXCEPTION 'rollback: declaration target found % times (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old_upd, ''))) / length(_old_upd);
  IF _n <> 2 THEN RAISE EXCEPTION 'rollback: pending UPDATE target found % times (expected 2)', _n; END IF;

  _new := replace(replace(_src, _old_decl, _new_decl), _old_upd, _new_upd);
  EXECUTE _new;
END $patch$;
