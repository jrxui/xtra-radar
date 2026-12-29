# XtraRadar — Radar 1000 Produk Komisi XTRA

Aplikasi lokal (`http://localhost:8787`) untuk satu pekerjaan: menarik kandidat **Komisi XTRA** dari dashboard Shopee Affiliate milikmu (hingga 10.000), lalu memilih **1000 produk** yang **sedang trending** dan **berpotensi trending berikutnya**.

- Tanpa dependency, tanpa biaya, tanpa iklan, tanpa akun tambahan. Cukup Node.js.
- Data tersimpan lokal di `data/store.json`; tidak dikirim ke server luar.
- Semua angka komisi adalah **estimasi** dari harga × “Komisi hingga” yang tampil di dashboard.

---

## 1. Jalankan

Prasyarat: Node.js 20+ (diuji pada Node 24). Tidak perlu `npm install`.

**Cara termudah (Windows):** klik dua kali `start.bat`. Browser akan terbuka otomatis.

**Atau lewat terminal:**

```powershell
cd C:\Users\astut\OneDrive\Documents\Life\xtra-radar
node server.js
# buka http://localhost:8787
```

Node juga menyediakan `npm start` (menjalankan `node server.js`) dan `npm run check` (pemeriksaan cepat scoring + data).

---

## 2. Sinkron data Komisi XTRA (gratis, tanpa API key)

Menu **Sinkron Data** di kanan atas membuka panduan lengkap beserta skrip siap salin.

