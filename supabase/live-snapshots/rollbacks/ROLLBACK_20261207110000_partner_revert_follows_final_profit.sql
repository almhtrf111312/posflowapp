-- ROLLBACK of migration 20261207110000_partner_revert_follows_final_profit.sql (Q-10).
-- Restores revert_invoice_partner_profits_atomic as it was before (capped reversal at the partner's current percentage,
-- confirmed part clamped at 0). Code-equal to the live function of 2026-12-07 (live had extra comments only; code hash
-- 3541d8cd4fa668cd3f8e04c9b23e6245, prosrc md5 after this script 3f6e56c6244b15fda61b0a90a82d995c).
-- Reversal entries written by the new version stay in the partners' history (they are real movements of the balances).
-- Run only after confirming the current function is the 110000 version (the guard below checks it).

DO $guard$
DECLARE _h text;
BEGIN
  SELECT md5(string_agg(trim(a.x), E'\n' ORDER BY a.n)) INTO _h
    FROM pg_proc p, regexp_split_to_table(regexp_replace(replace(p.prosrc, E'\r', ''), '--[^\n]*', '', 'g'), E'\n') WITH ORDINALITY AS a(x, n)
   WHERE p.oid = 'public.revert_invoice_partner_profits_atomic(uuid,numeric,jsonb)'::regprocedure AND trim(a.x) <> '';
  IF _h IS DISTINCT FROM 'd912d70c629610daa0c2ba21aa84bf8c' THEN
    RAISE EXCEPTION 'rollback guard: revert_invoice_partner_profits_atomic is not the 110000 version (code hash %)', _h;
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
  _avail_total numeric;
  _target_rev numeric;
  _pending_scale numeric;
  _item jsonb;
  _amt numeric;
  _total_reverted numeric := 0;
  _rem_by_cat jsonb;
  _cat_entry record;
  _cat_share jsonb;
  _pct numeric;
  _cat_amt numeric;
  _orig_cat_profit numeric;
  _cat_rev_list jsonb;
  _rev_item jsonb;
  _scale numeric;
  _idx int;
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
    _rem_by_cat := _category_profits;

    FOR _partner IN
      SELECT * FROM public.partners
      WHERE user_id = _owner
        AND COALESCE(access_all, false) = false
        AND (
          profit_history @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
          OR pending_profit_details @> jsonb_build_array(jsonb_build_object('invoiceId', _inv.invoice_number))
        )
      ORDER BY id
      FOR UPDATE
    LOOP
      _target_rev := 0;
      _cat_rev_list := '[]'::jsonb;

      IF _partner.category_shares IS NOT NULL AND jsonb_typeof(_partner.category_shares) = 'array' THEN
        FOR _cat_entry IN
          SELECT key AS cat_name, COALESCE(NULLIF(value, '')::numeric, 0) AS cat_profit
          FROM jsonb_each_text(_category_profits)
        LOOP
          IF _cat_entry.cat_profit = 0 THEN
            CONTINUE;
          END IF;

          SELECT cs INTO _cat_share
          FROM jsonb_array_elements(_partner.category_shares) cs
          WHERE COALESCE((cs->>'enabled')::boolean, false) = true
            AND trim(COALESCE(cs->>'categoryName', '')) = trim(_cat_entry.cat_name)
          LIMIT 1;

          IF _cat_share IS NOT NULL AND COALESCE((_cat_share->>'percentage')::numeric, 0) > 0 THEN
            _pct := (_cat_share->>'percentage')::numeric;
            _cat_amt := round((_cat_entry.cat_profit * _pct / 100.0), 8);
            IF _cat_amt <> 0 THEN
              _target_rev := _target_rev + _cat_amt;
              _rem_by_cat := jsonb_set(
                _rem_by_cat,
                ARRAY[_cat_entry.cat_name],
                to_jsonb(round(COALESCE((_rem_by_cat->>_cat_entry.cat_name)::numeric, 0) - _cat_amt, 8)),
                true
              );
              _cat_rev_list := _cat_rev_list || jsonb_build_object('category', _cat_entry.cat_name, 'amount', _cat_amt);
            END IF;
          END IF;
        END LOOP;
      END IF;

      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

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

      _confirmed_net := round(_orig_share - _pending_now - _already_reverted, 8);
      _confirmed_net := CASE WHEN _orig_share >= 0 THEN GREATEST(_confirmed_net, 0) ELSE LEAST(_confirmed_net, 0) END;
      _avail_total := round(_pending_now + _confirmed_net, 8);

      IF _orig_share >= 0 AND _target_rev > 0 THEN
        _target_rev := LEAST(_target_rev, GREATEST(_avail_total, 0));
      ELSIF _orig_share < 0 AND _target_rev < 0 THEN
        _target_rev := GREATEST(_target_rev, LEAST(_avail_total, 0));
      END IF;

      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

      _pending_reverted := 0;
      IF _pending_now <> 0 AND ((_target_rev > 0 AND _pending_now > 0) OR (_target_rev < 0 AND _pending_now < 0)) THEN
        IF abs(_target_rev) >= abs(_pending_now) THEN
          _pending_reverted := _pending_now;
        ELSE
          _pending_reverted := round(_target_rev, 8);
        END IF;
      END IF;

      _confirmed_reverted := round(_target_rev - _pending_reverted, 8);
      IF _orig_share >= 0 AND _confirmed_reverted > 0 THEN
        _confirmed_reverted := LEAST(_confirmed_reverted, GREATEST(_confirmed_net, 0));
      ELSIF _orig_share < 0 AND _confirmed_reverted < 0 THEN
        _confirmed_reverted := GREATEST(_confirmed_reverted, LEAST(_confirmed_net, 0));
      END IF;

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

      IF _pending_reverted <> 0 OR _confirmed_reverted <> 0 THEN
        _rev_entries := '[]'::jsonb;
        _scale := CASE WHEN _target_rev <> 0 THEN (_pending_reverted + _confirmed_reverted) / _target_rev ELSE 1.0 END;
        _idx := 0;
        FOR _rev_item IN SELECT * FROM jsonb_array_elements(_cat_rev_list) LOOP
          _idx := _idx + 1;
          _cat_amt := round((_rev_item->>'amount')::numeric * _scale, 8);
          IF _cat_amt <> 0 THEN
            _rev_entries := _rev_entries || jsonb_build_array(jsonb_build_object(
              'id', extract(epoch from now())::text || _partner.id::text || '-rev-' || _idx::text,
              'invoiceId', _inv.invoice_number,
              'amount', -_cat_amt,
              'pendingReverted', round(_pending_reverted * (_cat_amt / NULLIF(_pending_reverted + _confirmed_reverted, 0)), 8),
              'confirmedReverted', round(_confirmed_reverted * (_cat_amt / NULLIF(_pending_reverted + _confirmed_reverted, 0)), 8),
              'category', _rev_item->>'category',
              'isReversal', true,
              'createdAt', now()
            ));
          END IF;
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
      END IF;
    END LOOP;

    FOR _partner IN
      SELECT * FROM public.partners
      WHERE user_id = _owner
        AND COALESCE(access_all, false) = true
        AND COALESCE(share_percentage, 0) > 0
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
        SELECT key AS cat_name, COALESCE(NULLIF(value, '')::numeric, 0) AS rem_profit
        FROM jsonb_each_text(_rem_by_cat)
      LOOP
        _orig_cat_profit := COALESCE((_category_profits->>_cat_entry.cat_name)::numeric, 0);
        IF (_orig_cat_profit > 0 AND _cat_entry.rem_profit > 0)
           OR (_orig_cat_profit < 0 AND _cat_entry.rem_profit < 0) THEN
          _cat_amt := round((_cat_entry.rem_profit * _partner.share_percentage / 100.0), 8);
          IF _cat_amt <> 0 THEN
            _target_rev := _target_rev + _cat_amt;
            _cat_rev_list := _cat_rev_list || jsonb_build_object('category', _cat_entry.cat_name, 'amount', _cat_amt);
          END IF;
        END IF;
      END LOOP;

      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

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

      _confirmed_net := round(_orig_share - _pending_now - _already_reverted, 8);
      _confirmed_net := CASE WHEN _orig_share >= 0 THEN GREATEST(_confirmed_net, 0) ELSE LEAST(_confirmed_net, 0) END;
      _avail_total := round(_pending_now + _confirmed_net, 8);

      IF _orig_share >= 0 AND _target_rev > 0 THEN
        _target_rev := LEAST(_target_rev, GREATEST(_avail_total, 0));
      ELSIF _orig_share < 0 AND _target_rev < 0 THEN
        _target_rev := GREATEST(_target_rev, LEAST(_avail_total, 0));
      END IF;

      IF _target_rev = 0 THEN
        CONTINUE;
      END IF;

      _pending_reverted := 0;
      IF _pending_now <> 0 AND ((_target_rev > 0 AND _pending_now > 0) OR (_target_rev < 0 AND _pending_now < 0)) THEN
        IF abs(_target_rev) >= abs(_pending_now) THEN
          _pending_reverted := _pending_now;
        ELSE
          _pending_reverted := round(_target_rev, 8);
        END IF;
      END IF;

      _confirmed_reverted := round(_target_rev - _pending_reverted, 8);
      IF _orig_share >= 0 AND _confirmed_reverted > 0 THEN
        _confirmed_reverted := LEAST(_confirmed_reverted, GREATEST(_confirmed_net, 0));
      ELSIF _orig_share < 0 AND _confirmed_reverted < 0 THEN
        _confirmed_reverted := GREATEST(_confirmed_reverted, LEAST(_confirmed_net, 0));
      END IF;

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

      IF _pending_reverted <> 0 OR _confirmed_reverted <> 0 THEN
        _rev_entries := '[]'::jsonb;
        _scale := CASE WHEN _target_rev <> 0 THEN (_pending_reverted + _confirmed_reverted) / _target_rev ELSE 1.0 END;
        _idx := 0;
        FOR _rev_item IN SELECT * FROM jsonb_array_elements(_cat_rev_list) LOOP
          _idx := _idx + 1;
          _cat_amt := round((_rev_item->>'amount')::numeric * _scale, 8);
          IF _cat_amt <> 0 THEN
            _rev_entries := _rev_entries || jsonb_build_array(jsonb_build_object(
              'id', extract(epoch from now())::text || _partner.id::text || '-rev-' || _idx::text,
              'invoiceId', _inv.invoice_number,
              'amount', -_cat_amt,
              'pendingReverted', round(_pending_reverted * (_cat_amt / NULLIF(_pending_reverted + _confirmed_reverted, 0)), 8),
              'confirmedReverted', round(_confirmed_reverted * (_cat_amt / NULLIF(_pending_reverted + _confirmed_reverted, 0)), 8),
              'category', _rev_item->>'category',
              'isReversal', true,
              'createdAt', now()
            ));
          END IF;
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
      END IF;
    END LOOP;

    RETURN jsonb_build_object(
      'success', true,
      'invoice_number', _inv.invoice_number,
      'total_reverted', round(_total_reverted, 8)
    );
  END IF;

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

    _confirmed_net := round(_orig_share - _pending_now - _already_reverted, 8);
    _confirmed_net := CASE WHEN _orig_share >= 0 THEN GREATEST(_confirmed_net, 0) ELSE LEAST(_confirmed_net, 0) END;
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
$function$
;
