-- Run only to roll back the restaurant fee cleanup. Keeps recovery metadata.
do $undo$
declare affected integer;
begin
  perform set_config('lock_timeout','4s',true);
  lock table public.products in share row exclusive mode;
  drop index if exists public.products_active_restaurant_fee_uidx;
  if to_regclass('posflow_recovery.fees_20261212') is not null then
    update public.products p set archived=b.archived from posflow_recovery.fees_20261212 b
      where p.id=b.id and p.user_id=b.user_id and p.barcode=b.barcode and p.created_at=b.created_at and p.archived is true;
    get diagnostics affected = row_count;
    if affected <> 9 then raise exception 'Unexpected row count, undo cancelled'; end if;
  end if;
end
$undo$;
