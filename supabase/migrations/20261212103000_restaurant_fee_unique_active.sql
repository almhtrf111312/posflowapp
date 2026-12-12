-- POS Flow 1.5.323-w86. Keep the oldest active record for each reserved fee.
-- Restore with supabase/live-snapshots/ROLLBACK_20261212103000_restaurant_fee_unique_active.sql.
-- One atomic statement, including the backup. A new database only needs the index.
do $fees$
declare
  targets uuid[];
  affected integer;
begin
  perform set_config('lock_timeout','4s',true);
  lock table public.products in share row exclusive mode;
  select array_agg(id) into targets from (select id, user_id, barcode, row_number() over(partition by user_id,barcode order by created_at,id) rn from public.products where archived is not true and barcode in ('POSFLOW-RESTAURANT-SERVICE','POSFLOW-RESTAURANT-DELIVERY','POSFLOW-RESTAURANT-TIP')) ranked where rn>1;
  if targets is not null then
    if cardinality(targets) <> 9 or exists (
      select 1 from public.products p where p.id=any(targets) and (
      p.category is distinct from 'خدمات المطعم' or p.item_kind is distinct from 'dish'
      or p.created_at is null or p.created_at not between timestamptz '2026-12-12 01:03:07+00' and timestamptz '2026-12-12 01:03:27+00'
      or p.quantity is distinct from 0 or p.sale_price is distinct from 0 or p.cost_price is distinct from 0
      or exists(select 1 from public.invoice_items where product_id=p.id)
      or exists(select 1 from public.restaurant_order_items where product_id=p.id)
      or exists(select 1 from public.stock_movements where product_id=p.id)
      or exists(select 1 from public.warehouse_stock where product_id=p.id and (quantity<>0 or quantity_bulk<>0))
      or exists(select 1 from public.purchase_invoice_items where product_id=p.id)
      or exists(select 1 from public.product_serials where product_id=p.id)
      or exists(select 1 from public.stock_transfer_items where product_id=p.id)
      or exists(select 1 from public.book_loans where product_id=p.id)
      or exists(select 1 from public.inventory_valuation_adjustments where product_id=p.id)
      or exists(select 1 from public.purchase_return_items where product_id=p.id)
      or exists(select 1 from public.stock_count_items where product_id=p.id)
      or exists(select 1 from public.stock_damages where product_id=p.id)
    )) then raise exception 'Unexpected or referenced fee copies. Review before archiving.'; end if;

    create schema if not exists posflow_recovery;
    revoke all on schema posflow_recovery from public, anon, authenticated;
    create table posflow_recovery.fees_20261212 as
      select id,user_id,barcode,archived,created_at,updated_at from public.products where id=any(targets);
    revoke all on posflow_recovery.fees_20261212 from public, anon, authenticated;
    alter table posflow_recovery.fees_20261212 enable row level security;
    if (select count(*) from posflow_recovery.fees_20261212) <> 9 then raise exception 'Incomplete backup'; end if;

    update public.products set archived=true where id=any(targets) and archived is not true;
    get diagnostics affected = row_count;
    if affected <> 9 then raise exception 'Incomplete archive'; end if;
  end if;
  create unique index if not exists products_active_restaurant_fee_uidx
    on public.products(user_id,barcode)
    where archived is not true and barcode in ('POSFLOW-RESTAURANT-SERVICE','POSFLOW-RESTAURANT-DELIVERY','POSFLOW-RESTAURANT-TIP');
end
$fees$;
