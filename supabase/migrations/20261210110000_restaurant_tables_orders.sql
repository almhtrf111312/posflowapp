-- Restaurant mode 1.2 (owner 2026-12-10, docs/HANDOFF.md R-4..R-9): shared tables and orders for every device of the store.
-- An order is NOT an invoice: it moves no money and no stock. It is paid later by the existing POS checkout (atomic sale);
-- the order then points to that sale (sale_operation_id = invoices.operation_id) and becomes 'paid'.
--   restaurant_tables       the owner's tables (R-8). Only the owner adds, renames or archives them; every member reads them.
--   restaurant_orders       a table order, a takeaway or a delivery order (R-9). Several open orders may share one table
--                           (two waiters offline never conflict); a table is busy while it has an open order.
--   restaurant_order_items  one row per added item (append only, two devices never overwrite each other); an item is
--                           cancelled by status, never deleted or edited (R-7: anyone may cancel).
-- Store isolation = products: user_id = get_owner_id(auth.uid()). Ids may be made by the device (offline, idempotent insert).
-- Nothing is ever hard-deleted by the app (no DELETE grant); paid and cancelled orders are final.
-- Also: a deliberate store reset (reset_user_store_data) clears these tables too; the owner purge already covers any table
-- with a user_id column. No existing function, table or money rule changes otherwise.
-- Rollback: supabase/live-snapshots/ROLLBACK_20261210110000_restaurant_tables_orders.sql

CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  sort_order integer NOT NULL DEFAULT 0,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_tables_active_name_uq
  ON public.restaurant_tables (user_id, lower(btrim(name))) WHERE NOT archived;

CREATE TABLE IF NOT EXISTS public.restaurant_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  order_type text NOT NULL CHECK (order_type IN ('table', 'takeaway', 'delivery')),
  table_id uuid REFERENCES public.restaurant_tables(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'sent', 'paid', 'cancelled')),
  customer_name text,
  customer_phone text,
  delivery_address text,
  driver_name text,
  notes text,
  opened_by uuid,
  opened_by_name text,
  sale_operation_id text,
  invoice_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  paid_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  CONSTRAINT restaurant_orders_table_ck CHECK ((order_type = 'table') = (table_id IS NOT NULL)),
  CONSTRAINT restaurant_orders_sent_ck CHECK (status <> 'sent' OR order_type = 'delivery')
);
CREATE INDEX IF NOT EXISTS restaurant_orders_owner_status_idx ON public.restaurant_orders (user_id, status);
CREATE INDEX IF NOT EXISTS restaurant_orders_open_table_idx ON public.restaurant_orders (table_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS restaurant_orders_sale_op_idx ON public.restaurant_orders (sale_operation_id) WHERE sale_operation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.restaurant_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.restaurant_orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  product_id uuid,
  product_name text NOT NULL CHECK (length(btrim(product_name)) > 0),
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  quantity numeric NOT NULL CHECK (quantity > 0),
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  added_by uuid,
  added_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text
);
CREATE INDEX IF NOT EXISTS restaurant_order_items_order_idx ON public.restaurant_order_items (order_id);
CREATE INDEX IF NOT EXISTS restaurant_order_items_owner_idx ON public.restaurant_order_items (user_id);

