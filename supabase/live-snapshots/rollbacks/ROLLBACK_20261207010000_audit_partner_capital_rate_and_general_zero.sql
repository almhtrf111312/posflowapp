-- ROLLBACK of 20261207010000_audit_partner_capital_rate_and_general_zero.sql (run only to undo that migration).
-- Restores partner_withdrawal_atomic and zero_general_drawer_atomic to their definitions before it (reverse patch,
-- exact occurrence count 1). Nothing else is touched.

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      ('partner_withdrawal_atomic',
       $o$     WHERE h->>'type' = 'deposit'
       AND COALESCE(NULLIF(h->>'target', ''), 'capital') = 'capital'
       AND upper(COALESCE(NULLIF(trim(h->>'currency'), ''),
             CASE WHEN (h->>'originalAmount')::numeric = (h->>'amount')::numeric THEN 'USD' ELSE v_ccy END)) = v_ccy
       AND COALESCE((h->>'amount')::numeric, 0) > 0
       AND COALESCE((h->>'originalAmount')::numeric, 0) > 0;
    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'لا يوجد إيداع رأس مال لهذا الشريك بعملة % لحساب سعره الأصلي. اسحب رأس المال بعملة الإيداع أو بالدولار', v_ccy;$o$,
       $n$     WHERE h->>'type' = 'deposit'
       AND COALESCE((h->>'amount')::numeric, 0) > 0
       AND COALESCE((h->>'originalAmount')::numeric, 0) > 0;
    IF COALESCE(v_cap_rate, 0) <= 0 THEN
      RAISE EXCEPTION 'لا يمكن حساب سعر الإيداع الأصلي لرأس مال الشريك';$n$),
      ('zero_general_drawer_atomic',
       $o$    FROM (SELECT st.currency, st.type, st.amount, st.currency_amount
            FROM public.shift_transactions st WHERE st.shift_id = _gen.id
          UNION ALL
          -- the opening balance is USD even when the drawer has no USD movement
          SELECT 'USD', NULL::text, 0::numeric, 0::numeric WHERE COALESCE(_gen.opening_balance, 0) <> 0) t
    GROUP BY 1$o$,
       $n$    FROM public.shift_transactions
    WHERE shift_id = _gen.id
    GROUP BY 1$n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'rollback patch: function % not found', _p.fn; END IF;
    _src := replace(_src, E'\r', '');
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'rollback patch: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    _new := replace(_src, _p.old_text, _p.new_text);
    EXECUTE _new;
  END LOOP;
END $patch$;
