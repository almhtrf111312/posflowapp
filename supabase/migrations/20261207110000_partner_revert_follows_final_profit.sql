-- Accounting audit 2026-12-07, Q-10 (owner decision the same day: «نعم، تتبع الربح النهائي»): after a refund, a partner's
-- share of an invoice follows the invoice's FINAL profit at the ratio he got at the sale, also when that profit goes below
-- zero (F-21: partners share a loss the same way they share a profit).
-- Before: revert_invoice_partner_profits_atomic (partial refund, category map) recomputed each reversal with the partner's
-- CURRENT percentage and capped it at what the partner still held for the invoice (migration 20261122220000), so:
--   * a refund that turned the invoice into a loss stopped the partner at 0. Golden: 2 x (5 - 8) + (20 - 10) = 4, general
--     partner 50% got 2; refunding one loss unit -> profit 7, partner 3.5 (right); refunding the winning line -> profit -3,
--     partner 0 instead of -1.5;
--   * a percentage changed after the sale changed what a later refund took back (60% instead of the 30% he was paid at).
-- Now, per category of the refund and per partner who holds a share of the invoice:
--   ratio  = partner's current net share of the category on this invoice / the category's profit before this refund
--            (sale entries + earlier reversals; release entries excluded; category profit before = profit left on the
--            invoice lines after this refund + the profit this refund removed);
--   taken  = ratio x the category profit this refund removed  ->  partner ends at ratio x the category's remaining profit.
--   The ratio is stored on each reversal entry ("shareRatio") so it survives a category profit that passes exactly through
--   0. A ratio <= 0 (no share, or inconsistent old data) changes nothing; a ratio above 1 is limited to 1.
--   The pending part is reverted first (as before); the rest comes from the confirmed balance with no cap, so it can go
--   below zero when the invoice ends at a loss.
-- Full refund (and the ratio path, used only when the invoice profit is 0): the confirmed part is no longer clamped at 0,
-- so a partner who went below zero on an invoice is brought back to exactly 0 when the rest of it is refunded.
-- Unchanged: the sale distribution, debt payments, write-offs (Q-9 kept as is), the function's signature and grants.
-- Not recalculated: reversals already recorded (5 partial refunds live on 2026-12-07).
-- Guard: the live function must have the expected logic (hash of its code lines without comments; live and repo differ only
-- in comments, checked 2026-12-07: both 3541d8cd4fa668cd3f8e04c9b23e6245). Any mismatch aborts the migration.
-- Rollback: supabase/live-snapshots/rollbacks/ROLLBACK_20261207110000_partner_revert_follows_final_profit.sql

