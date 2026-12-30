-- =====================================================================
-- Jari Manis — Pesanan yang sudah dikonfirmasi (lunas) TIDAK bisa dibatalkan
-- dari kasir. Tujuannya mencegah penyalahgunaan kas/cash oleh karyawan.
-- Pembatalan hanya mungkin untuk pesanan yang masih "pending" (belum
-- dibayar / belum dikonfirmasi).
-- =====================================================================

create or replace function public.cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if not public.is_active_admin() then
    return jsonb_build_object('ok', false, 'error', 'Akses ditolak.');
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.');
  end if;
  if v_order.status = 'confirmed' or v_order.status = 'completed' then
    return jsonb_build_object('ok', false, 'error', 'Pesanan yang sudah dikonfirmasi tidak dapat dibatalkan.');
  end if;
  if v_order.status = 'pending' and v_order.expires_at < now() then
    update public.orders set status = 'expired', updated_at = now() where id = v_order.id;
    return jsonb_build_object('ok', false, 'error', 'Pesanan sudah kedaluwarsa.');
  end if;
  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini sudah tidak aktif.');
  end if;
  update public.orders set status = 'cancelled', cancelled_at = now(), updated_at = now()
   where id = v_order.id returning * into v_order;
  return jsonb_build_object('ok', true, 'id', v_order.id, 'order_code', v_order.order_code, 'status', v_order.status, 'cancelled_at', v_order.cancelled_at);
end;
$$;

revoke all on function public.cancel_order(uuid) from public;
grant execute on function public.cancel_order(uuid) to authenticated;
