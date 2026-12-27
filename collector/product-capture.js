/**
 * XtraRadar — Capture Pasif Halaman Produk Shopee
 * Versi: product-capture-1.0
 *
 * Dijalankan di Console halaman produk shopee.co.id yang SEDANG Anda kunjungi
 * (mis. https://shopee.co.id/product/1262322211/29824565901).
 *
 * BATASAN DESAIN (sengaja, jangan dinaikkan):
 * - NOL request tambahan ke server Shopee. Skrip hanya mendengarkan data yang
 *   halaman sendiri sudah muat saat Anda menjelajah (hook fetch/XHR, state awal
 *   halaman, dan elemen gambar yang sudah ter-render).
 * - Tidak ada auto-scroll / auto-klik. Anda browse dengan kecepatan normal.
 * - Tidak mengunduh file video. Jika data ulasan yang dimuat halaman memuat
 *   URL video, ia ikut tercatat sebagai teks (biasanya kedaluwarsa cepat).
 *
 * CARA PAKAI
 * 1. Buka halaman produk, jalankan skrip ini SEKALI (memasang pendengar).
 * 2. Jelajahi seperti biasa: geser galeri foto agar termuat, buka bagian Ulasan,
 *   gulir / klik "Lihat lainnya" agar ulasan-ulasan termuat.
 * 3. Jalankan skrip ini LAGI untuk menangkap hasil, mengirim ulasan ke XtraRadar
 *   (localhost:8787), mengunduh ZIP gambar, dan menyimpan file JSON cadangan.
 * 4. Jangan tutup halaman sebelum proses kirim selesai.
 */
