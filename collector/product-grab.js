/**
 * XtraRadar — Grab Produk (pasif)
 * Versi: product-grab-1.0
 *
 * Dijalankan di Console halaman produk Shopee yang SEDANG Anda kunjungi.
 * Skrip membaca data produk yang sudah dimuat halaman (state awal / DOM) —
 * NOL request tambahan ke Shopee — lalu mengirimkannya ke XtraRadar sebagai
 * produk manual. Tarif komisi TIDAK ikut (tidak tersedia di halaman);
 * isi lewat panel "Tambah Produk Manual" di aplikasi.
 *
 * CARA PAKAI
 * 1. Buka halaman produk (link pendek: buka dulu sampai redirect ke URL akhir).
 * 2. F12 → Console → tempel skrip ini → Enter.
 * 3. Lihat Console: data apa yang ditemukan; lalu buka aplikasi XtraRadar
 *    (Sinkron & Metode → Produk manual via link) untuk melengkapi komisi.
 */
(async () => {
  'use strict';

  const APP_URL = '__XTRA_APP_URL__';
  const VERSION = 'product-grab-1.0';
  const MAX_STATE = 4000000; // 4 MB per state yang dipindai
  const log = (...a) => console.log('%c[XtraRadar Grab]', 'color:#f59e0b;font-weight:700', ...a);
  const warn = (...a) => console.warn('[XtraRadar Grab]', ...a);

  if (!/(^|\.)shopee\.[a-z.]+$/i.test(location.hostname)) {
    alert('Buka dulu halaman produk Shopee (mis. shopee.co.id/product/…).');
    return;
  }

  let found = null;

  /* ------------------------- util ------------------------- */
  function toNum(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (v == null) return null;
    const cleaned = String(v).replace(/[^\d.,-]/g, '');
    if (!cleaned) return null;
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    let n;
    if (lastDot >= 0 && lastComma >= 0) {
      const decSep = lastDot > lastComma ? '.' : ',';
      const thouSep = decSep === '.' ? ',' : '.';
      n = parseFloat(cleaned.split(decSep)[0].split(thouSep).join('') + '.' + cleaned.slice(cleaned.lastIndexOf(decSep) + 1));
    } else if (lastComma >= 0) {
      const parts = cleaned.split(',');
      n = parts.length === 2 && parts[1].length <= 2 ? parseFloat(parts[0] + '.' + parts[1]) : parseFloat(cleaned.replace(/,/g, ''));
    } else if (lastDot >= 0) {
      const parts = cleaned.split('.');
      const lastLen = parts[parts.length - 1].length;
      if (parts.length === 2 && lastLen !== 3) n = parseFloat(cleaned);
      else n = parseFloat(cleaned.replace(/\./g, ''));
    } else {
      n = parseFloat(cleaned);
    }
    return Number.isFinite(n) ? n : null;
  }

  function normPrice(v) {
    const n = toNum(v);
    if (n == null) return null;
    // Sebagian state memakai skala internal Shopee (harga × 100.000).
    if (Math.abs(n) >= 1e9 && n % 100000 === 0) return Math.round(n / 100000);
    return Math.round(n);
  }

  function pick(obj, re) {
    for (const k of Object.keys(obj)) {
      if (re.test(k)) return obj[k];
    }
    return undefined;
  }

  /* ------------------------- pemindai state ------------------------- */
  function looksLikeItem(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const keys = Object.keys(o);
    const hasId = keys.some((k) => /^(item_id|itemid)$/i.test(k));
    const hasName = keys.some((k) => /^(name|title)$/i.test(k) && typeof o[k] === 'string' && o[k].trim().length > 5);
    const hasPrice = keys.some((k) => /^(price|price_min|pricemin)$/i.test(k));
    return hasId && hasName && hasPrice;
  }

  function normalizeImageUrl(v) {
    if (!v) return '';
    if (Array.isArray(v)) {
      const first = v[0];
      const u = typeof first === 'string' ? first : (first && (first.url || first.image_url));
      return normalizeImageUrl(u);
    }
    const s = String(v).trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return `https://down-aka-id.img.susercontent.com/${s.replace(/\.(webp|jpe?g|png)$/i, '')}.webp`;
  }

  function mapItem(o) {
    const id = String(pick(o, /^(item_id|itemid)$/i) || '').trim();
    const name = String(pick(o, /^(name|title)$/i) || '').replace(/\s+/g, ' ').trim();
    if (!id || !name) return null;
    const shopId = String(pick(o, /^(shop_id|shopid)$/i) || '').trim() || null;
    const price = normPrice(pick(o, /^(price|price_min)$/i));
    const priceMax = normPrice(pick(o, /^price_max$/i));
    const sold = toNum(pick(o, /^(sold|item_sold|sales)$/i));
    const historicalSold = toNum(pick(o, /^(historical_sold|historicalsold)$/i));
    const rating = toNum(pick(o, /^(rating_star|item_rating_star|rating)$/i));
    const ratingCount = toNum(pick(o, /^(rating_count|item_rating_count)$/i));
    const reviewCount = toNum(pick(o, /^(cmt_count|comment_count)$/i));
    const ctime = toNum(pick(o, /^(ctime|create_time)$/i));
    const catid = pick(o, /^catid$/i);
    const shopName = String(pick(o, /^(shop_name|shopname)$/i) || '').trim() || null;
    return {
      itemId: id,
      shopId,
      name: name.slice(0, 300),
      price: price != null ? price : (priceMax != null ? priceMax : null),
      sold: sold != null ? Math.max(0, Math.round(sold)) : null,
      historicalSold: historicalSold != null ? Math.max(0, Math.round(historicalSold)) : null,
      ratingStar: rating != null ? Math.max(0, Math.min(5, rating)) : null,
      ratingCount: ratingCount != null ? Math.max(0, Math.round(ratingCount)) : null,
      reviewCount: reviewCount != null ? Math.max(0, Math.round(reviewCount)) : null,
      ctime: ctime != null ? Math.round(ctime) : null,
      catid: catid != null && catid !== '' ? String(catid) : null,
      shopName,
      imageUrl: normalizeImageUrl(pick(o, /^(images|image)$/i))
    };
  }

  function scan(obj, depth) {
    if (found || depth > 16 || obj == null) return;
    if (Array.isArray(obj)) {
      for (const v of obj) scan(v, depth + 1);
      return;
    }
    if (typeof obj !== 'object') return;
    if (looksLikeItem(obj)) {
      const mapped = mapItem(obj);
      if (mapped) { found = mapped; return; }
    }
    for (const k of Object.keys(obj)) scan(obj[k], depth + 1);
  }

  function scanState(st) {
    try {
      if (typeof st === 'string') {
        if (st && st.length < MAX_STATE) scan(JSON.parse(st), 0);
      } else if (st != null) {
        scan(st, 0);
      }
    } catch (_) { /* sumber tidak terbaca — lanjut ke sumber berikutnya */ }
  }

  /* 1) State awal halaman (sumber utama data PDP). */
  scanState(window.__INIT_STATE__);

  /* 2) Global lain yang mungkin dipakai build saat ini (best-effort). */
  if (!found) {
    for (const key of ['__pdp_initial_state__', '__pdpInitialState__', 'pdpInitialProps', '__RENDER_DATA__']) {
      try {
        const st = window[key];
        if (st == null) continue;
        scanState(st);
        if (found) break;
      } catch (_) { /* abaikan */ }
    }
  }

  if (!found) {
    warn('Data produk tidak ditemukan di state halaman — struktur Shopee mungkin berubah.');
    log('Alternatif: isi manual lewat aplikasi → Sinkron & Metode → Produk manual via link (link + nama + harga + komisi).');
    return;
  }

  const out = {
    url: location.href,
    itemId: found.itemId,
    shopId: found.shopId,
    name: found.name,
    price: found.price,
    sold: found.sold,
    historicalSold: found.historicalSold,
    ratingStar: found.ratingStar,
    imageUrl: found.imageUrl,
    shopName: found.shopName,
    ctime: found.ctime,
    catid: found.catid
  };

  log('Data produk ditemukan:', out.name, '— itemId', out.itemId, out.price != null ? `— harga Rp${out.price.toLocaleString('id-ID')}` : '— harga tidak terbaca');
  log('Tarif komisi tidak ikut dikirim (tidak ada di halaman). Isi di aplikasi: Sinkron & Metode → Produk manual via link.');

  const appReady = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(APP_URL);
  if (!appReady) {
    warn('URL aplikasi XtraRadar belum terbaca — jalankan aplikasi (start.bat) dulu, lalu ulangi skrip ini.');
    return;
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(APP_URL + '/api/products/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(out),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    const j = await res.json().catch(() => null);
    if (res.ok && j && j.ok !== false) {
      const r = (j.results && j.results[0]) || {};
      log(`Terkirim ke XtraRadar: ${r.name || out.name} — ${r.updated ? 'diperbarui' : 'ditambahkan'}. ` +
        (r.eligible ? 'Layak dinilai radar.' : 'Isi komisi % (dan cek harga/stok) di aplikasi agar layak dinilai radar.'));
      log('Buka http://localhost:8787 → Sinkron & Metode → Produk manual via link.');
    } else {
      warn('XtraRadar menolak data:', (j && ((j.errors && j.errors.join('; ')) || j.message)) || ('HTTP ' + res.status));
    }
  } catch (e) {
    warn('Gagal mengirim ke XtraRadar (aplikasi belum jalan / terblokor):', (e && e.message) || e);
  }
})();