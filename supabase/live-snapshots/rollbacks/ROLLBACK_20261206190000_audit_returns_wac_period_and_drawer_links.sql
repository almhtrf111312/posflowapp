-- ROLLBACK of 20261206190000_audit_returns_wac_period_and_drawer_links.sql (run only to undo that migration).
-- Reverses the six patches (exact occurrence count 1 each, any mismatch aborts) and drops _return_stock_wac.
-- Data written while the migration was live stays as written (recomputed product costs, linked down-payment rows,
-- drawer movements of purchases without a supplier): those are correct records, not something to undo.

DO $patch$
DECLARE
  _p record; _src text; _new text; _n int;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
      -- 2. partial refund: the closed-period check uses the refund day, like the full refund
      ('refund_invoice_partial_atomic',
       $o$PERFORM public.assert_period_open(_owner, CURRENT_DATE, 'الاسترداد الجزئي');$o$,
       $n$PERFORM public.assert_period_open(_owner, _inv.date, 'الاسترداد الجزئي');$n$),
      -- 1. partial refund: recompute the average with the returned units at their sale cost, before they are added
      ('refund_invoice_partial_atomic',
       $o$      IF _track_inventory AND _line.product_id IS NOT NULL THEN
        PERFORM public._return_stock_wac(_owner, _line.product_id, _take * _unit_factor, COALESCE(_line.cost_price, 0) / _unit_factor);
        IF _line.stock_warehouse_id IS NOT NULL THEN$o$,
       $n$      IF _track_inventory AND _line.product_id IS NOT NULL THEN
        IF _line.stock_warehouse_id IS NOT NULL THEN$n$),
      -- 1. full refund: same, one call per product with the sale-cost value of all its lines
      ('refund_invoice_atomic',
       $o$  IF _track_inventory THEN
    FOR _row IN
      SELECT ii.product_id,
             SUM(GREATEST(COALESCE(ii.quantity, 0), 0) * (CASE WHEN ii.unit = 'bulk' THEN GREATEST(COALESCE(ii.conversion_factor, 1), 1) ELSE 1 END)) AS units,
             SUM(GREATEST(COALESCE(ii.quantity, 0), 0) * COALESCE(ii.cost_price, 0)) AS cost_value
        FROM public.invoice_items ii
       WHERE ii.invoice_id = _invoice.id AND ii.product_id IS NOT NULL
       GROUP BY ii.product_id
    LOOP
      IF _row.units > 0 THEN
        PERFORM public._return_stock_wac(_owner, _row.product_id, _row.units, _row.cost_value / _row.units);
      END IF;
    END LOOP;
    FOR _row IN SELECT * FROM pg_temp.refund_items WHERE quantity > 0 LOOP$o$,
       $n$  IF _track_inventory THEN
    FOR _row IN SELECT * FROM pg_temp.refund_items WHERE quantity > 0 LOOP$n$),
      -- 4. the down-payment ledger row records the shift whose drawer received it
      ('process_pos_sale_with_drawer_atomic',
       $o$    IF v_inserted = 1 THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) + v_amt, 8),
             updated_at = now()
       WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL;
    END IF;
    IF NOT v_is_cash THEN
      UPDATE public.debt_payments
         SET shift_id = _shift_id
       WHERE user_id = v_owner AND operation_id = trim(_operation_id) || ':down' AND shift_id IS NULL;
    END IF;$o$,
       $n$    IF v_inserted = 1 THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) + v_amt, 8),
             updated_at = now()
       WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL;
    END IF;$n$),
      -- 4. a digital invoice's down-payment row is a transfer, not cash
      ('mark_invoice_digital',
       $o$  UPDATE public.debt_payments
     SET payment_method = 'transfer'
   WHERE user_id = _owner AND operation_id = trim(_inv.operation_id) || ':down'
     AND shift_id IS NULL AND payment_method = 'cash';

  UPDATE public.invoices
     SET payment_method = 'digital',$o$,
       $n$  UPDATE public.invoices
     SET payment_method = 'digital',$n$),
      -- 3. purchase paid from the drawer without a supplier: post the drawer cash-out too
      ('finalize_purchase_invoice_atomic',
       $o$  IF _inv.supplier_id IS NULL AND COALESCE(_inv.amount_paid, 0) > 0 AND _inv.paid_from = 'drawer' THEN
    IF _inv.amount_paid > round(_grand_total, 8) + 0.0001 THEN
      RAISE EXCEPTION 'المدفوع أكبر من إجمالي الفاتورة';
    END IF;
    PERFORM public._supplier_drawer_tx(
      _owner,
      _inv.paid_shift_id,
      'supplier_payment',
      _inv.amount_paid,
      _inv.paid_currency,
      _inv.paid_currency_amount,
      _inv.paid_rate,
      'purchase:' || _invoice_id::text,
      'دفعة فاتورة شراء ' || COALESCE(_inv.invoice_number, '')
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_finalized', false,$o$,
       $n$  RETURN jsonb_build_object(
    'success', true,
    'already_finalized', false,$n$)
    ) AS t(fn, old_text, new_text)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO _src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _p.fn;
    IF _src IS NULL THEN RAISE EXCEPTION 'audit rollback: function % not found', _p.fn; END IF;
    _src := replace(_src, E'\r', '');
    _n := (length(_src) - length(replace(_src, _p.old_text, ''))) / length(_p.old_text);
    IF _n <> 1 THEN RAISE EXCEPTION 'audit rollback: % has % occurrences of the target (expected 1)', _p.fn, _n; END IF;
    _new := replace(_src, _p.old_text, _p.new_text);
    EXECUTE _new;
  END LOOP;
END $patch$;

DROP FUNCTION IF EXISTS public._return_stock_wac(uuid, uuid, numeric, numeric);
