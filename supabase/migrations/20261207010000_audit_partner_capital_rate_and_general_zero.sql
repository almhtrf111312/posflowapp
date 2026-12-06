-- External audit (Gemini) 2026-12-06, verified on the golden build before the fix (owner: «صلح اللي لازم يتصلح»):
--
-- ACC-01 (D-10) A capital withdrawal in a foreign currency is valued at the ORIGINAL rate of the partner's CAPITAL deposits
--        made IN THAT CURRENCY. Before, every deposit was mixed in: 1,000 USD + 34,000 TRY (= 1,000 USD) gave 35,000 / 2,000
--        = 17.5, so a 34,000 TRY withdrawal took 1,942.86 USD of capital instead of 1,000 (reproduced: capital 2,000 -> 57.14).
--        A partner with only USD capital withdrawing TRY was valued at rate 1 (34,000 TRY = 34,000 USD). Deposits to the
--        partner's balance (target 'balance') are not capital and are left out. Old rows without a currency: USD when the
--        original amount equals the USD amount, otherwise they count for the requested currency (the old behaviour).
--        No capital deposit in that currency -> the withdrawal is refused with a clear message (never valued at 1).
-- ACC-02 (F-18, D-35) Zeroing the general drawer clears its opening balance even when the drawer has no USD movement.
--        Before, the USD row only came from the movements, so a drawer opened with 500 and no USD movement was marked 0 in
--        the cache while opening + movements still said 500 (reproduced).
--
-- Both are patches of the current definitions with an exact occurrence count (1); any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207010000_audit_partner_capital_rate_and_general_zero.sql

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('partner_withdrawal_atomic',
       $o$     WHERE h->>'type' = 'deposit'
       AND COALESCE((h->>'amount')::numeric, 0) > 0
       AND COALESCE((h->>'originalAmount')::numeric, 0) > 0;
    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'لا يمكن حساب سعر الإيداع الأصلي لرأس مال الشريك';$o$,
       $n$     WHERE h->>'type' = 'deposit'
       AND COALESCE(NULLIF(h->>'target', ''), 'capital') = 'capital'
       AND upper(COALESCE(NULLIF(trim(h->>'currency'), ''),
             CASE WHEN (h->>'originalAmount')::numeric = (h->>'amount')::numeric THEN 'USD' ELSE v_ccy END)) = v_ccy
       AND COALESCE((h->>'amount')::numeric, 0) > 0
       AND COALESCE((h->>'originalAmount')::numeric, 0) > 0;
    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'لا يوجد إيداع رأس مال لهذا الشريك بعملة % لحساب سعره الأصلي. اسحب رأس المال بعملة الإيداع أو بالدولار', v_ccy;$n$),
      ('zero_general_drawer_atomic',
       $o$    FROM public.shift_transactions
    WHERE shift_id = _gen.id
    GROUP BY 1$o$,
       $n$    FROM (SELECT st.currency, st.type, st.amount, st.currency_amount
            FROM public.shift_transactions st WHERE st.shift_id = _gen.id
          UNION ALL
          -- the opening balance is USD even when the drawer has no USD movement
          SELECT 'USD', NULL::text, 0::numeric, 0::numeric WHERE COALESCE(_gen.opening_balance, 0) <> 0) t
    GROUP BY 1$n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'audit patch: function % not found', _p.fn; END IF;
    _src := replace(_src, E'\r', '');
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'audit patch: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    _new := replace(_src, _p.old_text, _p.new_text);
    EXECUTE _new;
  END LOOP;
END $patch$;