DO $guard$
DECLARE _h text;
BEGIN
  SELECT md5(string_agg(trim(a.x), E'\n' ORDER BY a.n)) INTO _h
    FROM pg_proc p, regexp_split_to_table(regexp_replace(replace(p.prosrc, E'\r', ''), '--[^\n]*', '', 'g'), E'\n') WITH ORDINALITY AS a(x, n)
   WHERE p.oid = 'public.revert_invoice_partner_profits_atomic(uuid,numeric,jsonb)'::regprocedure AND trim(a.x) <> '';
  IF _h IS DISTINCT FROM '3541d8cd4fa668cd3f8e04c9b23e6245' THEN
    RAISE EXCEPTION 'guard: revert_invoice_partner_profits_atomic is not the expected version (code hash %)', _h;
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.revert_invoice_partner_profits_atomic(_invoice_id uuid, _revert_ratio numeric DEFAULT 1.0, _category_profits jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.invoices%ROWTYPE;
  _owner uuid;
  _partner record;
  _ratio numeric := LEAST(GREATEST(COALESCE(_revert_ratio, 1.0), 0.0), 1.0);
  _full boolean;
  _use_cat_map boolean;
  _updated_details jsonb;
  _revert_record jsonb;
  _rev_entries jsonb;
  _pending_reverted numeric;
  _confirmed_reverted numeric;
  _orig_share numeric;
  _pending_now numeric;
  _already_reverted numeric;
  _confirmed_net numeric;
  _target_rev numeric;
  _pending_scale numeric;
  _item jsonb;
  _amt numeric;
  _total_reverted numeric := 0;
  _cat_entry record;
  _cat_amt numeric;
  _cat_rev_list jsonb;
  _rev_item jsonb;
  _idx int;
  _cat_net numeric;
  _cat_after numeric;
  _cat_before numeric;
  _share_ratio numeric;
BEGIN
  PERFORM set_config('app.partner_source', 'revert_invoice_partner_profits_atomic', true);
  PERFORM pg_advisory_xact_lock(hashtext('partner_dist:' || _invoice_id::text));

  SELECT * INTO _inv FROM public.invoices WHERE id = _invoice_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invoice not found');
  END IF;

  _owner := _inv.user_id;
  _full := _ratio >= 0.9999;
  _use_cat_map := (_category_profits IS NOT NULL AND jsonb_typeof(_category_profits) = 'object' AND _category_profits <> '{}'::jsonb);

  IF _use_cat_map THEN
    -- Q-10: every partner who holds a share of this invoice gives back the SAME ratio of the refunded category profit as
    -- the ratio of the category profit he holds now (= his sale-time ratio), so he ends at ratio x the remaining profit.
    FOR _partner IN
      SELECT * FROM public.partners
      WHERE user_id = _owner
        AND (
          profit_history @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
          OR pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
        )
      ORDER BY id
      FOR UPDATE
    LOOP
      _target_rev := 0;
      _cat_rev_list := '[]'::jsonb;

      FOR _cat_entry IN
        SELECT key AS cat_name, COALESCE(NULLIF(value, '')::numeric, 0) AS cat_profit
        FROM jsonb_each_text(_category_profits)
      LOOP
        IF _cat_entry.cat_profit = 0 THEN
          CONTINUE;
        END IF;

        -- the partner's net share of this category on this invoice: sale entries plus earlier reversals (releases excluded)
        SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _cat_net
          FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
         WHERE x->>'invoiceId' = _inv.invoice_number
           AND trim(COALESCE(x->>'category', '')) = trim(_cat_entry.cat_name)
           AND COALESCE((x->>'isRelease')::boolean, false) = false
           AND COALESCE(x->>'id', '') NOT LIKE '%-rel';

        -- the category's profit left on the invoice (the caller already reduced the lines), same grouping as the sale
        SELECT round(COALESCE(SUM(COALESCE(ii.profit, 0)), 0), 8) INTO _cat_after
          FROM public.invoice_items ii
          LEFT JOIN public.products p ON p.id = ii.product_id AND p.user_id = _owner
         WHERE ii.invoice_id = _inv.id
           AND COALESCE(NULLIF(trim(ii.category_snapshot), ''), NULLIF(trim(p.category), ''), 'عام') = trim(_cat_entry.cat_name);
        _cat_before := round(_cat_after + _cat_entry.cat_profit, 8);

        _share_ratio := NULL;
        IF _cat_before <> 0 THEN
          IF _cat_net <> 0 THEN
            _share_ratio := _cat_net / _cat_before;
          END IF;
        ELSE
          -- the category profit passed exactly through 0: reuse the ratio stored by this partner's last reversal of it
          SELECT (h.x->>'shareRatio')::numeric INTO _share_ratio
            FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) WITH ORDINALITY AS h(x, n)
           WHERE h.x->>'invoiceId' = _inv.invoice_number
             AND trim(COALESCE(h.x->>'category', '')) = trim(_cat_entry.cat_name)
             AND h.x ? 'shareRatio'
           ORDER BY h.n DESC
           LIMIT 1;
        END IF;

        IF _share_ratio IS NULL OR _share_ratio <= 0 THEN
          CONTINUE;
        END IF;
        _share_ratio := LEAST(_share_ratio, 1.0);
        _cat_amt := round(_share_ratio * _cat_entry.cat_profit, 8);
        IF _cat_amt <> 0 THEN
          _target_rev := _target_rev + _cat_amt;
          _cat_rev_list := _cat_rev_list || jsonb_build_object('category', _cat_entry.cat_name, 'amount', _cat_amt,
                                                               'shareRatio', round(_share_ratio, 12));
        END IF;
      END LOOP;

      _target_rev := round(_target_rev, 8);
      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

      SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _pending_now
        FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) x
       WHERE x->>'invoiceId' = _inv.invoice_number;

      -- pending first (matches the debt reduction of the refund), the rest from the confirmed balance, no cap (Q-10)
      _pending_reverted := 0;
      IF _pending_now <> 0 AND ((_target_rev > 0 AND _pending_now > 0) OR (_target_rev < 0 AND _pending_now < 0)) THEN
        IF abs(_target_rev) >= abs(_pending_now) THEN
          _pending_reverted := _pending_now;
        ELSE
          _pending_reverted := _target_rev;
        END IF;
      END IF;
      _confirmed_reverted := round(_target_rev - _pending_reverted, 8);

      _updated_details := '[]'::jsonb;
      _pending_scale := CASE WHEN _pending_now <> 0 THEN 1.0 - (_pending_reverted / _pending_now) ELSE 1.0 END;
      FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) LOOP
        IF _item->>'invoiceId' = _inv.invoice_number THEN
          _amt := COALESCE((_item->>'amount')::numeric, 0);
          IF abs(round(_amt * _pending_scale, 8)) > 0.00005 THEN
            _updated_details := _updated_details || jsonb_set(_item, '{amount}', to_jsonb(round(_amt * _pending_scale, 8)));
          END IF;
        ELSE
          _updated_details := _updated_details || _item;
        END IF;
      END LOOP;

      _rev_entries := '[]'::jsonb;
      _idx := 0;
      FOR _rev_item IN SELECT * FROM jsonb_array_elements(_cat_rev_list) LOOP
        _idx := _idx + 1;
        _cat_amt := (_rev_item->>'amount')::numeric;
        _rev_entries := _rev_entries || jsonb_build_array(jsonb_build_object(
          'id', extract(epoch from now())::text || _partner.id::text || '-rev-' || _idx::text,
          'invoiceId', _inv.invoice_number,
          'amount', -_cat_amt,
          'pendingReverted', round(_pending_reverted * (_cat_amt / _target_rev), 8),
          'confirmedReverted', round(_confirmed_reverted * (_cat_amt / _target_rev), 8),
          'category', _rev_item->>'category',
          'shareRatio', (_rev_item->>'shareRatio')::numeric,
          'isReversal', true,
          'createdAt', now()
        ));
      END LOOP;

      UPDATE public.partners SET
        pending_profit = round((SELECT COALESCE(SUM((x->>'amount')::numeric), 0) FROM jsonb_array_elements(_updated_details) x), 8),
        confirmed_profit = round(COALESCE(confirmed_profit, 0) - _confirmed_reverted, 8),
        current_balance = round(COALESCE(current_balance, 0) - _confirmed_reverted, 8),
        total_profit_earned = round(COALESCE(total_profit_earned, 0) - _confirmed_reverted, 8),
        pending_profit_details = _updated_details,
        profit_history = COALESCE(profit_history, '[]'::jsonb) || _rev_entries,
        updated_at = now()
      WHERE id = _partner.id;

      _total_reverted := _total_reverted + _pending_reverted + _confirmed_reverted;
    END LOOP;

    RETURN jsonb_build_object(
      'success', true,
      'invoice_number', _inv.invoice_number,
      'total_reverted', round(_total_reverted, 8)
    );
  END IF;

  -- Full refund (ratio 1) or the ratio path: revert the partner's whole remaining share of the invoice (or the ratio of it)
  FOR _partner IN
    SELECT * FROM public.partners
    WHERE user_id = _owner
      AND (
        profit_history @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
        OR pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
      )
    ORDER BY id
    FOR UPDATE
  LOOP
    _pending_reverted := 0;
    _updated_details := '[]'::jsonb;

    FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) LOOP
      IF _item->>'invoiceId' = _inv.invoice_number THEN
        _amt := COALESCE((_item->>'amount')::numeric, 0);
        IF _full THEN
          _pending_reverted := _pending_reverted + _amt;
        ELSE
          _pending_reverted := _pending_reverted + round(_amt * _ratio, 8);
          IF abs(round(_amt * (1.0 - _ratio), 8)) > 0.00005 THEN
            _updated_details := _updated_details || jsonb_set(_item, '{amount}', to_jsonb(round(_amt * (1.0 - _ratio), 8)));
          END IF;
        END IF;
      ELSE
        _updated_details := _updated_details || _item;
      END IF;
    END LOOP;

    SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _pending_now
      FROM jsonb_array_elements(COALESCE(_partner.pending_profit_details, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number;

    SELECT COALESCE(SUM(COALESCE((x->>'amount')::numeric, 0)), 0) INTO _orig_share
      FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number
       AND COALESCE((x->>'isReversal')::boolean, false) = false
       AND COALESCE((x->>'isRelease')::boolean, false) = false
       AND COALESCE(x->>'id', '') NOT LIKE '%-rel'
       AND COALESCE(x->>'category', '') <> 'تحرير دفعة دين';

    SELECT COALESCE(SUM(-COALESCE((x->>'amount')::numeric, 0)), 0) INTO _already_reverted
      FROM jsonb_array_elements(COALESCE(_partner.profit_history, '[]'::jsonb)) x
     WHERE x->>'invoiceId' = _inv.invoice_number
       AND COALESCE((x->>'isReversal')::boolean, false) = true;

    -- Q-10: no clamp at 0 — a partner who went below zero on this invoice is brought back to exactly 0
    _confirmed_net := round(_orig_share - _pending_now - _already_reverted, 8);
    _confirmed_reverted := CASE WHEN _full THEN _confirmed_net ELSE round(_confirmed_net * _ratio, 8) END;

    IF _pending_reverted <> 0 OR _confirmed_reverted <> 0 THEN
      _revert_record := jsonb_build_object(
        'id', extract(epoch from now())::text || _partner.id::text || '-rev',
        'invoiceId', _inv.invoice_number,
        'amount', -round(_pending_reverted + _confirmed_reverted, 8),
        'pendingReverted', round(_pending_reverted, 8),
        'confirmedReverted', round(_confirmed_reverted, 8),
        'category', 'مرتجع فاتورة',
        'isReversal', true,
        'createdAt', now()
      );

      UPDATE public.partners SET
        pending_profit = round((SELECT COALESCE(SUM((x->>'amount')::numeric), 0) FROM jsonb_array_elements(_updated_details) x), 8),
        confirmed_profit = round(COALESCE(confirmed_profit, 0) - _confirmed_reverted, 8),
        current_balance = round(COALESCE(current_balance, 0) - _confirmed_reverted, 8),
        total_profit_earned = round(COALESCE(total_profit_earned, 0) - _confirmed_reverted, 8),
        pending_profit_details = _updated_details,
        profit_history = COALESCE(profit_history, '[]'::jsonb) || public._split_reversal_by_category(_revert_record, profit_history, _inv.invoice_number),
        updated_at = now()
      WHERE id = _partner.id;

      _total_reverted := _total_reverted + _pending_reverted + _confirmed_reverted;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_number', _inv.invoice_number,
    'total_reverted', round(_total_reverted, 8)
  );
END;
$function$;