(async () => {
  'use strict';

  const APP_URL = '__XTRA_APP_URL__';
  const VERSION = 'product-capture-1.0';
  const MAX_PAYLOAD = 2000000; // 2 MB per respons API yang dipindai
  const log = (...a) => console.log('%c[XtraRadar Capture]', 'color:#0ea5e9;font-weight:700', ...a);
  const warn = (...a) => console.warn('[XtraRadar Capture]', ...a);

  if (!/(^|\.)shopee\.co\.id$/i.test(location.hostname)) {
    alert('Buka dulu halaman produk di shopee.co.id (mis. /product/123/456), lalu jalankan skrip ini di Console.');
    return;
  }

  let cap = window.__xr_product_capture;
  if (!cap) {
    cap = window.__xr_product_capture = {
      version: VERSION,
      reviews: [],
      images: [],
      imageSeen: new Set(),
      reviewSeen: new Set(),
      payloads: 0,
      hooksInstalled: false,
      startedAt: new Date().toISOString()
    };
  }

  /* ------------------- pengumpul gambar (sudah termuat di DOM) ------------------- */
  function addImage(u) {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s)) return;
    if (!/susercontent/i.test(s)) return; // hanya CDN gambar Shopee (fotoseluler/ikon lain tersaring kasar)
    if (cap.imageSeen.has(s)) return;
    cap.imageSeen.add(s);
    cap.images.push(s);
  }

  function collectImagesFromValue(v, depth = 0) {
    if (v == null || depth > 4) return;
    if (typeof v === 'string') { addImage(v); return; }
    if (Array.isArray(v)) { for (const item of v) collectImagesFromValue(item, depth + 1); return; }
    if (typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (/url|src|link|image|img|photo/i.test(k)) collectImagesFromValue(v[k], depth + 1);
      }
    }
  }

  /* ------------------- pemindai ulasan di payload JSON halaman ------------------- */
  const REVIEW_TEXT_KEYS = /^(comment|content|text|feedback|review|ulasan|remark|message)$/i;
  const REVIEW_USER_KEYS = /^(username|user_name|nickname|nick_name|author|author_name|name|buyer|customer)$/i;
  const REVIEW_RATING_KEYS = /^(rating|star|rating_star|stars|score)$/i;
  const REVIEW_TIME_KEYS = /^(create_time|created_time|ctime|time|timestamp|date|review_time|update_time)$/i;
  const VIDEO_KEYS = /^(video|video_url|videourl|video_link|video_link_list|videos?|video_info|video_list|video_play_info)$/i;
  const IMAGE_KEYS = /^(image|images|img|imgs|photo|photos|picture|pictures|image_list)$/i;

  function looksLikeReview(o) {
    let hasRating = false;
    let hasText = false;
    for (const k of Object.keys(o)) {
      if (!hasRating && REVIEW_RATING_KEYS.test(k)) {
        const n = typeof o[k] === 'number' ? o[k] : Number.parseFloat(String(o[k]).replace(',', '.'));
        if (Number.isFinite(n)) hasRating = true;
      }
      if (!hasText && REVIEW_TEXT_KEYS.test(k) && typeof o[k] === 'string' && o[k].trim().length >= 3) hasText = true;
    }
    return hasRating && hasText;
  }

  function mapReview(o) {
    let text = '';
    let user = '';
    let rating = null;
    let time = null;
    let video = '';
    for (const [k, v] of Object.entries(o)) {
      if (REVIEW_TEXT_KEYS.test(k) && typeof v === 'string' && v.trim().length > text.trim().length) text = v.trim();
      if (!user && REVIEW_USER_KEYS.test(k) && typeof v === 'string') user = v.trim();
      if (rating == null && REVIEW_RATING_KEYS.test(k)) {
        const n = typeof v === 'number' ? v : Number.parseFloat(String(v).replace(',', '.'));
        if (Number.isFinite(n)) rating = n;
      }
      if (time == null && REVIEW_TIME_KEYS.test(k)) {
        const n = typeof v === 'number' ? v : Number(v);
        if (Number.isFinite(n) && n > 0) time = n > 1e12 ? n : n * 1000;
      }
      if (!video && VIDEO_KEYS.test(k)) {
        if (typeof v === 'string' && /^https?:/i.test(v)) video = v;
        else if (Array.isArray(v)) {
          for (const item of v) {
            const u = item && typeof item === 'object' ? (item.url || item.video_url || '') : (typeof item === 'string' ? item : '');
            if (typeof u === 'string' && /^https?:/i.test(u)) { video = u; break; }
          }
        }
      }
      if (IMAGE_KEYS.test(k)) collectImagesFromValue(v);
    }
    if (!text) return;
    const sig = [user, text.slice(0, 120), rating == null ? '' : rating].join('|');
    if (cap.reviewSeen.has(sig)) return;
    cap.reviewSeen.add(sig);
    cap.reviews.push({
      reviewer: user || null,
      rating: Number.isFinite(rating) ? Math.max(1, Math.min(5, Math.round(rating))) : null,
      text: text.slice(0, 2000),
      videoUrl: video || null,
      date: time ? new Date(time).toISOString() : null,
      _source: 'passive-capture'
    });
  }

  function scanForReviews(obj, depth) {
    if (depth > 14 || obj == null) return;
    if (Array.isArray(obj)) {
      for (const v of obj) scanForReviews(v, depth + 1);
      return;
    }
    if (typeof obj !== 'object') return;
    if (looksLikeReview(obj)) mapReview(obj);
    for (const k of Object.keys(obj)) scanForReviews(obj[k], depth + 1);
  }

  function ingestJson(text) {
    let data;
    try { data = JSON.parse(text); } catch (_) { return; }
    cap.payloads += 1;
    scanForReviews(data, 0);
  }

  /* ------------------- pasang pendengar pasif (sekali per halaman) ------------------- */
  if (!cap.hooksInstalled) {
    cap.hooksInstalled = true;

    // State awal halaman (jika ada) — dipindai sekali tanpa request.
    try {
      const st = window.__INIT_STATE__;
      if (st != null) {
        const s = typeof st === 'string' ? st : JSON.stringify(st);
        if (s && s.length < 3000000) ingestJson(s);
      }
    } catch (_) { /* abaikan */ }

    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const p = origFetch.apply(this, args);
        try {
          const u = typeof args[0] === 'string' ? args[0] : ((args[0] && args[0].url) || '');
          if (/api|review|pdp|rated/i.test(String(u))) {
            p.then((res) => {
              try {
                res.clone().text()
                  .then((t) => { if (t && t.length < MAX_PAYLOAD) ingestJson(t); })
                  .catch(() => {});
              } catch (_) { /* abaikan */ }
            }).catch(() => {});
          }
        } catch (_) { /* abaikan */ }
        return p;
      };
    }

    const OrigOpen = XMLHttpRequest.prototype.open;
    const OrigSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u, ...rest) {
      try { this.__xrUrl = String(u || ''); } catch (_) { /* abaikan */ }
      return OrigOpen.call(this, m, u, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...a) {
      try {
        this.addEventListener('load', function () {
          try {
            const ct = String((this.getResponseHeader && this.getResponseHeader('content-type')) || '');
            if (/json/i.test(ct) && /api|review|pdp|rated/i.test(this.__xrUrl || '')) {
              const t = this.responseText || '';
              if (t && t.length < MAX_PAYLOAD) ingestJson(t);
            }
          } catch (_) { /* abaikan */ }
        });
      } catch (_) { /* abaikan */ }
      return OrigSend.apply(this, a);
    };

    log('Pendengar pasif terpasang (nol request tambahan ke Shopee). Langkah:');
    console.log('  1. Geser galeri foto produk sekali (agar gambar termuat).');
    console.log('  2. Gulir ke bagian Ulasan — klik "Lihat Semua"/gulir agar ulasan termuat.');
    console.log('  3. Jalankan skrip ini lagi untuk menangkap & mengirim ke XtraRadar.');
    alert('XtraRadar capture sedang mendengarkan (tanpa request tambahan).\n\nJelajahi halaman seperti biasa: geser galeri foto, lalu gulir/muat ulasan.\nSetelah selesai, jalankan skrip ini lagi untuk menangkap hasil.');
  }

  /* ------------------- panen: DOM + buffer ------------------- */
  try {
    document.querySelectorAll('img').forEach((img) => {
      addImage(img.currentSrc || img.src || img.getAttribute('data-src') || '');
    });
  } catch (_) { /* abaikan */ }

  const m = location.pathname.match(/product\/(\d+)\/(\d+)/) || location.href.match(/-i\.(\d+)\.(\d+)/);
  const shopId = m ? m[1] : null;
  const itemId = m ? m[2] : null;
  const title = String(document.title || '')
    .split('|')[0]
    .replace(/\s*[-–]\s*Shopee.*$/i, '')
    .trim() || (itemId ? `Produk Shopee ${itemId}` : 'Produk (judul tidak terbaca)');

  const out = {
    capturedAt: new Date().toISOString(),
    collectorVersion: VERSION,
    pageUrl: location.href,
    shopId,
    itemId,
    title,
    imageUrls: cap.images.slice(0, 50),
    reviews: cap.reviews,
    note: 'Ditangkap pasif dari halaman yang Anda kunjungi — tanpa request tambahan ke Shopee. URL video ulasan (bila ada) berasal dari data halaman dan bisa kedaluwarsa cepat; jangan publikasikan ulang video milik reviewer.'
  };

  log(`Tertangkap: ${cap.reviews.length} ulasan · ${cap.images.length} URL gambar · ${cap.payloads} respons API dipindai.`);
  if (!cap.reviews.length && !cap.images.length) {
    warn('Belum ada yang tertangkap. Jelajahi dulu (geser galeri + muat ulasan), lalu jalankan skrip ini lagi.');
    return;
  }

  const appReady = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(APP_URL);

  /* 1) Kirim ulasan ke XtraRadar */
  let sentReviews = false;
  if (cap.reviews.length && appReady) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(APP_URL + '/api/reviews/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products: [{ name: title, id: itemId, link: location.href, reviews: cap.reviews }] }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const j = await res.json().catch(() => null);
      if (res.ok && j && j.ok) {
        sentReviews = true;
        log(`Ulasan terkirim ke XtraRadar: ${j.imported} baru, ${j.duplicates} duplikat, ${j.skipped} dilewati.`);
      } else {
        warn('XtraRadar menolak impor ulasan:', (j && (j.message || j.error)) || ('HTTP ' + res.status));
      }
    } catch (e) {
      warn('Gagal mengirim ke XtraRadar (aplikasi belum jalan / terblokir):', (e && e.message) || e);
    }
  }

  /* 2) Unduh ZIP gambar lewat XtraRadar (URL dari DOM, server yang mengambil) */
  if (out.imageUrls.length && appReady) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 120000);
      const res = await fetch(APP_URL + '/api/images/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: out.imageUrls }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const ct = String((res.headers && res.headers.get && res.headers.get('content-type')) || '');
      if (res.ok && /zip/i.test(ct)) {
        const blob = await res.blob();
        let fname = 'xtra-radar-gambar-produk.zip';
        try {
          const cd = res.headers.get('content-disposition') || '';
          const fm = cd.match(/filename="?([^"]+)"?/i);
          if (fm) fname = fm[1];
        } catch (_) { /* header tidak terbaca lintas-origin — pakai nama default */ }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
        log(`ZIP gambar diunduh: ${fname} (${(blob.size / 1024).toFixed(0)} KB)`);
      } else {
        warn('ZIP gambar tidak dibuat:', 'HTTP ' + res.status);
      }
    } catch (e) {
      warn('Gagal mengunduh ZIP gambar:', (e && e.message) || e);
    }
  }

  /* 3) File JSON cadangan (selalu, untuk impor manual) */
  try {
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(blob);
    a.download = `xtra-radar-capture-${itemId || 'produk'}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
    log('File JSON cadangan disimpan ke folder unduhan — bisa diimpor manual lewat tab Konten bila perlu.');
  } catch (e) {
    warn('Gagal membuat file JSON:', e);
  }

  log(sentReviews
    ? 'Selesai. Buka http://localhost:8787 → tab Konten untuk melihat ulasan, unduh video (bila URL-nya masih hidup), dan buat caption.'
    : 'Selesai (ulasan belum terkirim ke aplikasi — jalankan aplikasi XtraRadar lalu ulangi, atau impor file JSON cadangan manual).');
})();