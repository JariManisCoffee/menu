-- =====================================================================
-- Jari Manis — Jam buka & jam tutup pesanan online
-- Bisa diatur dari Admin → Pengaturan (jam buka / jam tutup / buka-tutup otomatis per hari).
-- Jika di luar jam buka, pelanggan tidak bisa membuat pesanan baru.
-- =====================================================================

alter table public.restaurant_settings
  add column if not exists order_open_time time not null default '08:00',
  add column if not exists order_close_time time not null default '22:00',
  add column if not exists order_hours_enabled boolean not null default true;

-- Fungsi jadwal (mengembalikan status jam buka & pesan untuk pelanggan)
create or replace function public.order_hours_status(p_time timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_settings public.restaurant_settings%rowtype;
  v_open boolean;
  v_label text;
begin
  select * into v_settings from public.restaurant_settings where id = 1;
  if not found or not coalesce(v_settings.order_hours_enabled, false) then
    return jsonb_build_object('enabled', false, 'open', true, 'message', 'Pesanan online buka 24 jam.', 'open_time', null, 'close_time', null);
  end if;
  v_open := v_settings.order_open_time <= v_settings.order_close_time
    and (p_time at time zone 'Asia/Makassar')::time >= v_settings.order_open_time
    and (p_time at time zone 'Asia/Makassar')::time <  v_settings.order_close_time;
  if v_open then
    v_label := 'Pesanan online buka ' || to_char(v_settings.order_open_time, 'HH24:MI') || ' – ' || to_char(v_settings.order_close_time, 'HH24:MI') || ' WITA.';
  else
    v_label := 'Pesanan online tutup, buka lagi pukul ' || to_char(v_settings.order_open_time, 'HH24:MI') || ' WITA.';
  end if;
  return jsonb_build_object(
    'enabled', true, 'open', v_open, 'message', v_label,
    'open_time', to_char(v_settings.order_open_time, 'HH24:MI'),
    'close_time', to_char(v_settings.order_close_time, 'HH24:MI'),
    'now_wita', to_char(p_time at time zone 'Asia/Makassar', 'HH24:MI')
  );
end;
$$;

revoke all on function public.order_hours_status(timestamptz) from public;
grant execute on function public.order_hours_status(timestamptz) to anon, authenticated;

-- create_order: tolak pesanan baru saat di luar jam buka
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
                            payment_method, status, payment_status, subtotal, total)
  values ('JM-' || lpad(v_code::text, 3, '0'), v_code, v_name, p_service_type, v_table, v_notes,
          p_payment_method, 'pending', 'unpaid', 0, 0)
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
