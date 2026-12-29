/**
 * XtraRadar — Grab Produk (pasif)
 * Versi: product-grab-1.1
 *
 * Dijalankan di Console halaman produk Shopee yang SEDANG Anda kunjungi.
 * NOL request tambahan ke Shopee — hanya membaca halaman yang sudah dimuat.
 *
 * Tiga strategi berturut-turut (berhenti begitu data ditemukan):
 *   A. State awal halaman yang dikenal (window.__INIT_STATE__ dkk).
 *   B. Enumerasi variabel window lain yang memuat penanda item.
 *   C. Fallback DOM: document.title, teks harga "Rp…", "… terjual", rating,
 *      dan <img> CDN yang sudah ter-render (tahan terhadap perubahan state).
 * Jika semuanya gagal, skrip mencetak blok DIAGNOSTIK — salin & kirimkan
 * untuk perbaikan.
 *
 * Tarif komisi tidak tersedia di halaman — isi di aplikasi
 * (Sinkron & Metode → Produk manual via link).
 *
 * CARA PAKAI
 * 1. Buka halaman produk (link pendek: buka dulu sampai redirect).
 * 2. F12 → Console → tempel skrip ini → Enter.
 * 3. Lihat Console: sumber data & hasilnya; lengkapi komisi di aplikasi.
 */
