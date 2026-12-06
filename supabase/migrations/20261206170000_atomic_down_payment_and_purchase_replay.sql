-- External review 2026-12-06 (owner: "apply the most accounting-correct option for both").
--
-- 1. Credit sale with a cash down payment: the invoice, the debt, the down-payment ledger row AND the drawer movement are
--    written in ONE transaction (extends D-11 from cash sales to the down payment). Before, the app posted the down
--    payment's drawer movement as a separate request: a credit sale refused by the server (credit limit, stock, serials)
--    could leave a drawer movement with no invoice, and a lost movement left the drawer short of the down payment.
--    A closed shift refuses the whole sale, cash or credit, with (F-20): the app parks it for the owner's manual
--    reconciliation instead of retrying (F-20, D-29). Replays post once (same unique key as before:
--    shift + 'sale' + operation id, which is also the key the old separate movement used).
--    Only the drawer block of process_pos_sale_with_drawer_atomic changes; the signature is unchanged.
--
-- 2. Offline purchase replay: the queued items replace the draft's items and the invoice is finalized in ONE transaction
--    (finalize_purchase_invoice_with_items_atomic). Before, "delete items", "insert items" and "finalize" were three
--    requests; a cut between them left an empty or partial draft until the next retry.
--
-- 3. Guard: a direct app write (roles anon/authenticated) cannot add, change or delete the items of a FINALIZED purchase
--    invoice; those items match the stock and the supplier ledger already posted. Server functions (SECURITY DEFINER,
--    e.g. edit_purchase_invoice_atomic, reset) run as the function owner and are not affected; quick purchase writes its
--    item while its invoice is still a draft. Catches a slow item request that lands after the invoice was finalized.
--
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261206170000_atomic_down_payment_and_purchase_replay.sql

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Sale + drawer, now also for the down payment of a credit sale
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_pos_sale_with_drawer_atomic(
  _operation_id text,
  _payment_type text,
  _customer_name text,
  _customer_phone text,
  _subtotal numeric,
  _discount numeric,
  _discount_percentage numeric,
  _tax_rate numeric,
  _tax_amount numeric,
  _total numeric,
  _profit numeric,
  _currency text,
  _warehouse_id uuid,
  _items jsonb,
  _down_payment numeric DEFAULT 0,
  _exchange_rate numeric DEFAULT NULL::numeric,
  _tax_mode text DEFAULT NULL::text,
  _shift_id uuid DEFAULT NULL::uuid,
  _currency_amount numeric DEFAULT NULL::numeric,
  _sale_at timestamptz DEFAULT NULL::timestamptz
)
RETURNS TABLE(
  success boolean,
  already_processed boolean,
  invoice_id uuid,
  invoice_number text,
  subtotal numeric,
  discount numeric,
  tax_amount numeric,
  total numeric,
  cogs numeric,
  profit numeric,
  debt_paid numeric,
  debt_remaining numeric,
  stock_shortage boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_owner uuid := public.get_owner_id(auth.uid());
  v_ccy text := upper(COALESCE(NULLIF(trim(_currency), ''), 'USD'));
  v_rate numeric;
  v_amt numeric;
  v_orig numeric;
  v_inserted integer := 0;
  v_sale_ts timestamptz;
  v_expected numeric;
  v_tol numeric;
  v_is_cash boolean := _payment_type = 'cash';
  v_is_down boolean := _payment_type = 'debt' AND COALESCE(_down_payment, 0) > 0;
BEGIN
  -- The shift is checked BEFORE the sale is written, so a refused sale leaves nothing behind (the outer transaction
  -- rolls back anyway; checking first also keeps the error message about the shift, not about the sale).
  IF _shift_id IS NOT NULL AND (v_is_cash OR v_is_down) AND NOT EXISTS (
       SELECT 1 FROM public.invoices i WHERE i.user_id = v_owner AND i.operation_id = trim(_operation_id)) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.cash_shifts cs
       WHERE cs.id = _shift_id AND cs.user_id = v_owner AND cs.closed_at IS NULL
    ) THEN
      RAISE EXCEPTION 'الوردية مغلقة أو غير موجودة: البيع ينتظر المطابقة اليدوية من المالك (F-20)';
    END IF;
  END IF;

  SELECT * INTO r
  FROM public.process_pos_sale_atomic(
    _operation_id, _payment_type, _customer_name, _customer_phone, _subtotal, _discount,
    _discount_percentage, _tax_rate, _tax_amount, _total, _profit, _currency, _warehouse_id,
    _items, _down_payment, _exchange_rate, _tax_mode, _sale_at
  );

  IF NOT COALESCE(r.already_processed, false) AND _shift_id IS NOT NULL
     AND (v_is_cash OR (v_is_down AND COALESCE(r.debt_paid, 0) > 0)) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.cash_shifts cs
       WHERE cs.id = _shift_id AND cs.user_id = v_owner AND cs.closed_at IS NULL
    ) THEN
      RAISE EXCEPTION 'الوردية مغلقة أو غير موجودة: البيع ينتظر المطابقة اليدوية من المالك (F-20)';
    END IF;

    v_rate := CASE WHEN v_ccy = 'USD' THEN 1 ELSE _exchange_rate END;
    -- Cash sale: the whole total. Credit sale: the down payment the server actually booked on the debt.
    v_amt := round(CASE WHEN v_is_cash THEN r.total ELSE r.debt_paid END, 8);
    v_expected := round(v_amt * COALESCE(v_rate, 1), 8);
    -- N3: a received amount that does not match the value (at the sale rate) is refused
    v_tol := CASE WHEN v_ccy = 'USD' THEN 0.01 ELSE GREATEST(1, abs(v_expected) * 0.001) END;
    IF _currency_amount IS NOT NULL AND abs(_currency_amount - v_expected) > v_tol THEN
      RAISE EXCEPTION 'مبلغ العملة المستلمة لا يطابق قيمة البيع بسعر الصرف المحدد';
    END IF;
    v_orig := COALESCE(_currency_amount, v_expected);

    -- The movement takes the sale's time (the invoice's created_at), so an offline sale lands on its own day.
    SELECT i.created_at INTO v_sale_ts FROM public.invoices i WHERE i.id = r.invoice_id;

    INSERT INTO public.shift_transactions (
      shift_id, user_id, type, amount, currency, currency_amount, exchange_rate, notes, reference_id, created_at
    ) VALUES (
      _shift_id, v_owner, 'sale', v_amt, v_ccy, v_orig, COALESCE(v_rate, 1),
      CASE WHEN v_is_cash THEN 'مبيعات نقدية' ELSE 'دفعة أولى على بيع آجل' END,
      _operation_id, COALESCE(v_sale_ts, now())
    )
    ON CONFLICT (shift_id, type, reference_id) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted = 1 THEN
      UPDATE public.cash_shifts
         SET expected_balance = round(COALESCE(expected_balance, 0) + v_amt, 8),
             updated_at = now()
       WHERE id = _shift_id AND user_id = v_owner AND closed_at IS NULL;
    END IF;
  END IF;

  RETURN QUERY SELECT r.success, r.already_processed, r.invoice_id, r.invoice_number, r.subtotal,
    r.discount, r.tax_amount, r.total, r.cogs, r.profit, r.debt_paid, r.debt_remaining, r.stock_shortage;
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Purchase replay: replace the items and finalize in one transaction
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_purchase_invoice_with_items_atomic(_invoice_id uuid, _items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
  _owner uuid;
  _inv public.purchase_invoices%ROWTYPE;
  _it jsonb;
  _qty numeric;
  _cost numeric;
  _count integer := 0;
  _total_qty numeric := 0;
  _grand numeric := 0;
BEGIN
  IF _caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  -- Same permission as finalize_purchase_invoice_atomic (20261127110000).
  IF NOT (public.is_store_owner(_caller) OR public._caller_has_permission('purchases')) THEN
    RAISE EXCEPTION 'اعتماد فاتورة الشراء مخصص لمالك المتجر فقط' USING ERRCODE = '42501';
  END IF;
  _owner := public.get_owner_id(_caller);
  IF _owner IS NULL THEN
    RAISE EXCEPTION 'Owner context is required';
  END IF;

  SELECT * INTO _inv FROM public.purchase_invoices WHERE id = _invoice_id AND user_id = _owner FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase invoice not found';
  END IF;
  -- A replay after a finalize whose answer was lost: nothing is written again.
  IF _inv.status = 'finalized' THEN
    RETURN jsonb_build_object('success', true, 'already_finalized', true, 'invoice_id', _invoice_id);
  END IF;
  IF COALESCE(_inv.status, 'draft') NOT IN ('draft', 'reconciled') THEN
    RAISE EXCEPTION 'Purchase invoice cannot be finalized from status %', _inv.status;
  END IF;
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Invalid item: purchase invoice has no items';
  END IF;

  DELETE FROM public.purchase_invoice_items WHERE invoice_id = _invoice_id;

  FOR _it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _qty := (_it->>'quantity')::numeric;
    _cost := (_it->>'cost_price')::numeric;
    IF _qty IS NULL OR _qty <= 0 OR _cost IS NULL OR _cost < 0 OR NULLIF(trim(COALESCE(_it->>'product_name', '')), '') IS NULL THEN
      RAISE EXCEPTION 'Invalid item: %', _it::text;
    END IF;
    -- quantity is an integer column: a fraction is refused (as the old direct insert was), never rounded silently.
    IF _qty <> trunc(_qty) THEN
      RAISE EXCEPTION 'Invalid item quantity (whole units only): %', _it::text;
    END IF;
    INSERT INTO public.purchase_invoice_items (
      invoice_id, product_id, product_name, barcode, category, quantity, cost_price, sale_price, total_cost, serials
    ) VALUES (
      _invoice_id,
      NULLIF(_it->>'product_id', '')::uuid,
      trim(_it->>'product_name'),
      NULLIF(_it->>'barcode', ''),
      NULLIF(_it->>'category', ''),
      _qty,
      _cost,
      COALESCE((_it->>'sale_price')::numeric, 0),
      round(_qty * _cost, 8),
      CASE WHEN jsonb_typeof(_it->'serials') = 'array' AND jsonb_array_length(_it->'serials') > 0
           THEN ARRAY(SELECT jsonb_array_elements_text(_it->'serials')) ELSE NULL END
    );
    _count := _count + 1;
    _total_qty := _total_qty + _qty;
    _grand := _grand + round(_qty * _cost, 8);
  END LOOP;

  UPDATE public.purchase_invoices
     SET actual_items_count = _count, actual_total_quantity = _total_qty, actual_grand_total = round(_grand, 8), updated_at = now()
   WHERE id = _invoice_id;

  -- Same transaction: stock (WAC), supplier ledger and drawer payment are posted by the existing finalize.
  RETURN public.finalize_purchase_invoice_atomic(_invoice_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_purchase_invoice_with_items_atomic(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_purchase_invoice_with_items_atomic(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Items of a finalized purchase invoice are read-only for direct app writes
-- ---------------------------------------------------------------------------------------------------------------------
-- Status lookup that does not depend on what the caller may read (RLS); used only by the trigger below.
CREATE OR REPLACE FUNCTION public._purchase_invoice_is_finalized(_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.purchase_invoices p WHERE p.id = _id AND p.status = 'finalized');
$function$;

REVOKE ALL ON FUNCTION public._purchase_invoice_is_finalized(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._purchase_invoice_is_finalized(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_finalized_purchase_items()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  _inv_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
BEGIN
  -- Server functions run as their owner; only a direct request from the app runs as anon/authenticated.
  IF current_user IN ('anon', 'authenticated') AND (
       public._purchase_invoice_is_finalized(_inv_id)
       OR (TG_OP = 'UPDATE' AND OLD.invoice_id IS DISTINCT FROM NEW.invoice_id AND public._purchase_invoice_is_finalized(OLD.invoice_id))) THEN
    RAISE EXCEPTION 'لا يمكن تعديل بنود فاتورة شراء معتمدة' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;


DROP TRIGGER IF EXISTS a0c_guard_finalized_purchase_items ON public.purchase_invoice_items;
CREATE TRIGGER a0c_guard_finalized_purchase_items
  BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_finalized_purchase_items();
