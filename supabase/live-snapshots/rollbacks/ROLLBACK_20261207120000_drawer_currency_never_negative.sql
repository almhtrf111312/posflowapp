-- ROLLBACK of migration 20261207120000_drawer_currency_never_negative.sql (Q-8, D-44).
-- Removes the drawer-currency guard: cash-outs are again accepted whatever the drawer holds in that currency.
-- Recorded movements are not touched.
DROP TRIGGER IF EXISTS b_guard_drawer_currency ON public.shift_transactions;
DROP FUNCTION IF EXISTS public.guard_drawer_currency_not_negative();
DROP FUNCTION IF EXISTS public._drawer_currency_balance(uuid, text);
