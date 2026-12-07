-- Accounting audit 2026-12-07 (deep audit, finding DPP). F-12 + D-15: a credit sale's partner profit is pending and is
-- confirmed IN PROPORTION TO PAYMENTS, and the payment made at the moment of the sale (the down payment) IS a payment
-- on the debt (D-15, `:down` row). distribute_invoice_partner_profits_atomic put the WHOLE share in pending even when
-- the customer had already paid part of the invoice, and record_debt_payment_atomic then confirms each later payment
-- against the REMAINING debt (ratio = payment / remaining), so the down payment's share was only released at the end.
-- Reproduced on the golden build (credit 100, profit 40, down payment 20, general partner 50%):
--   at the sale   pending 20, confirmed 0      (F-12: confirmed 4 = 20 x 20/100)
--   after +30     confirmed 7.5                (F-12: 10 = 20 x 50/100; the owner's report already says 50% realized)
--   write-off of the rest: the partner ends at -24 instead of -20 (collected 20 - cost 60 = -40, 50%): the down
--   payment's share (4) is lost for good, because the write-off cancels ALL pending while charging the cost loss.
-- Fix: when the distribution runs for a credit invoice that already has money paid on it (invoices.debt_paid: the
-- down payment, or payments recorded before a late distribution, which confirmed nothing because no pending entry
-- existed yet), the paid share is confirmed now (balance, confirmed, earned) with a release entry in profit_history
-- (same shape as record_debt_payment_atomic: category 'تحرير دفعة دين', isRelease, id ending '-rel'), and only the
-- unpaid share goes to pending. Later payments keep their ratio against the remaining debt, so the confirmed parts still
-- sum exactly to the share and the last payment closes the remainder. The main profit_history entry keeps the FULL share
-- (revert_invoice_partner_profits_atomic computes confirmed = full share - pending - reverted, release rows excluded).
-- Cash sales and credit sales without a down payment are unchanged (_confirm_now = 0).
-- Live check 2026-12-07 before writing it: 0 `:down` payment rows and 0 partners with pending profit, so no recorded data
-- needs correcting (nothing recorded is recalculated).
-- Patch with an exact occurrence count; any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207090000_down_payment_confirms_partner_profit.sql

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old_decl text := $o$  _pending_detail jsonb;
$o$;
  _new_decl text := $n$  _pending_detail jsonb;
  _confirm_now numeric := 0;
$n$;
  _old_upd text := $o$            UPDATE public.partners SET
              pending_profit = round(COALESCE(pending_profit, 0) + _partner_share, 8),
              pending_profit_details = COALESCE(pending_profit_details, '[]'::jsonb) || _pending_detail,
              profit_history = COALESCE(profit_history, '[]'::jsonb) || _profit_record,
              updated_at = now()
            WHERE id = _partner.id;$o$;
  _new_upd text := $n$            -- F-12 / D-15: money already paid on this debt (the down payment) confirms its share now.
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
            WHERE id = _partner.id;$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'distribute_invoice_partner_profits_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'patch: distribute_invoice_partner_profits_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');

  _n := (length(_src) - length(replace(_src, _old_decl, ''))) / length(_old_decl);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: declaration target found % times (expected 1)', _n; END IF;
  _n := (length(_src) - length(replace(_src, _old_upd, ''))) / length(_old_upd);
  IF _n <> 2 THEN RAISE EXCEPTION 'patch: pending UPDATE target found % times (expected 2: category and general partners)', _n; END IF;

  _new := replace(replace(_src, _old_decl, _new_decl), _old_upd, _new_upd);
  EXECUTE _new;
END $patch$;