-- Guards (BEFORE triggers). They run for every writer, so a device cannot bend the rules with a direct write.
CREATE OR REPLACE FUNCTION public.restaurant_tables_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.user_id := COALESCE(NEW.user_id, public.get_owner_id(auth.uid()));
    NEW.name := btrim(NEW.name);
    NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id THEN RAISE EXCEPTION 'لا يمكن نقل الطاولة' USING ERRCODE = '42501'; END IF;
  NEW.name := btrim(NEW.name);
  NEW.created_at := OLD.created_at; NEW.updated_at := now();
  IF NEW.archived AND NOT OLD.archived AND EXISTS (
       SELECT 1 FROM public.restaurant_orders o WHERE o.table_id = OLD.id AND o.status = 'open') THEN
    RAISE EXCEPTION 'الطاولة مشغولة بطلب مفتوح: ادفعه أو ألغه قبل حذف الطاولة' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.restaurant_orders_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _inv text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.user_id := COALESCE(NEW.user_id, public.get_owner_id(auth.uid()));
    IF NEW.status <> 'open' THEN RAISE EXCEPTION 'الطلب الجديد يبدأ مفتوحاً' USING ERRCODE = '23514'; END IF;
    IF NEW.table_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.restaurant_tables t WHERE t.id = NEW.table_id AND t.user_id = NEW.user_id AND NOT t.archived) THEN
      RAISE EXCEPTION 'الطاولة غير موجودة' USING ERRCODE = '23503';
    END IF;
    NEW.opened_by := COALESCE(auth.uid(), NEW.opened_by);
    NEW.sale_operation_id := NULL; NEW.invoice_number := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    NEW.sent_at := NULL; NEW.paid_at := NULL; NEW.cancelled_at := NULL; NEW.cancelled_by := NULL;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'الطلب مغلق (%) ولا يمكن تعديله', OLD.status USING ERRCODE = '23514';
  END IF;
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.order_type <> OLD.order_type
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'لا يمكن تغيير نوع الطلب أو صاحبه' USING ERRCODE = '42501';
  END IF;
  IF NEW.table_id IS DISTINCT FROM OLD.table_id THEN
    IF OLD.status <> 'open' OR NOT EXISTS (
         SELECT 1 FROM public.restaurant_tables t WHERE t.id = NEW.table_id AND t.user_id = OLD.user_id AND NOT t.archived) THEN
      RAISE EXCEPTION 'لا يمكن نقل الطلب إلى هذه الطاولة' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.updated_at := now();
  NEW.invoice_number := OLD.invoice_number;
  NEW.paid_at := OLD.paid_at; NEW.cancelled_at := OLD.cancelled_at; NEW.cancelled_by := OLD.cancelled_by;
  NEW.sent_at := OLD.sent_at;

  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NEW.status = 'open' THEN
    RAISE EXCEPTION 'لا يمكن إعادة فتح طلب خرج مع السائق' USING ERRCODE = '23514';
  ELSIF NEW.status = 'sent' THEN
    NEW.sent_at := now();
  ELSIF NEW.status = 'cancelled' THEN
    NEW.cancelled_at := now(); NEW.cancelled_by := auth.uid();
  ELSIF NEW.status = 'paid' THEN
    -- Paid only by a real sale of this store (the POS checkout made it with this operation id).
    SELECT i.invoice_number INTO _inv FROM public.invoices i
     WHERE i.user_id = OLD.user_id AND i.operation_id = NEW.sale_operation_id LIMIT 1;
    IF NEW.sale_operation_id IS NULL OR _inv IS NULL THEN
      RAISE EXCEPTION 'لا توجد فاتورة بيع لهذا الطلب بعد' USING ERRCODE = '23514';
    END IF;
    NEW.invoice_number := _inv; NEW.paid_at := now();
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.restaurant_order_items_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _order public.restaurant_orders%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO _order FROM public.restaurant_orders WHERE id = NEW.order_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = '23503'; END IF;
    IF _order.status <> 'open' THEN
      RAISE EXCEPTION 'لا يمكن إضافة صنف لطلب %', _order.status USING ERRCODE = '23514';
    END IF;
    NEW.user_id := _order.user_id;
    IF NEW.status <> 'active' THEN RAISE EXCEPTION 'الصنف الجديد يبدأ فعّالاً' USING ERRCODE = '23514'; END IF;
    NEW.added_by := COALESCE(auth.uid(), NEW.added_by);
    NEW.created_at := now(); NEW.cancelled_at := NULL; NEW.cancelled_by := NULL;
    RETURN NEW;
  END IF;

  SELECT * INTO _order FROM public.restaurant_orders WHERE id = OLD.order_id;
  IF _order.status NOT IN ('open', 'sent') THEN
    RAISE EXCEPTION 'الطلب مغلق (%) ولا يمكن تعديل أصنافه', _order.status USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'cancelled' THEN RAISE EXCEPTION 'الصنف ملغى مسبقاً' USING ERRCODE = '23514'; END IF;
  IF NEW.status <> 'cancelled'
     OR NEW.id <> OLD.id OR NEW.order_id <> OLD.order_id OR NEW.user_id <> OLD.user_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.product_name <> OLD.product_name
     OR NEW.unit_price <> OLD.unit_price OR NEW.quantity <> OLD.quantity OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.added_by IS DISTINCT FROM OLD.added_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'الصنف لا يُعدَّل: ألغه وأضف صنفاً جديداً' USING ERRCODE = '23514';
  END IF;
  NEW.cancelled_at := now(); NEW.cancelled_by := auth.uid();
  RETURN NEW;
END $function$;

REVOKE EXECUTE ON FUNCTION public.restaurant_tables_guard() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.restaurant_orders_guard() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.restaurant_order_items_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS restaurant_tables_guard ON public.restaurant_tables;
CREATE TRIGGER restaurant_tables_guard BEFORE INSERT OR UPDATE ON public.restaurant_tables
  FOR EACH ROW EXECUTE FUNCTION public.restaurant_tables_guard();
