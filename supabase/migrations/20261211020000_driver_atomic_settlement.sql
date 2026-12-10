-- Extends the already applied restaurant_driver_pay foundation.
-- Driver cost follows the existing expense-on-payment rule (D-60).
-- Merely recording an amount owed does not create an expense or a drawer movement.
BEGIN;
CREATE TABLE public.restaurant_drivers (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 UNIQUE(user_id,name),
 UNIQUE(user_id,id)
);
ALTER TABLE public.restaurant_drivers ENABLE ROW LEVEL SECURITY;
CREATE POLICY driver_members_read ON public.restaurant_drivers FOR SELECT TO authenticated
 USING(user_id=public.get_owner_id(auth.uid()));
REVOKE ALL ON public.restaurant_drivers FROM anon,authenticated;
GRANT SELECT ON public.restaurant_drivers TO authenticated;
ALTER TABLE public.restaurant_orders
 ADD COLUMN driver_id uuid REFERENCES public.restaurant_drivers(id),
 ADD COLUMN driver_pay_currency text,
 ADD COLUMN driver_pay_original numeric(20,8),
 ADD COLUMN driver_pay_rate numeric(20,8);
ALTER TABLE public.restaurant_driver_payouts
 ADD COLUMN driver_id uuid REFERENCES public.restaurant_drivers(id),
 ADD COLUMN currency text,
 ADD COLUMN original_amount numeric(20,8),
 ADD COLUMN exchange_rate numeric(20,8),
 ADD COLUMN shift_id uuid;
CREATE INDEX driver_orders_balance_idx ON public.restaurant_orders(user_id,driver_id,driver_pay_currency) WHERE status='paid';