(async () => {
  'use strict';

  const RAW_APP_URL = '__XTRA_APP_URL__';
  const APP_URL = /^https?:\/\//i.test(RAW_APP_URL) ? RAW_APP_URL : 'http://localhost:8787';
  const VERSION = 'product-grab-1.1';
  const MAX_STR = 30000000; // 30 MB — batas state yang masih di-parse
  const log = (...a) => console.log('%c[XtraRadar Grab]', 'color:#f59e0b;font-weight:700', ...a);
  const warn = (...a) => console.warn('[XtraRadar Grab]', ...a);

  if (!/(^|\.)shopee\.[a-z.]+$/i.test(location.hostname)) {
    alert('Buka dulu halaman produk Shopee (mis. shopee.co.id/product/…).');
    return;
  }

  let found = null;      // match penuh (id + nama + harga)
  let foundLoose = null; // match id + nama tanpa harga
  let strategyUsed = null;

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

  function parseSoldText(txt) {
    if (!txt) return null;
    const m = String(txt).match(/([\d.,]+)\s*(rb|jt|m)?/i);
    if (!m) return null;
    let n = toNum(m[1]);
    if (n == null) return null;
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'rb') n *= 1e3;
    else if (unit === 'jt' || unit === 'm') n *= 1e6;
    return Math.max(0, Math.round(n));
  }

  function cleanTitle(t) {
    let s = String(t || '').trim();
    // Buang sufiks "| Shopee Indonesia" / "- Shopee.co.id" dsb.
    s = s.replace(/\s*[|\-–—]\s*Shopee[\s\S]*$/i, '');
    // Buang segmen yang isinya hanya kata marketing ("Promo | Jual X" → "Jual X").
    const parts = s.split('|').map((x) => x.trim())
      .filter((x) => x && !/^(jual|promo|gratis ongkir|cod|termurah|terlaris|ready stock)$/i.test(x));
    s = parts.join(' | ');
    // Buang prefiks kata di awal ("Jual X" → "X").
    s = s.replace(/^(jual|promo)\s+/i, '');
    s = s.replace(/^【[^】]*】\s*/, '').replace(/^\[[^\]]*\]\s*/, '');
    return s.replace(/\s+/g, ' ').trim();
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

  function pick(obj, re) {
    for (const k of Object.keys(obj)) {
      if (re.test(k)) return obj[k];
    }
    return undefined;
  }

  /* ------------------------- pemindai state (strategi A & B) ------------------------- */
  function looksLikeItem(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const keys = Object.keys(o);
    const hasId = keys.some((k) => /^(item_id|itemid)$/i.test(k));
    if (!hasId) return false;
    const hasName = keys.some((k) => /^(name|title)$/i.test(k) && typeof o[k] === 'string' && o[k].trim().length > 5);
    const hasPrice = keys.some((k) => /^(price|price_min|pricemin)$/i.test(k));
    return hasName || hasPrice;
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
      ctime: ctime != null ? Math.round(ctime) : null,
      catid: catid != null && catid !== '' ? String(catid) : null,
      shopName,
      imageUrl: normalizeImageUrl(pick(o, /^(images|image)$/i))
    };
  }

  function considerItem(o) {
    const mapped = mapItem(o);
    if (!mapped) return;
    if (mapped.price != null) {
      if (!found) found = mapped;
    } else if (!foundLoose) {
      foundLoose = mapped;
    }
  }

  function scan(obj, depth) {
    if (found || depth > 18 || obj == null) return;
    if (Array.isArray(obj)) {
      for (const v of obj) scan(v, depth + 1);
      return;
    }
    if (typeof obj !== 'object') return;
    if (looksLikeItem(obj)) considerItem(obj);
    if (found) return;
    for (const k of Object.keys(obj)) scan(obj[k], depth + 1);
  }

  function scanValue(v) {
    try {
      if (typeof v === 'string') {
        if (!v || v.length > MAX_STR) return;
        if (!/item_id|itemid/i.test(v)) return;
        let data = JSON.parse(v);
        // State kadang ter-encode ganda (string berisi JSON).
        if (typeof data === 'string' && /item_id|itemid/i.test(data)) {
          try { data = JSON.parse(data); } catch (_) { /* biarkan */ }
        }
        scan(data, 0);
      } else if (v && typeof v === 'object') {
        scan(v, 0);
      }
    } catch (_) { /* nilai tidak terbaca — lanjut */ }
  }

  /* Strategi A — global state yang dikenal */
  const KNOWN_STATE = ['__INIT_STATE__', '__pdp_initial_state__', '__pdpInitialState__', 'pdpInitialProps', '__RENDER_DATA__', '__NEXT_DATA__', '__remixContext'];
  for (const key of KNOWN_STATE) {
    try {
      if (window[key] != null) {
        scanValue(window[key]);
        if (found || foundLoose) { strategyUsed = `state halaman (window.${key})`; break; }
      }
    } catch (_) { /* abaikan */ }
  }

  /* Strategi B — enumerasi window untuk penanda item */
  if (!found && !foundLoose) {
    const SKIP = new Set(['window', 'self', 'parent', 'top', 'document', 'location', 'history', 'navigator', 'frames', 'closed', 'opener', 'external', 'speechSynthesis', 'caches', 'localStorage', 'sessionStorage', 'indexedDB']);
    let keys = [];
    try { keys = Object.getOwnPropertyNames(window); } catch (_) { keys = []; }
    for (const k of keys) {
      if (found || foundLoose) break;
      if (SKIP.has(k)) continue;
      let v;
      try { v = window[k]; } catch (_) { continue; }
      if (v == null) continue;
      if (typeof v === 'string') {
        scanValue(v);
        if (found || foundLoose) { strategyUsed = `window.${k} (string state)`; }
      } else if (typeof v === 'object') {
        try { if (v instanceof Node) continue; } catch (_) { /* abaikan */ }
        try { scan(v, 0); } catch (_) { continue; }
        if (found || foundLoose) { strategyUsed = `window.${k}`; }
      }
    }
  }

  /* ------------------------- strategi C — fallback DOM ------------------------- */
  function domScan() {
    const dom = {};
    try {
      const title = cleanTitle(document.title);
      if (title && title.length > 5) dom.name = title.slice(0, 300);

      const m = location.pathname.match(/\/product\/(\d+)\/(\d+)/) || location.href.match(/-i\.(\d+)\.(\d+)/);
      if (m) { dom.shopId = m[1]; dom.itemId = m[2]; }

      // Harga: elemen daun dengan teks "Rp…" (harga produk biasanya di awal DOM).
      const prices = [];
      try {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, null);
        let n;
        let seen = 0;
        while ((n = walker.nextNode()) && seen < 8000) {
          seen += 1;
          if (n.childElementCount) continue;
          const txt = (n.textContent || '').trim();
          if (/^Rp\s?[\d.,]+$/.test(txt) && txt.length <= 24) {
            prices.push(txt);
            if (prices.length >= 6) break;
          }
        }
      } catch (_) { /* abaikan */ }
      const priceNums = prices.map(normPrice).filter((x) => x != null);
      const valid = priceNums.find((x) => x >= 500);
      if (valid != null) dom.price = valid;
      else if (priceNums.length) dom.price = priceNums[0];

      // Terjual & rating dari teks halaman.
      let bodyTxt = '';
      try { bodyTxt = String((document.body && document.body.innerText) || '').slice(0, 300000); } catch (_) { bodyTxt = ''; }
      if (bodyTxt) {
        const soldM = bodyTxt.match(/([\d.,]+\s?(?:rb|jt|m)?\s*\+?\s*terjual)/i) || bodyTxt.match(/terjual\s+([\d.,]+\s?(?:rb|jt|m)?\+?)/i);
        if (soldM) {
          const s = parseSoldText(soldM[1]);
          if (s != null) dom.sold = s;
        }
        const ratingM = bodyTxt.match(/\b([0-5][.,]\d)\s*\/\s*5\b/);
        if (ratingM) dom.ratingStar = Math.max(0, Math.min(5, toNum(ratingM[1])));
      }

      // Gambar CDN yang sudah ter-render di galeri/halaman.
      const imgs = [];
      try {
        document.querySelectorAll('img').forEach((im) => {
          const s = im.currentSrc || im.src || im.getAttribute('data-src') || '';
          if (/susercontent/i.test(s) && imgs.length < 60 && !imgs.includes(s)) imgs.push(s);
        });
      } catch (_) { /* abaikan */ }
      if (imgs.length) dom.imageUrl = normalizeImageUrl(imgs[0]);
    } catch (_) { /* DOM tidak terbaca */ }
    return (dom.name || dom.price != null || dom.itemId) ? dom : null;
  }

  const dom = domScan();
  const base = found || foundLoose;

  /* ------------------------- rangkum hasil ------------------------- */
  let out = null;
  if (base || dom) {
    out = { url: location.href, source: base ? 'state halaman' : 'DOM (fallback)' };
    const fill = (key, val) => {
      if (val === undefined || val === null || val === '') return;
      if (out[key] === undefined || out[key] === null || out[key] === '') out[key] = val;
    };
    if (base) {
      fill('itemId', base.itemId);
      fill('shopId', base.shopId);
      fill('name', base.name);
      fill('price', base.price);
      fill('sold', base.sold);
      fill('historicalSold', base.historicalSold);
      fill('ratingStar', base.ratingStar);
      fill('imageUrl', base.imageUrl);
      fill('shopName', base.shopName);
      fill('ctime', base.ctime);
      fill('catid', base.catid);
    }
    if (dom) {
      fill('itemId', dom.itemId);
      fill('shopId', dom.shopId);
      fill('name', dom.name);
      fill('price', dom.price);
      fill('sold', dom.sold);
      fill('ratingStar', dom.ratingStar);
      fill('imageUrl', dom.imageUrl);
    }
    strategyUsed = strategyUsed || out.source;
  }

  if (!out) {
    warn('Data produk tidak ditemukan lewat strategi mana pun (state → window → DOM).');
    const diag = [];
    try {
      const keys = Object.getOwnPropertyNames(window).filter((k) => /state|pdp|init|render|item|data/i.test(k));
      diag.push('1) Global window mirip state (' + keys.length + '): ' + (keys.slice(0, 30).join(', ') || '—'));
    } catch (e) { diag.push('1) gagal enumerasi window: ' + e.message); }
    try {
      const html = document.documentElement.innerHTML || '';
      diag.push('2) innerHTML ' + html.length + ' karakter | penanda "item_id": ' + (html.includes('item_id') ? 'ADA' : 'tidak') + ' | "itemid": ' + (html.includes('itemid') ? 'ADA' : 'tidak'));
    } catch (e) { diag.push('2) gagal baca innerHTML: ' + e.message); }
    try {
      const txt = String((document.body && document.body.innerText) || '').slice(0, 500000);
      diag.push('3) innerText ' + txt.length + ' karakter | "terjual": ' + (txt.includes('terjual') ? 'ADA' : 'tidak') + ' | "Rp": ' + (/Rp/.test(txt) ? 'ADA' : 'tidak'));
      const hits = txt.match(/Rp\s?[\d.,]+/g);
      diag.push('4) contoh teks harga: ' + (hits && hits.length ? hits.slice(0, 6).join(', ') : 'tidak ada'));
    } catch (e) { diag.push('3-4) gagal baca teks: ' + e.message); }
    try {
      diag.push('5) document.title: ' + String(document.title || '(kosong)'));
    } catch (_) { /* abaikan */ }
    console.log('%c=== DIAGNOSTIK XtraRadar Grab ' + VERSION + ' ===', 'color:#f59e0b;font-weight:800');
    console.log(diag.join('\n'));
    log('Salin BLOK DIAGNOSTIK di atas (klik kanan pesan → Copy message) dan kirim untuk perbaikan skrip.');
    log('Sementara itu: tambah via form manual → Sinkron & Metode → Produk manual via link (link + nama + harga + komisi).');
    return;
  }

  log(`Sumber data: ${strategyUsed} — ${out.name || '(tanpa nama)'}${out.itemId ? ` [itemId ${out.itemId}]` : ''}${out.price != null ? ` — harga Rp${out.price.toLocaleString('id-ID')}` : ' — harga tidak terbaca'}${out.sold != null ? ` — terjual ${out.sold}` : ''}`);
  if (!out.itemId) warn('itemId tidak terbaca — produk disimpan dengan id sintetis/nama. Bila URL halaman berpola /product/…/… atau …-i.shop.item, biasanya tetap terdeteksi server.');
  if (out.source === 'DOM (fallback)') warn('Data diambil dari DOM (judul/teks halaman) — verifikasi harga & angka terjual sebelum dipromosikan.');
  log('Komisi tidak ikut dikirim (tidak ada di halaman) — isi di aplikasi: Sinkron & Metode → Produk manual via link.');

  const appReady = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(APP_URL);
  if (!appReady) {
    warn('URL aplikasi XtraRadar tidak valid — jalankan aplikasi (start.bat) lalu ulangi.');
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
    warn('Gagal mengirim ke XtraRadar (aplikasi belum jalan / terblokir):', (e && e.message) || e);
    log('Data ditemukan tapi belum terkirim. Jalankan aplikasi (start.bat), lalu ulangi skrip ini.');
  }
})();