DROP TRIGGER IF EXISTS restaurant_orders_guard ON public.restaurant_orders;
CREATE TRIGGER restaurant_orders_guard BEFORE INSERT OR UPDATE ON public.restaurant_orders
  FOR EACH ROW EXECUTE FUNCTION public.restaurant_orders_guard();
DROP TRIGGER IF EXISTS restaurant_order_items_guard ON public.restaurant_order_items;
CREATE TRIGGER restaurant_order_items_guard BEFORE INSERT OR UPDATE ON public.restaurant_order_items
  FOR EACH ROW EXECUTE FUNCTION public.restaurant_order_items_guard();

-- Row level security: one store sees only its own rows; only the owner manages tables.
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Store members read restaurant tables" ON public.restaurant_tables;
CREATE POLICY "Store members read restaurant tables" ON public.restaurant_tables FOR SELECT
  USING (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Owner adds restaurant tables" ON public.restaurant_tables;
CREATE POLICY "Owner adds restaurant tables" ON public.restaurant_tables FOR INSERT
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.get_owner_id((SELECT auth.uid())) = (SELECT auth.uid()));
DROP POLICY IF EXISTS "Owner edits restaurant tables" ON public.restaurant_tables;
CREATE POLICY "Owner edits restaurant tables" ON public.restaurant_tables FOR UPDATE
  USING (user_id = (SELECT auth.uid()) AND public.get_owner_id((SELECT auth.uid())) = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Store members read restaurant orders" ON public.restaurant_orders;
CREATE POLICY "Store members read restaurant orders" ON public.restaurant_orders FOR SELECT
  USING (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Store members add restaurant orders" ON public.restaurant_orders;
CREATE POLICY "Store members add restaurant orders" ON public.restaurant_orders FOR INSERT
  WITH CHECK (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Store members update restaurant orders" ON public.restaurant_orders;
CREATE POLICY "Store members update restaurant orders" ON public.restaurant_orders FOR UPDATE
  USING (user_id = public.get_owner_id((SELECT auth.uid())))
  WITH CHECK (user_id = public.get_owner_id((SELECT auth.uid())));

DROP POLICY IF EXISTS "Store members read restaurant order items" ON public.restaurant_order_items;
CREATE POLICY "Store members read restaurant order items" ON public.restaurant_order_items FOR SELECT
  USING (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Store members add restaurant order items" ON public.restaurant_order_items;
CREATE POLICY "Store members add restaurant order items" ON public.restaurant_order_items FOR INSERT
  WITH CHECK (user_id = public.get_owner_id((SELECT auth.uid())));
DROP POLICY IF EXISTS "Store members update restaurant order items" ON public.restaurant_order_items;
CREATE POLICY "Store members update restaurant order items" ON public.restaurant_order_items FOR UPDATE
  USING (user_id = public.get_owner_id((SELECT auth.uid())))
  WITH CHECK (user_id = public.get_owner_id((SELECT auth.uid())));

REVOKE ALL ON public.restaurant_tables, public.restaurant_orders, public.restaurant_order_items FROM anon;
REVOKE DELETE, TRUNCATE ON public.restaurant_tables, public.restaurant_orders, public.restaurant_order_items FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.restaurant_tables, public.restaurant_orders, public.restaurant_order_items TO authenticated;

-- Live screens on every device of the store (filtered by user_id on the client, like the other tables).
DO $rt$
DECLARE _t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH _t IN ARRAY ARRAY['restaurant_tables', 'restaurant_orders', 'restaurant_order_items'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = _t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', _t);
      END IF;
    END LOOP;
  END IF;
END $rt$;

-- A deliberate store reset also clears the restaurant tables and orders (else tables would look busy after a reset).
DO $patch$
DECLARE _src text; _n int;
  _old text := $o$  DELETE FROM public.products WHERE user_id = v_owner_id;$o$;
  _new text := $n$  DELETE FROM public.restaurant_order_items WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_orders WHERE user_id = v_owner_id;
  DELETE FROM public.restaurant_tables WHERE user_id = v_owner_id;
  DELETE FROM public.products WHERE user_id = v_owner_id;$n$;
BEGIN
  SELECT replace(pg_get_functiondef('public.reset_user_store_data()'::regprocedure), E'\r', '') INTO _src;
  IF position('DELETE FROM public.restaurant_orders' IN _src) > 0 THEN RETURN; END IF;
  _n := (length(_src) - length(replace(_src, _old, ''))) / length(_old);
  IF _n <> 1 THEN RAISE EXCEPTION 'reset patch: target found % times (expected 1)', _n; END IF;
  EXECUTE replace(_src, _old, _new);
END $patch$;