CREATE FUNCTION public.restaurant_driver_save_atomic(_id uuid,_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o uuid:=public.get_owner_id(auth.uid()); existing restaurant_drivers%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR o IS DISTINCT FROM auth.uid() OR NOT EXISTS(SELECT 1 FROM stores WHERE user_id=o AND store_type='restaurant')
 THEN RAISE EXCEPTION 'Restaurant owner required'; END IF;
 SELECT * INTO existing FROM restaurant_drivers WHERE id=_id;
 IF FOUND THEN
  IF existing.user_id<>o OR existing.name<>btrim(_name) THEN RAISE EXCEPTION 'Conflicting driver replay'; END IF;
  RETURN _id;
 END IF;
 INSERT INTO restaurant_drivers(id,user_id,name) VALUES(_id,o,btrim(_name));
 RETURN _id;
END $$;

CREATE FUNCTION public.restaurant_delivery_terms_atomic(_order uuid,_driver uuid,_mode text,_units numeric,_currency text,_rate numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o uuid:=public.get_owner_id(auth.uid()); driver restaurant_drivers%ROWTYPE;
 units numeric:=round(_units,8); ccy text:=upper(btrim(_currency));
BEGIN
 IF auth.uid() IS NULL OR o IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Owner required'; END IF;
 IF _mode IS NULL OR _mode NOT IN ('store','now','weekly') OR units IS NULL OR NOT(units>=0 AND units<1000000000)
 OR _rate IS NULL OR NOT(_rate>0 AND _rate<1000000000) OR ccy IS NULL OR ccy=''
 OR (ccy='USD' AND _rate<>1) OR (_mode='store' AND units<>0)
 THEN RAISE EXCEPTION 'Invalid delivery terms'; END IF;
 SELECT * INTO driver FROM restaurant_drivers WHERE id=_driver AND user_id=o FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown driver'; END IF;
 UPDATE restaurant_orders SET driver_id=_driver,driver_name=driver.name,driver_pay_mode=_mode,
 driver_pay_original=units,driver_pay_currency=ccy,driver_pay_rate=_rate,driver_pay_usd=round(units/_rate,8)
 WHERE id=_order AND user_id=o AND order_type='delivery' AND status IN ('open','sent');
 IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM restaurant_orders WHERE id=_order AND user_id=o AND status='paid'
  AND driver_id=_driver AND driver_pay_mode=_mode AND driver_pay_original=units
  AND driver_pay_currency=ccy AND driver_pay_rate=_rate) THEN RETURN _order; END IF;
  RAISE EXCEPTION 'Editable delivery required';
 END IF;
 RETURN _order;
END $$;

CREATE FUNCTION public.restaurant_driver_settle_atomic(_id uuid,_driver uuid,_units numeric,_currency text,_rate numeric,_shift uuid,_occurred_at timestamptz DEFAULT NULL,_date date DEFAULT CURRENT_DATE)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o uuid:=public.get_owner_id(auth.uid()); driver restaurant_drivers%ROWTYPE;
 payout restaurant_driver_payouts%ROWTYPE; balance numeric; units numeric:=round(_units,8);
 ccy text:=upper(btrim(_currency)); amount numeric; expense jsonb;
BEGIN
 IF auth.uid() IS NULL OR o IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Owner required'; END IF;
 IF units IS NULL OR NOT(units>0 AND units<1000000000) OR _rate IS NULL OR NOT(_rate>0 AND _rate<1000000000)
 OR ccy IS NULL OR ccy='' OR (ccy='USD' AND _rate<>1) THEN RAISE EXCEPTION 'Invalid driver settlement'; END IF;
 SELECT * INTO driver FROM restaurant_drivers WHERE id=_driver AND user_id=o FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown driver'; END IF;
 SELECT * INTO payout FROM restaurant_driver_payouts WHERE id=_id;
 IF FOUND THEN
  IF payout.user_id IS DISTINCT FROM o OR payout.driver_id IS DISTINCT FROM _driver OR payout.original_amount IS DISTINCT FROM units OR payout.currency IS DISTINCT FROM ccy
  OR payout.exchange_rate IS DISTINCT FROM _rate OR payout.shift_id IS DISTINCT FROM _shift THEN RAISE EXCEPTION 'Conflicting payout replay'; END IF;
  RETURN _id;
 END IF;
 SELECT coalesce(sum(driver_pay_original),0) INTO balance FROM restaurant_orders
 WHERE user_id=o AND driver_id=_driver AND status='paid' AND driver_pay_mode IN ('now','weekly') AND driver_pay_currency=ccy;
 SELECT balance-coalesce(sum(p.original_amount),0) INTO balance FROM restaurant_driver_payouts p JOIN expenses e ON e.id=p.expense_id
 WHERE p.user_id=o AND p.driver_id=_driver AND p.currency=ccy AND NOT coalesce(e.is_reversed,false);
 IF units>balance THEN RAISE EXCEPTION 'Settlement exceeds driver balance'; END IF;
 IF _shift IS NULL THEN RAISE EXCEPTION 'Drawer required'; END IF;
 PERFORM public._begin_operation_time(o,_occurred_at,_shift);
 amount:=round(units/_rate,8);
 expense:=public.add_expense_atomic(_id::text,'transport',amount,'Driver wage',_date,
 'Driver '||driver.name,_shift,'drawer',ccy,units,_rate,_occurred_at);
 INSERT INTO restaurant_driver_payouts(id,user_id,driver_name,amount_usd,expense_id,driver_id,currency,original_amount,exchange_rate,shift_id)
 VALUES(_id,o,driver.name,amount,(expense->>'id')::uuid,_driver,ccy,units,_rate,_shift);
 RETURN _id;
END $$;
-- Public clients settle through the locked RPC. Legacy direct payout writes are closed.
REVOKE INSERT ON public.restaurant_driver_payouts FROM authenticated;
REVOKE ALL ON FUNCTION public.restaurant_driver_save_atomic(uuid,text),
 public.restaurant_delivery_terms_atomic(uuid,uuid,text,numeric,text,numeric),
 public.restaurant_driver_settle_atomic(uuid,uuid,numeric,text,numeric,uuid,timestamptz,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restaurant_driver_save_atomic(uuid,text),
 public.restaurant_delivery_terms_atomic(uuid,uuid,text,numeric,text,numeric),
 public.restaurant_driver_settle_atomic(uuid,uuid,numeric,text,numeric,uuid,timestamptz,date) TO authenticated;
DO $patch$
DECLARE src text; old text:='  DELETE FROM public.restaurant_tables WHERE user_id = v_owner_id;';
BEGIN
 SELECT pg_get_functiondef('public.reset_user_store_data()'::regprocedure) INTO src;
 IF position(old IN src)=0 THEN RAISE EXCEPTION 'Reset preimage missing'; END IF;
 EXECUTE replace(src,old,'  DELETE FROM public.restaurant_drivers WHERE user_id=v_owner_id;
'||old);
END $patch$;

CREATE FUNCTION public.restaurant_driver_balance(_driver uuid)
RETURNS TABLE(currency text,amount numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o uuid:=public.get_owner_id(auth.uid());
BEGIN
 IF auth.uid() IS NULL OR o IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Owner required'; END IF;
 RETURN QUERY SELECT lines.currency,round(sum(lines.amount),8) FROM (
 SELECT orders.driver_pay_currency currency,orders.driver_pay_original amount FROM restaurant_orders orders
 WHERE orders.user_id=o AND orders.driver_id=_driver AND orders.status='paid' AND orders.driver_pay_mode IN ('now','weekly')
 UNION ALL
 SELECT payouts.currency,-payouts.original_amount FROM restaurant_driver_payouts payouts JOIN expenses e ON e.id=payouts.expense_id
 WHERE payouts.user_id=o AND payouts.driver_id=_driver AND NOT coalesce(e.is_reversed,false)
 ) lines GROUP BY lines.currency;
END $$;
REVOKE ALL ON FUNCTION public.restaurant_driver_balance(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restaurant_driver_balance(uuid) TO authenticated;

CREATE FUNCTION public.restaurant_driver_terms_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.driver_id,NEW.driver_name,NEW.driver_pay_mode,NEW.driver_pay_original,NEW.driver_pay_currency,NEW.driver_pay_rate,NEW.driver_pay_usd)
 IS NOT DISTINCT FROM (OLD.driver_id,OLD.driver_name,OLD.driver_pay_mode,OLD.driver_pay_original,OLD.driver_pay_currency,OLD.driver_pay_rate,OLD.driver_pay_usd)
 THEN RETURN NEW; END IF;
 IF NEW.driver_id IS NOT NULL THEN
  IF auth.uid() IS DISTINCT FROM public.get_owner_id(auth.uid()) THEN RAISE EXCEPTION 'Owner required for driver pay'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.restaurant_drivers d WHERE d.id=NEW.driver_id AND d.user_id=NEW.user_id AND d.name=NEW.driver_name)
  OR NEW.driver_pay_currency IS NULL OR NEW.driver_pay_rate IS NULL OR NEW.driver_pay_original IS NULL
  OR NOT(NEW.driver_pay_rate>0 AND NEW.driver_pay_rate<1000000000)
  OR NOT(NEW.driver_pay_original>=0 AND NEW.driver_pay_original<1000000000)
  OR NEW.driver_pay_usd IS DISTINCT FROM round(NEW.driver_pay_original/NEW.driver_pay_rate,8)
  THEN RAISE EXCEPTION 'Invalid driver identity or terms'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.restaurant_driver_terms_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_restaurant_driver_terms_guard BEFORE INSERT OR UPDATE ON public.restaurant_orders
 FOR EACH ROW EXECUTE FUNCTION public.restaurant_driver_terms_guard();
COMMIT;
