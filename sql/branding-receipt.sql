-- =====================================================================
-- Jari Manis — Pengaturan branding (logo, foto hero, foto suasana),
-- durasi timer pembayaran, ukuran kertas nota & tampilan nota.
-- =====================================================================

alter table public.restaurant_settings
  add column if not exists logo_path text,
  add column if not exists hero_image_path text,
  add column if not exists visit_image_path text,
  add column if not exists payment_timer_minutes integer not null default 60,
  add column if not exists receipt_paper text not null default '58',        -- '58' (58mm) | '80' (80mm)
  add column if not exists receipt_font_size text not null default 'normal', -- small | normal | large
  add column if not exists receipt_show_logo boolean not null default true,
  add column if not exists receipt_show_address boolean not null default true,
  add column if not exists receipt_footer_text text not null default '';

-- Batasan nilai
alter table public.restaurant_settings drop constraint if exists restaurant_settings_payment_timer_minutes_check;
alter table public.restaurant_settings add constraint restaurant_settings_payment_timer_minutes_check
  check (payment_timer_minutes between 5 and 240);
alter table public.restaurant_settings drop constraint if exists restaurant_settings_receipt_paper_check;
alter table public.restaurant_settings add constraint restaurant_settings_receipt_paper_check
  check (receipt_paper in ('58','80'));
alter table public.restaurant_settings drop constraint if exists restaurant_settings_receipt_font_size_check;
alter table public.restaurant_settings add constraint restaurant_settings_receipt_font_size_check
  check (receipt_font_size in ('small','normal','large'));

-- create_order: durasi timer dari pengaturan (bukan tetap 60 menit)
create or replace function public.create_order(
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
  v_settings public.restaurant_settings%rowtype;
  v_name text := btrim(coalesce(p_customer_name, ''));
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
  v_key text;
  v_qty_map jsonb := '{}'::jsonb;
  v_existing integer;
  v_hours jsonb;
  v_minutes integer;
begin
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'Nama pemesan wajib diisi (maks. 60 karakter).';
  end if;
  if p_service_type is null or p_service_type not in ('dine_in','take_away') then
    raise exception 'Jenis layanan tidak valid.';
  end if;
  if p_service_type = 'dine_in' and (v_table is null or char_length(v_table) > 10) then
    raise exception 'Nomor meja wajib diisi untuk dine-in.';
  end if;
  if p_service_type = 'take_away' then v_table := null; end if;
  if v_notes is not null and char_length(v_notes) > 300 then
    raise exception 'Catatan maksimal 300 karakter.';
  end if;
  if p_payment_method is null or p_payment_method not in ('qris','bank_transfer','cash') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  select * into v_settings from public.restaurant_settings where id = 1;
  if not found or not coalesce(v_settings.orders_enabled, false) then
    raise exception 'Pesanan online sedang tidak aktif.';
  end if;
  v_hours := public.order_hours_status(now());
  if not coalesce((v_hours->>'open')::boolean, true) then
    raise exception 'CLOSE_ORDER: %', v_hours->>'message';
  end if;
  if p_payment_method = 'qris' and not coalesce(v_settings.payment_qris_enabled, false) then
    raise exception 'Pembayaran QRIS sedang tidak tersedia.';
  end if;
  if p_payment_method = 'bank_transfer' and not coalesce(v_settings.payment_transfer_enabled, false) then
    raise exception 'Transfer bank sedang tidak tersedia.';
  end if;
  if p_payment_method = 'cash' and not coalesce(v_settings.payment_cash_enabled, false) then
    raise exception 'Pembayaran tunai sedang tidak tersedia.';
  end if;
  v_minutes := greatest(5, least(240, coalesce(v_settings.payment_timer_minutes, 60)));

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Keranjang masih kosong.';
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
                            payment_method, status, payment_status, subtotal, total, expires_at)
  values ('JM-' || lpad(v_code::text, 3, '0'), v_code, v_name, p_service_type, v_table, v_notes,
          p_payment_method, 'pending', 'unpaid', 0, 0, now() + make_interval(mins => v_minutes))
  returning * into v_order;

  for v_key, v_qty in select key, value::integer from jsonb_each_text(v_qty_map) loop
    select * into v_prod from public.products
     where id = v_key::uuid and is_published = true and is_available = true;
    if not found then
      raise exception 'Ada menu yang tidak tersedia atau sudah habis. Silakan perbarui keranjang.';
    end if;
    insert into public.order_items(order_id, product_id, product_name, unit_price, qty, line_total)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_subtotal := v_subtotal + v_prod.price * v_qty;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then
    raise exception 'Keranjang masih kosong.';
  end if;

  update public.orders
     set subtotal = v_subtotal, total = v_subtotal, updated_at = now()
   where id = v_order.id returning * into v_order;

  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'queue_no', v_order.queue_no,
    'customer_name', v_order.customer_name, 'service_type', v_order.service_type,
    'table_number', v_order.table_number, 'payment_method', v_order.payment_method,
    'status', v_order.status, 'payment_status', v_order.payment_status,
    'total', v_order.total, 'expires_at', v_order.expires_at, 'created_at', v_order.created_at
  );
end;
$$;

revoke all on function public.create_order(text,text,text,text,text,jsonb) from public;
grant execute on function public.create_order(text,text,text,text,text,jsonb) to anon, authenticated;

-- submit_order_payment: perpanjang timer juga mengikuti durasi pengaturan
create or replace function public.submit_order_payment(p_order_id uuid, p_proof_path text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_path text := nullif(btrim(coalesce(p_proof_path, '')), '');
  v_minutes integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if v_order.status = 'pending' and v_order.expires_at < now() then
    update public.orders set status = 'expired', updated_at = now() where id = v_order.id;
    raise exception 'Pesanan sudah kedaluwarsa. Silakan buat pesanan baru.';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'Pesanan ini sudah tidak aktif.';
  end if;
  if v_order.payment_method = 'cash' then
    raise exception 'Pesanan tunai dibayar langsung di kasir.';
  end if;
  if v_path is null or char_length(v_path) > 300 then
    raise exception 'Bukti pembayaran tidak valid.';
  end if;
  select greatest(5, least(240, coalesce(payment_timer_minutes, 60))) into v_minutes
    from public.restaurant_settings where id = 1;
  v_minutes := coalesce(v_minutes, 60);
  update public.orders
     set payment_status = 'pending_review',
         payment_proof_path = v_path,
         paid_at = coalesce(paid_at, now()),
         expires_at = now() + make_interval(mins => v_minutes),
         updated_at = now()
   where id = v_order.id
   returning * into v_order;
  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'status', v_order.status,
    'payment_status', v_order.payment_status, 'expires_at', v_order.expires_at
  );
end;
$$;

revoke all on function public.submit_order_payment(uuid,text) from public;
grant execute on function public.submit_order_payment(uuid,text) to anon, authenticated;
