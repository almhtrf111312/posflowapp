-- Owner decision 2026-12-06 («بالنسبة لسحب رأس مال الشريك ... اقبله بسعر اليوم»), refines D-39 / D-10:
-- a capital withdrawal in a foreign currency in which the partner NEVER deposited capital is accepted at TODAY's rate
-- (the rate the app sends, as for a profit withdrawal) instead of being refused. When capital deposits in that currency
-- exist, their weighted original rate still wins (20261207010000). No rate sent -> refused (never valued at 1 by default).
-- Patch of the current definition with an exact occurrence count (1); any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207020000_partner_capital_withdrawal_today_rate.sql

DO $patch$
DECLARE
  _src text; _new text; _n int;
  _old_text text := $o$    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'لا يوجد إيداع رأس مال لهذا الشريك بعملة % لحساب سعره الأصلي. اسحب رأس المال بعملة الإيداع أو بالدولار', v_ccy;
    END IF;$o$;
  _new_text text := $n$    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      -- no capital deposit in this currency: today's rate sent by the app (owner 2026-12-06)
      IF _exchange_rate IS NULL OR _exchange_rate <= 0 THEN
        RAISE EXCEPTION 'لا يوجد إيداع رأس مال لهذا الشريك بعملة % ولم يُرسل سعر صرف اليوم', v_ccy;
      END IF;
      v_cap_rate := _exchange_rate;
    END IF;$n$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'partner_withdrawal_atomic';
  IF _src IS NULL THEN RAISE EXCEPTION 'patch: partner_withdrawal_atomic not found'; END IF;
  _src := replace(_src, E'\r', '');
  _n := (length(_src) - length(replace(_src, _old_text, ''))) / length(_old_text);
  IF _n <> 1 THEN RAISE EXCEPTION 'patch: partner_withdrawal_atomic has % occurrences of the target (expected 1)', _n; END IF;
  _new := replace(_src, _old_text, _new_text);
  EXECUTE _new;
END $patch$;