1. Buka [affiliate.shopee.co.id/offer/product_offer](https://affiliate.shopee.co.id/offer/product_offer), pastikan sudah login dan daftar produk tampil. Pilih tab **Komisi XTRA** bila perlu — collector memakai `list_type=7` (tab yang sama).
2. Tekan `F12` → **Console**. Jika Chrome meminta, ketik `allow pasting` lalu Enter.
3. Salin skrip dari tombol **Salin skrip** di aplikasi, tempel ke Console, tekan Enter.
4. Collector menarik hingga **200 halaman × 50 produk = 10.000 kandidat** dengan jeda acak ±3 detik per halaman (hingga ±15 menit total) agar tidak memicu proteksi trafik dashboard. Jika produk di akunmu lebih sedikit, collector berhenti lebih awal secara otomatis. Untuk pool sebesar ini, riwayat snapshot dibatasi budget ±120.000 entri metrik (±13 MB) agar `store.json` tetap sehat.
5. Setelah selesai:
   - **Jika pengiriman langsung ke localhost berhasil:** muncul `✓ SINKRON BERHASIL` di Console, data langsung tersimpan, dan badge di aplikasi berubah setelah halaman dimuat ulang.
   - **Jika browser memblokir koneksi halaman Shopee → localhost** (umum terjadi karena kebijakan keamanan situs): collector otomatis mengunduh file `xtra-radar-sync-YYYYMMDD-HHMM.json`. Buka aplikasi → **Sinkron & Metode** → **Impor file JSON** → pilih file tadi. Setelah impor berhasil, aplikasi otomatis membuka **Radar 1000**.
6. **Untuk mengaktifkan momentum aktual:** ulangi sinkronisasi setelah dashboard diperbarui (idealnya jeda 4–24 jam; minimal beberapa jam). Snapshot ke-2 dan seterusnya memungkinkan perbandingan `sold` aktual — tetapi jika belum cukup produk (minimal 3) yang angka `sold`-nya berubah, misalnya dashboard belum memperbarui angka penjualan, skor otomatis tetap memakai proxy. Lakukan secara berkala, mis. 1–2 kali sehari — jangan burst.

Data dari collector tidak berisi kredensial/sesi login; hanya ringkasan metrik produk publik dari daftar penawaranmu.

### Mengapa collector memakai internal dashboard API?

Dashboard Shopee Affiliate memuat daftar produk dari endpoint internal `/api/v3/offer/product/list` dengan sesi login browser. XtraRadar memanfaatkan sesi yang **sudah kamu miliki** lewat skrip di Console — tidak ada scraper terpisah, tidak ada cookie yang disalin keluar, dan tidak ada klaim akses Open API resmi tanpa kredensial.

### Impor CSV (data riset eksternal)

Selain JSON hasil collector, panel **Sinkron & Metode** menerima file **CSV** dari riset lain (Excel/Google Sheets → "Save as CSV"):

- Baris pertama = header. Kolom **wajib**: `name` / `nama produk`. Kolom opsional yang dikenal: `id`, `price`/`harga`, `commissionRate`/`komisi` (persen), `commission`/estimasi komisi (rupiah), `sold`/`terjual`, `historicalSold`/total terjual, `ratingStar`/rating (mis. `4.8/5`), `reviewCount`/ulasan, `shopName`/toko, `productLink`/link produk, `imageUrl`/gambar, `stock`/stok, `category`/kategori.
- Delimiter **koma, titik koma, atau tab** terdeteksi otomatis; field berkutip, escape `""`, CRLF, dan BOM didukung.
- Angka dinormalkan: `Rp50.000`, `12.000.00`, `12,000.00`, `8,5%` semua terbaca benar.
- Tanpa kolom `id`, dibuatkan id sintetis stabil (hash nama+link) sehingga impor ulang file yang sama tidak menduplikasi katalog.
- Baris tanpa nama dilewati dan dilaporkan; snapshot hasil impor berlabel **Impor CSV** dan menjadi snapshot terbaru yang ditampilkan radar (snapshot lama tetap tersimpan di `data/store.json`).

---

## 3. Open API resmi (opsional, butuh kredensial) — tanpa screenshot

Jika akunmu punya akses Open API Affiliate (menu **Open API** di dashboard Shopee Affiliate):

1. Salin **App ID** dan **App Secret** dari menu Open API dashboard — cukup copy-paste, tidak perlu screenshot.
2. Salin `.env.example` menjadi `.env`, isi `SHOPEE_APP_ID` dan `SHOPEE_APP_SECRET`, lalu jalankan ulang `node server.js`.
3. Klik **Tes Koneksi** di panel Open API: mengambil 1 produk + probing skema otomatis. Hasil diagnostik (endpoint, App ID hint, latensi, query/field aktif, produk contoh) tampil di panel.
4. Isi filter bila perlu — **Keyword** (teks), **ID kategori** (angka), **Maks produk** (1–10.000, default 10.000) — lalu klik **Sinkron via Open API**. Endpoint `https://open-api.affiliate.shopee.co.id/graphql`, signature SHA-256 dari `appId + timestamp + payload + appSecret`.

**Probing skema otomatis (tanpa pencocokan skema manual):** jika server menolak field/argumen kandidat (`Cannot query field "X"`, `Unknown argument "X"`), klien menghapusnya otomatis lalu mencoba ulang; jika nama field offer berbeda, klien mencoba introspeksi (`__schema`). Konfigurasi query yang berhasil dipakai di-cache selama server hidup.

**Filter keyword/kategori:** klien mencoba nama argumen yang paling umum (`keyword`; kategori: `categoryId` → `categoryid` → `catId` → `catid`) dan merotasi kandidat saat yang pertama ditolak. Jika filter tidak didukung API, daftar default dikembalikan dan hasil sinkron **menyatakan filter mana yang benar-benar diterapkan** — tidak gagal diam-diam.

**Diagnosa error Open API** (semuanya ditampilkan di panel, tidak perlu screenshot):

| Kode | Arti | Solusi |
|---|---|---|
| `NO_CREDENTIALS` | `.env` belum dibuat/terisi | Isi App ID & Secret, jalankan ulang server |
| `AUTH_ERROR` / HTTP 401/403 / error 10020–10021 | Signature tidak valid | App ID/Secret benar dan tanpa spasi ekstra; jam komputer akurat (timestamp dipakai signature); akun punya akses Open API |
| `NETWORK` | Endpoint tidak terjangkau | Cek koneksi internet/proxy, lalu ulangi |
| `GRAPHQL_ERROR` | Skema berbeda dari perkiraan | Pesan menyertakan nama field; probing otomatis sudah dicoba — jika masih gagal, pesan ditampilkan apa adanya |
| `EMPTY` | API mengembalikan 0 produk | Kuota/akun offer belum aktif; coba Tes Koneksi |

Catatan:

- `productOfferV2` tidak menyediakan label **Komisi XTRA**, angka penjualan 30 hari terpisah, atau stok. Hasilnya disimpan sebagai snapshot terpisah dan ditandai sumbernya (`sold` dipakai sebagai proxy penjualan). Untuk radar Komisi XTRA yang akurat, tetap gunakan sinkronisasi dashboard.
- Batas laju ±2.000 request/jam; HTTP 429/5xx otomatis dicoba ulang dengan backoff, dan jeda 400 ms antar halaman.
- Menguji klien Open API secara offline tanpa kredensial: `node scripts/check-openapi.js` (ikut berjalan saat `npm run check`).

### Produk manual via link (`manual-product`)

Produk di luar daftar penawaran akunmu (mis. menemukan link produk dari tempat lain dan ingin memantaunya) bisa ditambahkan manual lewat panel **Sinkron & Metode → Produk manual via link**:

1. **Skrip grab produk** (pasif, v1.1): buka halaman produk → jalankan skrip di Console → data produk (nama, harga, terjual, rating, gambar) otomatis dikirim sebagai produk manual. **Nol request tambahan** ke Shopee. Skrip memakai tiga strategi berurutan: state halaman (`__INIT_STATE__` dkk) → enumerasi variabel `window` → **fallback DOM** (`document.title`, teks harga "Rp…", "… terjual", rating, gambar CDN) sehingga tetap bekerja saat struktur internal Shopee berubah. Hasil dari fallback DOM bersifat heuristik — verifikasi harga/terjual sebelum promosi. Jika semua strategi gagal, skrip mencetak **blok DIAGNOSTIK** (global window, penanda `item_id`, teks harga) — kirim blok itu untuk perbaikan. Link pendek `s.shopee.co.id/…` harus dibuka dulu sampai redirect ke URL akhir.
2. **Form manual**: tempel link (pola `/product/shopId/itemId` atau `…-i.shopId.itemId`; link pendek tidak bisa diurai tanpa request ke Shopee), nama, harga, komisi, serta terjual/rating opsional.
3. **Komisi wajib untuk eligibility radar** — skrip grab tidak menyertakan komisi (tidak ada di halaman); isi dari dashboard **Penawaran Produk** / kalkulator afiliasi. Produk dengan komisi 0% atau harga 0 tersimpan sebagai "menunggu komisi" dan tidak ikut diperingkat.

**Semantik snapshot:** setiap penambahan/perubahan membuat snapshot baru berlabel **Produk Manual** yang membawa pool snapshot sebelumnya — produk manual langsung tampil di radar. Semua sinkron berikutnya (dashboard/Open API/CSV) **membawa (carryover)** produk manual ke snapshot baru sehingga tidak hilang dari radar. Bila produk manual muncul di data sinkron, **data sinkron yang menang** (`sold` aktual → momentum aktual bisa terukur). Menghapus produk hanya menghapus flag manualnya; snapshot lama tetap sebagai riwayat.

> Validitas data manual adalah tanggung jawab pengguna: cek harga, komisi, dan stok ke dashboard sebelum mempromosikan.

---

## 4. Cara skor dihitung (skor v1.1)

Semua komponen diubah ke **persentil 0–100** di antara kandidat eligible pada snapshot terbaru, lalu digabung dengan bobot tetap. Persentil = porsi kandidat dengan nilai lebih rendah; nilai terkecil (atau metrik yang seluruhnya nol, mis. `view_count` dari dashboard) bernilai 0 sehingga metrik kosong tidak memberi poin gratis. Pool kandidat juga bisa mencakup **produk manual** via link — dinilai dengan rumus yang sama begitu eligibility terpenuhi (harga > 0, komisi > 0%, stok > 0).

| Komponen | Isi | Bobot |
|---|---|---|
| **Skor Tren** | 45% Momentum + 35% Permintaan + 20% Engagement | — |
| **Skor Potensi** | 30% Momentum + 22% Kesegaran + 18% Engagement + 15% Komisi + 15% Permintaan + bonus musim | — |
| **Skor Radar** | 45% Skor Tren + 55% Skor Potensi | — |

- **Momentum** — jika ada ≥2 snapshot dengan jeda ≥±50 menit **dan** minimal 3 produk benar-benar berubah nilai `sold`-nya: 65% laju kenaikan `sold` per hari (persentil) + 25% kecepatan jual + 10% porsi penjualan terkini. Jika belum (baru 1 snapshot, atau dashboard belum memperbarui angka `sold` sehingga hampir semua delta 0): **proxy** = 58% kecepatan jual (`sold / min(30 hari, umur listing)`) + 42% porsi penjualan terkini (`sold / historical_sold`). Produk yang angka `sold`-nya sudah mentok di batas tampilan dashboard (`10RB+` = 10000) tetap memakai proxy meski mode aktual aktif, karena kenaikannya tidak bisa diukur dari field tersebut.
- **Permintaan** — 55% volume `sold` terkini + 25% total `historical_sold` + 20% kecepatan jual.
- **Engagement** — kualitas rating (rating bintang + kepercayaan jumlah penilaian), jumlah ulasan, suka, dan dilihat (bila datanya tersedia).
- **Kesegaran** — meluruh mulus terhadap umur listing: `1 / (1 + (umur_hari − 14) / 365)` (1 tahun ≈ 0,50; 2 tahun ≈ 0,33; 3 tahun ≈ 0,25). Tidak ada lantai minimum, sehingga listing lama tetap bisa membedakan diri lewat komponen lain.
- **Komisi** — 50% persentil persentase komisi + 50% persentil estimasi komisi per penjualan.
- **Bonus musim** — hingga +4,8 poin Skor Potensi jika nama produk cocok dengan kata kunci momen aktif (Tahun Baru/Nataru, musim hujan, Ramadan, Idul Fitri).

**Label** (ambang tetap pada skala persentil 0–100; label dicek berurutan):

- `Sedang Trending` — Skor Tren ≥ 87 dan momentum ≥ 85.
- `Berpotensi Trending` — Skor Potensi ≥ 65 dan momentum ≥ 60.
- `Bertumbuh` — Skor Tren ≥ 76 atau Skor Potensi ≥ 61.
- `Stabil` — sisanya.

Contoh sebaran (snapshot 491 kandidat eligible, 27 Des 2026): 31 `Sedang Trending`, 11 `Berpotensi Trending`, 49 `Bertumbuh`, dan 9 `Stabil`.

**Estimasi komisi:**

```
estimasi komisi per penjualan = harga × (seller_commission_rate / 100)
estimasi komisi 30 hari (gabungan) = Σ (sold × estimasi komisi per penjualan)
```

Produk dengan harga 0, komisi 0%, atau stok 0 dikeluarkan dari peringkat. `sold` adalah field dashboard yang dipakai sebagai proxy penjualan periode terkini; `historical_sold` bisa dibulatkan Shopee (mis. `10RB+`). Kategori dan kata kunci musim adalah heuristik nama produk + `catid`, bukan kategori resmi Shopee. Tanggal Ramadan/Idul Fitri di `src/categories.js` adalah perkiraan dan perlu dikonfirmasi ke sumber resmi.

---

## 5. Yang ada di aplikasi

- **Radar 1000** — tabel 1000 produk teratas: pencarian, filter kategori, filter label (`Sedang Trending`, `Berpotensi Trending`, `Bertumbuh`, `Stabil`, `Cocok Momen`), 10 opsi urutan, pagination 20/50/100/250/500/1000, ekspor CSV sesuai filter aktif.
- **Peluang Trending** — dua gelombang: kartu *Sedang Trending* (momentum terkuat) dan *Berpotensi Trending* (kandidat berikutnya), plus *Cocok Momen* musiman.
- **Wawasan** — sebaran kategori, komposisi label, konteks musim & hitung mundur, pemimpin komisi per penjualan, serta batasan data.
- **Sinkron & Metode** — panduan + skrip collector siap salin, status snapshot, impor JSON/CSV, status Open API (filter keyword/kategori + tes koneksi), **produk manual via link** (skrip grab pasif + form + isi komisi + daftar status), bobot skor lengkap.
- **Konten** — unduh gambar katalog Radar (ZIP + manifest), impor kumpulan ulasan (JSON/CSV), unduh video ulasan bersama `ULASAN.txt`, dan generator caption heuristik 3 gaya + hashtag. Tombol **Gambar (ZIP)** juga tersedia di toolbar Radar.
- **Drawer detail produk** — skor & rinciannya, alasan, risiko, metrik, riwayat `sold` antar-snapshot (grafik), simulator komisi (unit/bulan), link produk/afiliasi + tombol salin.

Tombol `/` memfokuskan kotak pencarian saat berada di tab Radar. Tekan `Esc` untuk menutup drawer.

---

## 6. Konten — gambar katalog, video ulasan, caption

Fitur di tab **Konten** (plus tombol **Gambar (ZIP)** di toolbar Radar).

### Gambar katalog produk

- **Unduh Gambar Radar (ZIP)** menarik gambar hingga 1000 produk radar dari URL katalog (CDN Shopee) menjadi satu ZIP: `001_<id>_<nama>.<ext>`, …, + `MANIFEST.txt` berisi status OK/GAGAL per gambar.
- **Unduh Gambar by URL** (panel Konten): tempel URL gambar apa pun (maks 50 per batch) — dari halaman produk yang Anda kunjungi, hasil skrip capture, atau klik kanan → salin alamat gambar. Server yang mengambil; status per gambar ada di manifest.
- Butuh internet. Gambar yang gagal diunduh dicatat di manifest; sisanya tetap masuk ZIP.

### Skrip capture halaman produk (pasif) — `collector/product-capture.js`

Untuk meriset produk yang tidak ada di daftar penawaran/Radar Anda (mis. link `shopee.co.id/product/…`), tersedia skrip Console **pasif** di panel "Impor kumpulan ulasan":

1. Buka halaman produk → jalankan skrip **sekali** (memasang pendengar: hook fetch/XHR, state awal halaman, dan gambar yang sudah ter-render di DOM).
2. Jelajahi seperti biasa: geser galeri foto, gulir / muat bagian Ulasan.
3. Jalankan skrip **lagi** → ulasan yang sudah termuat dikirim ke XtraRadar (impor ulasan), URL foto galeri di-ZIP lewat server lokal, dan file JSON cadangan diunduh.

Batasan desain (sengaja, jangan dinaikkan): **nol request tambahan** ke server Shopee; tidak ada auto-scroll/auto-klik; **tidak mengunduh file video** — URL video yang ikut terekam hanya sebagai teks (biasanya kedaluwarsa cepat). Video ulasan adalah milik reviewer: gunakan untuk riset/referensi, jangan publikasikan ulang. Struktur situs Shopee sering berubah — skrip bersifat best-effort dan melaporkan berapa banyak yang tertangkap; impor manual tetap fallback paling andal.

### Ulasan & video ulasan — mengapa harus diimpor?

Data ulasan/video **tidak tersedia** di daftar penawaran dashboard maupun Open API `productOfferV2`. Mengambilnya dari halaman produk publik berarti scraping (melanggar ketentuan Shopee dan rapuh terhadap perubahan build), jadi XtraRadar tidak melakukannya. Alur yang didukung:

1. Kumpulkan ulasan dari risetmu (manual/spreadsheet), termasuk URL video bila ada.
2. Impor lewat tab **Konten** — JSON (per produk / array datar / satu produk) atau CSV (header: `produk`, `ulasan`, `rating`, `video`, `reviewer`, `tanggal`, `link`). Contoh format ada di panel "Impor kumpulan ulasan"; template siap isi tersedia di `templates/ulasan-template.csv` dan `templates/ulasan-template.json`. Sumber data: salin manual dari halaman Ulasan produk Shopee (teks/rating/reviewer/tanggal), dan URL video bisa disalin dari DevTools (Network → filter `mp4`) sesaat setelah video ulasan diputar di browser.
3. **Unduh video ulasan (ZIP)** — video diunduh ke ZIP bersama `ULASAN.txt` (teks ulasan dipasangkan dengan nama file videonya, termasuk ulasan tanpa video) + `manifest.json`. Batas aman: 50 video, 100 MB/video, 300 MB total; kegagalan per video dicatat di manifest.
4. **Generator caption** — 3 gaya (singkat & padat / bercerita / poin-poin) + hashtag, dirangkai heuristik dari teks ulasan: tema positif terdeteksi (pengiriman cepat, produk asli, harga worth it, kualitas, dst.), kutipan terbaik, dan catatan jujur dari ulasan negatif. Tanpa AI eksternal — poles hasilnya dengan prompting-mu sendiri.

Catatan:

- Penyimpanan ulasan terpisah di `data/reviews.json` (tidak ikut `store.json`, di-gitignore).
- URL video harus bisa diakses langsung tanpa login; URL *signed* dari aplikasi Shopee bisa kedaluwarsa — selesaikan impor & unduhan pada sesi yang sama.
- Caption adalah draf: selalu sunting sebelum dipublikasikan dan jangan membuat klaim yang tidak didukung ulasan nyata.

---

## 7. Data & endpoint lokal

Server bind ke `127.0.0.1` (hanya komputer ini), default port `8787`.

| Metode | Path | Fungsi |
|---|---|---|
| GET | `/api/health` | Cek server |
| GET | `/api/overview` | Meta, statistik, musim, distribusi, snapshot terbaru, status Open API |
| GET | `/api/products` | Radar 1000 + meta + statistik |
| GET | `/api/products/:id` | Detail satu produk (skor, alasan, risiko, riwayat) |
| GET | `/api/sync/snippet` | Skrip collector dashboard (URL aplikasi sudah disuntikkan) |
| GET | `/api/sync/snippet-product` | Skrip capture pasif halaman produk (URL aplikasi sudah disuntikkan) |
| POST | `/api/ingest` | Simpan payload `{ source, capturedAt, meta, products }` atau array produk |
| POST | `/api/ingest/csv` | Simpan dari body CSV mentah (header dipetakan otomatis, id sintetis bila tanpa kolom id) |
| POST | `/api/images/download` | ZIP gambar: semua radar / `ids` terpilih / `urls` tempelan (maks 50) + `MANIFEST.txt` |
| GET | `/api/reviews` | Daftar kumpulan ulasan yang diimpor (per produk) |
| POST | `/api/reviews/import` | Impor ulasan JSON (blok produk / array datar / satu produk) |
| POST | `/api/reviews/import-csv` | Impor ulasan dari body CSV mentah |
| POST | `/api/reviews/delete` | Hapus satu kunci (`{ "key": … }`) atau semua (`{ "all": true }`) |
| POST | `/api/reviews/videos` | ZIP video ulasan + `ULASAN.txt` + `manifest.json` (`{ key?, maxVideos? }`) |
| POST | `/api/reviews/captions` | Generator caption heuristik dari ulasan (`{ keys? }`) |
| GET | `/api/products/manual` | Daftar produk manual + status eligibility |
| POST | `/api/products/manual` | Tambah/perbarui produk manual (`{ url?, itemId?, name, price?, commissionRate?, sold?, ratingStar?, stock? }` atau `{ products: [...] }`) |
| POST | `/api/products/manual/delete` | Hapus produk manual (`{ id }` atau `{ all: true }`) |
| GET | `/api/sync/snippet-grab` | Skrip grab produk pasif (URL aplikasi sudah disuntikkan) |
| POST | `/api/sync/openapi/test` | Tes koneksi + probing skema Open API (1 produk, tanpa menyimpan snapshot) |
| POST | `/api/sync/openapi` | Sinkron via Open API (butuh kredensial `.env`; opsional `keyword`, `categoryId`, `maxProducts`) |

Penyimpanan: `data/store.json` berisi `catalog` (produk ternormalisasi) dan `snapshots` (maks. 150 snapshot terakhir; tiap snapshot menyimpan metrik ringkas per produk). Hapus file ini untuk memulai dari nol. Format payload impor sama dengan yang dihasilkan collector; produk minimal butuh `id` dan `name`.

Penyimpanan terpisah: `data/reviews.json` (kumpulan ulasan untuk fitur Konten) dan hasil ekspor CSV/ZIP selalu kamu simpan sendiri — aplikasi tidak mengunggahnya ke mana pun.

---

## 8. Troubleshooting

| Gejala | Solusi |
|---|---|
| Port 8787 sudah dipakai | Tutup aplikasi lain atau jalankan `set PORT=8788 && node server.js` (lihat port di terminal) |
| Collector gagal mengirim ke localhost | Normal bila browser memblokir; pakai file JSON yang otomatis terunduh lewat **Impor file JSON** |
| Dashboard redirect ke `verify/traffic/error` | Terlalu cepat/terlalu banyak request. Tunggu beberapa menit, buka ulang dashboard, jalankan collector apa adanya (jangan kurangi jeda) |
| Impor JSON ditolak | Pastikan file `xtra-radar-sync-….json` utuh (bukan file lain) dan ukurannya < 15 MB |
| Impor CSV ditolak | Pastikan baris pertama header dan ada kolom `name`/`nama produk`. Delimiter (koma/titik koma/tab) terdeteksi otomatis; pesan error menyebut penyebabnya (`NO_HEADER`, `NO_ROWS`, `EMPTY`) |
| Keyword/kategori Open API tidak berpengaruh | API kemungkinan tidak mendukung argumen tersebut — hasil sinkron menyatakan "tidak didukung API — daftar default dipakai" |
| Produk manual tidak masuk radar | Komisi 0% / harga 0 → status "Menunggu komisi" / "Cek harga/stok"; isi komisi dari daftar (sumber: dashboard Penawaran Produk) |
| Link pendek ditolak | `s.shopee.co.id/…` tidak bisa diurai tanpa request ke Shopee — buka dulu sampai redirect, lalu pakai URL akhirnya atau skrip grab |
| Skrip grab tidak menemukan data produk | Struktur halaman Shopee berubah — gunakan form manual; skrip selalu melaporkan apa yang tidak ditemukan |
| "Belum ada snapshot" / data tidak berubah | Setelah impor langsung pindah ke Radar 1000; jika mengirim langsung, klik **Muat ulang tampilan** atau muat ulang halaman |
| Gambar produk tidak tampil | Beberapa host gambar memblokir hotlink; kartu tetap menampilkan inisial dan seluruh data teks |
| Unduhan gambar (Konten) gagal sebagian | CDN menolak/kedaluwarsa atau produk tanpa URL gambar — status per gambar ada di `MANIFEST.txt` dalam ZIP; coba lagi atau kurangi cakupan |
| Unduhan video ulasan gagal | URL tidak bisa diakses publik / *signed* kedaluwarsa / melebihi 100 MB — alasan per video ada di `manifest.json`; impor ulang URL yang masih hidup |
| Ingin mulai dari nol | Hentikan server, hapus `data/store.json`, jalankan lagi |
| Ingin tahu apakah data sudah lengkap | Buka **Sinkron & Metode** → status menampilkan kandidat ditarik, dianalisis, snapshot, dan peringatan bila parsial |
| Tes/sinkron Open API gagal | Klik **Tes Koneksi** dulu; lihat tabel kode diagnosa di Bagian 3 (`AUTH_ERROR` → cek App ID/Secret & jam komputer; `EMPTY` → kuota akun belum aktif) |

---

## 9. Struktur folder

```
xtra-radar/
├─ server.js                  # HTTP server tanpa dependency + API + static
├─ src/
│  ├─ categories.js           # Klasifikasi kategori & konteks musim (heuristik)
│  ├─ scoring.js              # Normalisasi, persentil, skor Tren/Potensi/Radar, label
│  ├─ store.js                # Baca/tulis store.json, normalisasi produk, ingest, produk manual + carryover
│  ├─ csv.js                  # Parser CSV (delimiter otomatis, header ID/EN, id sintetis)
│  ├─ zip.js                  # Penulis ZIP minimal (metode store, tanpa dependency)
│  ├─ reviews.js              # Penyimpanan ulasan (data/reviews.json) + impor JSON/CSV
│  ├─ captions.js             # Generator caption heuristik dari teks ulasan
│  └─ openapi.js              # Klien Open API + probing skema/argumen + retry + diagnostik
├─ collector/
│  ├─ dashboard-sync.js       # Skrip Console untuk dashboard Komisi XTRA (list_type=7)
│  ├─ product-capture.js      # Skrip Console capture pasif halaman produk (ulasan/gambar)
│  └─ product-grab.js         # Skrip Console grab data produk untuk produk manual (pasif)
├─ public/
│  ├─ index.html              # Kerangka UI
│  ├─ styles.css              # Tema gelap radar (responsif)
│  ├─ favicon.svg
│  └─ js/                     # core, radar, insights, drawer, sync, content, boot (vanilla JS)
├─ scripts/
│  ├─ check.js                # Pemeriksaan cepat scoring + data tersimpan
│  ├─ check-openapi.js        # Tes offline klien Open API (tanpa kredensial/jaringan)
│  ├─ check-csv.js            # Tes offline parser CSV
│  ├─ check-content.js        # Tes offline ZIP + caption + impor ulasan
│  └─ check-manual.js         # Tes offline produk manual (parse URL, merge, carryover)
├─ data/store.json            # Dibuat otomatis saat sinkron/impor
├─ data/reviews.json          # Dibuat otomatis saat impor ulasan (Konten)
├─ .env.example               # Contoh kredensial Open API (opsional)
├─ start.bat                  # Jalankan di Windows
└─ README.md
```

---

## 10. Batasan & disclaimer

- XtraRadar bukan produk resmi Shopee dan tidak berafiliasi dengan Shopee.
- Skor, label, kategori, dan tanggal musim adalah heuristik internal untuk membantu riset — bukan jaminan tren, penjualan, maupun pendapatan.
- Estimasi komisi memakai tarif “Komisi hingga” di dashboard; komisi aktual dapat lebih rendah karena pajak, biaya layanan, retur, kategori produk, atau perubahan kampanye. Selalu cek syarat & ketentuan di dashboard Shopee Affiliate.
- Dengan 1 snapshot, momentum masih **proxy**; verifikasi selalu dengan minimal 2 snapshot.
- Aplikasi tidak menguji produk, tidak membuat ulasan palsu, dan tidak memerlukan pembelian/iklan.
- Caption adalah draf heuristik dari teks ulasan yang kamu impor — sunting sebelum publikasi dan jangan membuat klaim yang tidak didukung ulasan nyata. Unduhan gambar/video tunduk pada batas laju dan ketentuan host masing-masing.
- Produk manual memakai data yang kamu isi sendiri atau hasil grab halaman yang kamu kunjungi — validitas harga/komisi/stok adalah tanggung jawab pengguna; verifikasi ke dashboard sebelum mempromosikan.
