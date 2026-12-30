-- Jari Manis Coffee & Food — Supabase schema
-- Jalankan di Supabase SQL Editor pada project baru.
create extension if not exists pgcrypto;

create table if not exists public.admin_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default 'Admin',
  role text not null default 'admin' check (role in ('super_admin','admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories(id) on delete restrict,
  name text not null,
  description text not null default '',
  price numeric(12,2) not null check (price >= 0),
  image_path text,
  image_url text,
  is_available boolean not null default true,
  is_published boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.restaurant_settings (
  id integer primary key default 1 check (id=1),
  name text not null default 'Jari Manis',
  tagline text not null default 'Coffee & Food',
  description text not null default 'Temukan sajian favorit untuk menemani setiap momenmu di Jari Manis.',
  hero_eyebrow text not null default 'A LITTLE JOY IN EVERY BITE',
  hero_title text not null default 'Good food.',
  hero_title_accent text not null default 'Good mood.',
  address text not null default '',
  whatsapp text not null default '',
  instagram text not null default '',
  logo_url text,
  banner_url text,
  updated_at timestamptz not null default now()
);
alter table public.restaurant_settings
  add column if not exists hero_eyebrow text not null default 'A LITTLE JOY IN EVERY BITE',
  add column if not exists hero_title text not null default 'Good food.',
  add column if not exists hero_title_accent text not null default 'Good mood.';
alter table public.restaurant_settings alter column description set default 'Temukan sajian favorit untuk menemani setiap momenmu di Jari Manis.';
insert into public.restaurant_settings(id,name,tagline) values(1,'Jari Manis','Coffee & Food') on conflict(id) do nothing;
update public.restaurant_settings set description='Temukan sajian favorit untuk menemani setiap momenmu di Jari Manis.' where id=1 and coalesce(description,'')='';

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_active_admin()
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.admin_profiles p where p.id=auth.uid() and p.is_active=true); $$;
create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.admin_profiles p where p.id=auth.uid() and p.is_active=true and p.role='super_admin'); $$;

alter table public.admin_profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.restaurant_settings enable row level security;
alter table public.activity_logs enable row level security;

-- Customer public read: only active categories and published products.
drop policy if exists "Public read active categories" on public.categories;
create policy "Public read active categories" on public.categories for select to anon, authenticated using (is_active=true or public.is_active_admin());
drop policy if exists "Public read published products" on public.products;
create policy "Public read published products" on public.products for select to anon, authenticated using (is_published=true or public.is_active_admin());
drop policy if exists "Public read restaurant settings" on public.restaurant_settings;
create policy "Public read restaurant settings" on public.restaurant_settings for select to anon, authenticated using (true);

-- Admin CRUD menu and categories.
drop policy if exists "Admins manage categories" on public.categories;
create policy "Admins manage categories" on public.categories for all to authenticated using (public.is_active_admin()) with check (public.is_active_admin());
drop policy if exists "Admins manage products" on public.products;
create policy "Admins manage products" on public.products for all to authenticated using (public.is_active_admin()) with check (public.is_active_admin());
drop policy if exists "Super admins manage settings" on public.restaurant_settings;
drop policy if exists "Admins manage settings" on public.restaurant_settings;
create policy "Admins manage settings" on public.restaurant_settings for all to authenticated using (public.is_active_admin()) with check (public.is_active_admin());

-- Admin profiles: admins can read own profile; super admins manage team.
drop policy if exists "Admins read profiles" on public.admin_profiles;
create policy "Admins read profiles" on public.admin_profiles for select to authenticated using (id=auth.uid() or public.is_super_admin());
drop policy if exists "Super admins update profiles" on public.admin_profiles;
create policy "Super admins update profiles" on public.admin_profiles for update to authenticated using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "Super admins insert profiles" on public.admin_profiles;
create policy "Super admins insert profiles" on public.admin_profiles for insert to authenticated with check (public.is_super_admin());
drop policy if exists "Super admins delete profiles" on public.admin_profiles;
create policy "Super admins delete profiles" on public.admin_profiles for delete to authenticated using (public.is_super_admin());

drop policy if exists "Admins read activity logs" on public.activity_logs;
create policy "Admins read activity logs" on public.activity_logs for select to authenticated using (public.is_active_admin());
drop policy if exists "Admins insert own activity logs" on public.activity_logs;
create policy "Admins insert own activity logs" on public.activity_logs for insert to authenticated with check (public.is_active_admin() and actor_id=auth.uid());

-- Table privileges (RLS policies above still decide which rows can be read/written).
grant usage on schema public to anon, authenticated;
grant select on public.categories, public.products, public.restaurant_settings to anon, authenticated;
grant select, insert, update, delete on public.categories, public.products to authenticated;
grant select, insert, update on public.restaurant_settings to authenticated;
grant select, insert, update, delete on public.admin_profiles to authenticated;
grant select, insert on public.activity_logs to authenticated;
grant usage on schema public to service_role;
grant all privileges on public.admin_profiles, public.categories, public.products, public.restaurant_settings, public.activity_logs to service_role;

-- Storage bucket: menu-images is public for displaying menu photos.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('menu-images','menu-images',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists "Public view menu images" on storage.objects;
create policy "Public view menu images" on storage.objects for select to anon,authenticated using(bucket_id='menu-images');
drop policy if exists "Admins upload menu images" on storage.objects;
create policy "Admins upload menu images" on storage.objects for insert to authenticated with check(bucket_id='menu-images' and public.is_active_admin());
drop policy if exists "Admins update menu images" on storage.objects;
create policy "Admins update menu images" on storage.objects for update to authenticated using(bucket_id='menu-images' and public.is_active_admin()) with check(bucket_id='menu-images' and public.is_active_admin());
drop policy if exists "Admins delete menu images" on storage.objects;
create policy "Admins delete menu images" on storage.objects for delete to authenticated using(bucket_id='menu-images' and public.is_active_admin());

-- Realtime: add tables used by customer page.
do $$ begin
  alter publication supabase_realtime add table public.products;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.categories;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.restaurant_settings;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- Seed starter categories. Replace or edit from admin dashboard.
insert into public.categories(name,sort_order) values ('Coffee',1),('Non Coffee',2),('Food',3),('Snack & Pastry',4)
on conflict(name) do nothing;

-- IMPORTANT FIRST SUPER ADMIN SETUP:
-- 1. Create the first user in Supabase Authentication > Users (invite/create user).
-- 2. Copy that user's UUID.
-- 3. Run the following manually after replacing UUID:
-- insert into public.admin_profiles(id,full_name,role,is_active)
-- values('PASTE-AUTH-USER-UUID-HERE','Pemilik Jari Manis','super_admin',true);
-- Never expose the service_role key in this website.
