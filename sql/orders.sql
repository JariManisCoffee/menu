-- =====================================================================
-- Jari Manis — Fitur Order (keranjang, pembayaran, ID unik JM-XXX, kasir)
-- Jalankan di Supabase SQL Editor / `supabase db query --remote --file sql/orders.sql --yes`.
-- =====================================================================

-- 1. Pengaturan order & pembayaran ------------------------------------
alter table public.restaurant_settings
  add column if not exists orders_enabled boolean not null default true,
  add column if not exists payment_cash_enabled boolean not null default true,
  add column if not exists payment_qris_enabled boolean not null default false,
  add column if not exists payment_transfer_enabled boolean not null default false,
  add column if not exists qris_image_path text,
  add column if not exists bank_accounts text not null default '';

-- 2. Tabel pesanan -----------------------------------------------------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null,
  queue_no integer not null check (queue_no between 1 and 999),
  customer_name text not null,
  service_type text not null check (service_type in ('dine_in','take_away')),
  table_number text,
  notes text,
  payment_method text not null check (payment_method in ('qris','bank_transfer','cash')),
  status text not null default 'pending' check (status in ('pending','confirmed','completed','cancelled','expired')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','pending_review','paid')),
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  payment_proof_path text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  expires_at timestamptz not null default (now() + interval '1 hour'),
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists orders_status_idx on public.orders(status, created_at desc);
create index if not exists orders_code_idx on public.orders(order_code);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  unit_price numeric(12,2) not null,
  qty integer not null check (qty > 0),
  line_total numeric(12,2) not null,
  created_at timestamptz not null default now()
);
create index if not exists order_items_order_idx on public.order_items(order_id);

-- 3. RLS: pelanggan hanya lewat RPC, admin aktif boleh kelola pesanan --
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

drop policy if exists "Admins manage orders" on public.orders;
create policy "Admins manage orders" on public.orders for all to authenticated
  using (public.is_active_admin()) with check (public.is_active_admin());
drop policy if exists "Admins read order items" on public.order_items;
create policy "Admins read order items" on public.order_items for select to authenticated
  using (public.is_active_admin());

revoke all on public.orders, public.order_items from anon;
grant select, insert, update, delete on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant all privileges on public.orders, public.order_items to service_role;

-- 4. Storage bukti pembayaran (private; pelanggan upload, admin baca) --
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('payment-proofs','payment-proofs',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false, file_size_limit=5242880,
  allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists "Anyone upload payment proofs" on storage.objects;
create policy "Anyone upload payment proofs" on storage.objects for insert to anon, authenticated
  with check (bucket_id='payment-proofs');
drop policy if exists "Admins read payment proofs" on storage.objects;
create policy "Admins read payment proofs" on storage.objects for select to authenticated
  using (bucket_id='payment-proofs' and public.is_active_admin());
drop policy if exists "Admins delete payment proofs" on storage.objects;
create policy "Admins delete payment proofs" on storage.objects for delete to authenticated
  using (bucket_id='payment-proofs' and public.is_active_admin());

-- 5. RPC: buat pesanan (harga & ketersediaan dihitung di server) -------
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

  -- gabungkan produk yang sama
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

  -- alokasi ID unik 3 digit (JM-001 .. JM-999): nomor terkecil yang tidak dipakai pesanan aktif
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

-- 6. RPC: pelanggan upload bukti pembayaran (QRIS / transfer) ----------
create or replace function public.submit_order_payment(p_order_id uuid, p_proof_path text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_path text := nullif(btrim(coalesce(p_proof_path, '')), '');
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
  update public.orders
     set payment_status = 'pending_review',
         payment_proof_path = v_path,
         paid_at = coalesce(paid_at, now()),
         expires_at = now() + interval '1 hour',
         updated_at = now()
   where id = v_order.id
   returning * into v_order;
  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'status', v_order.status,
    'payment_status', v_order.payment_status, 'expires_at', v_order.expires_at
  );
end;
$$;

-- 7. RPC: lihat status & bukti pesanan milik pelanggan ------------------
create or replace function public.get_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_items jsonb;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return null; end if;
  if v_order.status = 'pending' and v_order.expires_at < now() then
    update public.orders set status = 'expired', updated_at = now()
     where id = v_order.id returning * into v_order;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_name', oi.product_name, 'unit_price', oi.unit_price,
           'qty', oi.qty, 'line_total', oi.line_total
         ) order by oi.created_at, oi.id), '[]'::jsonb)
    into v_items
    from public.order_items oi where oi.order_id = v_order.id;
  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'customer_name', v_order.customer_name,
    'service_type', v_order.service_type, 'table_number', v_order.table_number,
    'notes', v_order.notes, 'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status, 'status', v_order.status,
    'subtotal', v_order.subtotal, 'total', v_order.total,
    'created_at', v_order.created_at, 'paid_at', v_order.paid_at,
    'expires_at', v_order.expires_at, 'confirmed_at', v_order.confirmed_at,
    'has_proof', v_order.payment_proof_path is not null,
    'items', v_items
  );
