-- Refuse to discard new driver identities or payments.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.restaurant_drivers)
 THEN RAISE EXCEPTION 'Driver identities exist: reconcile and preserve them before rollback'; END IF;
END $$;
DROP TRIGGER zz_restaurant_driver_terms_guard ON public.restaurant_orders;
DROP FUNCTION public.restaurant_driver_terms_guard();
DROP FUNCTION public.restaurant_driver_balance(uuid);
DROP FUNCTION public.restaurant_driver_settle_atomic(uuid,uuid,numeric,text,numeric,uuid,timestamptz,date);
DROP FUNCTION public.restaurant_delivery_terms_atomic(uuid,uuid,text,numeric,text,numeric);
DROP FUNCTION public.restaurant_driver_save_atomic(uuid,text);
DO $patch$
DECLARE src text; old text:='  DELETE FROM public.restaurant_drivers WHERE user_id=v_owner_id;
';
BEGIN
 SELECT pg_get_functiondef('public.reset_user_store_data()'::regprocedure) INTO src;
 IF position(old IN src)=0 THEN RAISE EXCEPTION 'Reset rollback preimage missing'; END IF;
 EXECUTE replace(src,old,'');
END $patch$;
ALTER TABLE public.restaurant_driver_payouts DROP COLUMN driver_id,DROP COLUMN currency,
 DROP COLUMN original_amount,DROP COLUMN exchange_rate,DROP COLUMN shift_id;
ALTER TABLE public.restaurant_orders DROP COLUMN driver_id,DROP COLUMN driver_pay_currency,
 DROP COLUMN driver_pay_original,DROP COLUMN driver_pay_rate;
DROP TABLE public.restaurant_drivers;
GRANT INSERT ON public.restaurant_driver_payouts TO authenticated;
COMMIT;
