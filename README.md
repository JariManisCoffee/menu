# Jari Manis — Coffee & Food
Premium Digital Restaurant Menu (Customer + Multi-Admin)

## Isi proyek
- `index.html`: website menu customer (public, tanpa login, tanpa checkout).
- `login.html`: login admin.
- `admin.html`: dashboard multi-admin.
- `sql/schema.sql`: database, RLS, Storage bucket dan Realtime.
- `supabase/functions/invite-admin`: Edge Function undang admin oleh Super Admin.

## 1. Buat project Supabase
1. Buat project baru di https://supabase.com.
2. Buka SQL Editor.
3. Jalankan seluruh isi `sql/schema.sql`.
4. Buka Project Settings > API dan salin Project URL serta publishable key (atau anon key lama).
5. Isi `js/config.js`:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`

Publishable/anon key memang dapat terlihat di browser. Keamanan wajib berasal dari RLS. Jangan pernah memasukkan service_role key ke frontend.

## 2. Buat Super Admin pertama
1. Buka Supabase > Authentication > Users.
2. Tambahkan/invite akun pemilik.
3. Salin UUID user tersebut.
4. Jalankan SQL berikut di SQL Editor dengan UUID dan nama pemilik yang benar:

```sql
insert into public.admin_profiles(id, full_name, role, is_active)
values ('UUID-DARI-AUTH-USERS', 'Pemilik Jari Manis', 'super_admin', true);
```

5. Login melalui `/login.html`.

## 3. Aktifkan undangan admin (opsional, untuk multi-admin)
Agar Super Admin dapat mengundang admin dari dashboard:
1. Install Supabase CLI dan login.
2. Link folder ini ke project Supabase.
3. Deploy function:
   `supabase functions deploy invite-admin`
4. Set secrets pada project:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (hanya Edge Function, jangan pernah di frontend)
   - `APP_ORIGIN` (origin GitHub Pages, contoh `https://USERNAME.github.io/REPOSITORY`)
5. Pastikan Auth email provider dan SMTP/email delivery dikonfigurasi dengan benar.

## 4. Deploy GitHub Pages
1. Buat repository GitHub, misalnya `jari-manis-restomenu`.
2. Upload seluruh isi folder proyek ke root repository.
3. Settings > Pages > Deploy from a branch > `main` > `/ (root)`.
4. Buka URL Pages yang diberikan GitHub.

Catatan: URL halaman admin berada di `/login.html` (tidak ditampilkan sebagai tombol di halaman customer; simpan URL ini sebagai bookmark admin); link customer adalah halaman utama `/`.

## 5. Pengelolaan menu
- Login admin.
- Tambah kategori terlebih dahulu.
- Tambah menu dengan foto, harga, deskripsi dan status.
- `Tersedia` mengontrol label sold out.
- `Tampilkan di website customer` mengontrol apakah item muncul di website publik.
- Foto disimpan di Supabase Storage bucket `menu-images`.

## 6. Keamanan
- Customer hanya dapat membaca kategori aktif dan produk published.
- Admin aktif dapat mengelola menu dan kategori.
- Super Admin dapat mengelola profil admin dan pengaturan restoran.
- Storage upload/update/delete dibatasi untuk admin aktif.
- Activity log mencatat perubahan dari dashboard.
- Jangan gunakan service_role key di file JS, HTML, atau repository publik.
- Gunakan password kuat dan aktifkan proteksi akun Supabase.
- Untuk produksi, pertimbangkan MFA admin, backup database, dan SMTP sendiri.

## Catatan teknis / batasan versi awal
- Tidak ada keranjang, checkout, pesanan, pembayaran, POS, atau kitchen.
- Halaman customer menggunakan Realtime untuk produk/kategori/pengaturan.
- Jika Supabase belum diisi, halaman customer menampilkan data contoh untuk preview.
- Upload foto maksimal 5 MB; format JPG, PNG, WEBP.
- Foto hero menggunakan gambar Unsplash eksternal; ganti URL di `css/customer.css` jika ingin menggunakan foto milik restoran.
- Untuk GitHub Pages pada repository project, gunakan origin yang tepat pada `APP_ORIGIN`.

## Troubleshooting
- "Supabase belum dikonfigurasi": periksa `js/config.js`.
- Login berhasil tetapi dashboard menolak: pastikan UUID ada di `admin_profiles` dan `is_active=true`.
- Foto tidak tampil: periksa bucket `menu-images` dan Storage policies.
- Customer tidak melihat menu: pastikan produk `is_published=true` dan kategorinya `is_active=true`.
- Undang admin gagal: pastikan Edge Function telah deploy dan secrets sudah disetel.