end;
$$;

-- 8. RPC kasir: konfirmasi pesanan (mengembalikan data struk) -----------
create or replace function public.confirm_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_items jsonb;
begin
  if not public.is_active_admin() then raise exception 'Akses ditolak.'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if v_order.status = 'pending' and v_order.expires_at < now() then
    update public.orders set status = 'expired', updated_at = now() where id = v_order.id;
    raise exception 'Pesanan sudah kedaluwarsa (lebih dari 1 jam).';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'Pesanan sudah diproses atau tidak aktif.';
  end if;
  update public.orders
     set status = 'confirmed', payment_status = 'paid',
         paid_at = coalesce(paid_at, now()), confirmed_at = now(), confirmed_by = auth.uid(),
         updated_at = now()
   where id = v_order.id returning * into v_order;
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_name', oi.product_name, 'unit_price', oi.unit_price,
           'qty', oi.qty, 'line_total', oi.line_total
         ) order by oi.created_at, oi.id), '[]'::jsonb)
    into v_items
    from public.order_items oi where oi.order_id = v_order.id;
  return jsonb_build_object(
    'id', v_order.id, 'order_code', v_order.order_code, 'customer_name', v_order.customer_name,
    'service_type', v_order.service_type, 'table_number', v_order.table_number,
    'notes', v_order.notes, 'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status, 'status', v_order.status,
    'subtotal', v_order.subtotal, 'total', v_order.total,
    'created_at', v_order.created_at, 'confirmed_at', v_order.confirmed_at,
    'items', v_items
  );
end;
$$;

-- 9. RPC kasir: selesaikan / batalkan pesanan ---------------------------
create or replace function public.complete_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if not public.is_active_admin() then raise exception 'Akses ditolak.'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if v_order.status <> 'confirmed' then raise exception 'Hanya pesanan terkonfirmasi yang bisa diselesaikan.'; end if;
  update public.orders set status = 'completed', completed_at = now(), updated_at = now()
   where id = v_order.id returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'order_code', v_order.order_code, 'status', v_order.status, 'completed_at', v_order.completed_at);
end;
$$;

create or replace function public.cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_order public.orders%rowtype;
begin
  if not public.is_active_admin() then raise exception 'Akses ditolak.'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if v_order.status not in ('pending','confirmed') then
    raise exception 'Pesanan ini sudah tidak aktif.';
  end if;
  update public.orders set status = 'cancelled', cancelled_at = now(), updated_at = now()
   where id = v_order.id returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'order_code', v_order.order_code, 'status', v_order.status, 'cancelled_at', v_order.cancelled_at);
end;
$$;

-- 10. Hak eksekusi fungsi ----------------------------------------------
revoke all on function public.create_order(text,text,text,text,text,jsonb) from public;
grant execute on function public.create_order(text,text,text,text,text,jsonb) to anon, authenticated;
revoke all on function public.submit_order_payment(uuid,text) from public;
grant execute on function public.submit_order_payment(uuid,text) to anon, authenticated;
revoke all on function public.get_order(uuid) from public;
grant execute on function public.get_order(uuid) to anon, authenticated;
revoke all on function public.confirm_order(uuid) from public;
grant execute on function public.confirm_order(uuid) to authenticated;
revoke all on function public.complete_order(uuid) from public;
grant execute on function public.complete_order(uuid) to authenticated;
revoke all on function public.cancel_order(uuid) from public;
grant execute on function public.cancel_order(uuid) to authenticated;

-- 11. Realtime (opsional; admin memakai polling + realtime) -------------
do $$ begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null; when undefined_object then null; end $$;
