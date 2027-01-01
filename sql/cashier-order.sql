-- =====================================================================
-- Jari Manis — Kasir Order (pesanan langsung di kasir / walk-in)
-- Pesanan yang dibuat kasir langsung berstatus confirmed + paid (tanpa
-- konfirmasi ulang), tidak terikat jam buka order online, dan hanya
-- menerima pembayaran Tunai (cash) atau QRIS.
-- Jalankan: supabase db query --remote --file sql/cashier-order.sql --yes
-- =====================================================================

create or replace function public.create_cashier_order(
  p_customer_name text,
  p_service_type text,
  p_table_number text,
  p_notes text,
  p_payment_method text,
  p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := coalesce(nullif(btrim(coalesce(p_customer_name, '')), ''), 'Tamu');
  v_table text := nullif(btrim(coalesce(p_table_number, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_item jsonb;
  v_pid uuid;
  v_qty integer;
  v_prod public.products%rowtype;
  v_subtotal numeric(12,2) := 0;
  v_count integer := 0;
  v_used integer[];
  v_code integer;
  v_order public.orders%rowtype;
  v_items jsonb;
  v_key text;
  v_qty_map jsonb := '{}'::jsonb;
  v_existing integer;
begin
  if not public.is_active_admin() then raise exception 'Akses ditolak.'; end if;
  if char_length(v_name) > 60 then
    raise exception 'Nama pemesan maksimal 60 karakter.';
  end if;
  if p_service_type is null or p_service_type not in ('dine_in', 'take_away') then
    raise exception 'Jenis layanan tidak valid.';
  end if;
  if p_service_type = 'dine_in' and (v_table is null or char_length(v_table) > 10) then
    raise exception 'Nomor meja wajib diisi untuk dine-in.';
  end if;
  if p_service_type = 'take_away' then v_table := null; end if;
  if v_notes is not null and char_length(v_notes) > 300 then
    raise exception 'Catatan maksimal 300 karakter.';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'qris') then
    raise exception 'Pembayaran Kasir Order hanya Tunai atau QRIS.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pesanan masih kosong.';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Terlalu banyak item dalam satu pesanan.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    begin
      v_pid := (v_item->>'product_id')::uuid;
      v_qty := (v_item->>'qty')::integer;
    exception when others then
      raise exception 'Format item pesanan tidak valid.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 99 then
      raise exception 'Jumlah item tidak valid.';
    end if;
    v_key := v_pid::text;
    v_existing := coalesce((v_qty_map->>v_key)::integer, 0) + v_qty;
    if v_existing > 99 then raise exception 'Jumlah item maksimal 99 per menu.'; end if;
    v_qty_map := jsonb_set(v_qty_map, array[v_key], to_jsonb(v_existing));
  end loop;

  -- Kode antrean JM-XXX: pakai ulang nomor terkecil yang tidak dipakai pesanan aktif.
  perform pg_advisory_xact_lock(778899);
  update public.orders set status = 'expired', updated_at = now()
   where status = 'pending' and expires_at < now();
  select coalesce(array_agg(queue_no), '{}'::integer[]) into v_used
    from public.orders
   where (status = 'pending' and expires_at > now())
      or (status = 'confirmed' and confirmed_at > now() - interval '1 hour');
  select n into v_code from generate_series(1, 999) n
   where not (n = any(v_used)) order by n limit 1;
  if v_code is null then
    raise exception 'Antrean pesanan sedang penuh, silakan coba beberapa saat lagi.';
  end if;

  insert into public.orders(order_code, queue_no, customer_name, service_type, table_number, notes,
                            payment_method, status, payment_status, subtotal, total,
                            paid_at, confirmed_at, confirmed_by)
  values ('JM-' || lpad(v_code::text, 3, '0'), v_code, v_name, p_service_type, v_table, v_notes,
          p_payment_method, 'confirmed', 'paid', 0, 0,
          now(), now(), auth.uid())
  returning * into v_order;

  for v_key, v_qty in select key, value::integer from jsonb_each_text(v_qty_map) loop
    select * into v_prod from public.products
     where id = v_key::uuid and is_published = true and is_available = true;
    if not found then
      raise exception 'Ada menu yang tidak tersedia atau sudah habis. Silakan perbarui pesanan.';
    end if;
    insert into public.order_items(order_id, product_id, product_name, unit_price, qty, line_total)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_subtotal := v_subtotal + v_prod.price * v_qty;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then
    raise exception 'Pesanan masih kosong.';
  end if;

  update public.orders
     set subtotal = v_subtotal, total = v_subtotal, updated_at = now()
   where id = v_order.id returning * into v_order;

  select coalesce(jsonb_agg(jsonb_build_object(
           'product_name', oi.product_name, 'unit_price', oi.unit_price,
           'qty', oi.qty, 'line_total', oi.line_total
         ) order by oi.created_at, oi.id), '[]'::jsonb)
    into v_items
    from public.order_items oi where oi.order_id = v_order.id;

  -- Bentuk hasil sama dengan confirm_order agar struk 2 rangkap bisa langsung dicetak.
  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'queue_no', v_order.queue_no,
    'customer_name', v_order.customer_name, 'service_type', v_order.service_type,
    'table_number', v_order.table_number, 'notes', v_order.notes,
    'payment_method', v_order.payment_method, 'payment_status', v_order.payment_status,
    'status', v_order.status, 'subtotal', v_order.subtotal, 'total', v_order.total,
    'created_at', v_order.created_at, 'confirmed_at', v_order.confirmed_at,
    'items', v_items
  );
end;
$$;

revoke all on function public.create_cashier_order(text, text, text, text, text, jsonb) from public;
grant execute on function public.create_cashier_order(text, text, text, text, text, jsonb) to authenticated;
