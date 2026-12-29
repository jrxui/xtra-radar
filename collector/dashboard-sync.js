/**
 * XtraRadar — Sinkronisasi Dashboard Shopee Affiliate (Komisi XTRA)
 * Versi collector: dashboard-1.0
 *
 * CARA PAKAI
 * 1. Buka https://affiliate.shopee.co.id/offer/product_offer (pastikan sudah login).
 * 2. Tekan F12 → tab Console. Jika Chrome meminta, ketik "allow pasting" lalu Enter.
 * 3. Tempel seluruh kode ini, tekan Enter. Proses hingga ±15 menit untuk 10.000 produk
 *    (200 halaman × 50); berhenti lebih awal bila produk di akunmu lebih sedikit.
 * 4. Jangan tutup / pindah halaman sampai muncul pesan "SINKRON BERHASIL".
 *
 * Catatan: skrip ini hanya membaca daftar penawaran dari dashboard akunmu sendiri
 * dan mengirim ringkasan produk ke aplikasi lokal XtraRadar di komputer ini.
 */
(async () => {
  'use strict';

  const APP_URL = '__XTRA_APP_URL__';
  const INGEST_URL = APP_URL + '/api/ingest';
  const LIST_TYPE_KOMISI_XTRA = 7;
  const PAGE_LIMIT = 50;
  const PAGE_DELAY_MIN = 2700;
  const PAGE_DELAY_EXTRA = 700;
  const MAX_OFFSET = 9950; // 200 halaman × 50 = 10.000 kandidat
  const COLLECTOR_VERSION = 'dashboard-1.2';

  const log = (...args) => console.log('%c[XtraRadar]', 'color:#65a30d;font-weight:700', ...args);
  const warn = (...args) => console.warn('[XtraRadar]', ...args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const setProgress = (patch) => {
    window.__xr_progress = { ...(window.__xr_progress || {}), ...patch, at: new Date().toISOString() };
  };
  setProgress({ running: true, phase: 'starting', pagesFetched: 0, products: 0, pagesExpected: null, error: null, sent: false });

  if (!/(^|\.)affiliate\.shopee\.co\.id$/i.test(location.hostname)) {
    alert('Buka dulu https://affiliate.shopee.co.id/offer/product_offer, lalu jalankan skrip ini di Console halaman dashboard Shopee Affiliate.');
    return;
  }
  if (!Array.isArray(window.webpackChunkaffiliate_network)) {
    window.__xr_progress = { running: false, phase: 'not-ready', error: 'Halaman dashboard belum selesai dimuat.' };
    alert('Halaman dashboard belum selesai dimuat. Tunggu sampai daftar produk tampil, lalu jalankan ulang skrip ini.');
    return;
  }

  /* ---------- 1. Cari instance API dashboard (tahan terhadap perubahan build) ---------- */
  function getRequire() {
    window.__xr_req__ = null;
    const chunkName = 'xr_collector_' + Date.now();
    window.webpackChunkaffiliate_network.push([[
      chunkName
    ], {}, function (req) { window.__xr_req__ = req; }]);
    return window.__xr_req__;
  }

  function findAffiliateApi(req) {
    const candidates = [];
    const factories = (req && req.m) || {};
    for (const key of Object.keys(factories)) {
      let src = '';
      try { src = String(factories[key]); } catch (e) { continue; }
      if (src.length > 4000 && src.includes('Affiliate-Program-Type') && src.includes('/api/v3')) {
        candidates.push(key);
      }
    }
    // cadangan: modul yang dikenal pada build saat ini
    candidates.push('99042');
    for (const id of candidates) {
      try {
        const mod = req(id);
        if (mod && mod.LT && typeof mod.LT.get === 'function') return mod.LT;
      } catch (e) { /* coba kandidat berikutnya */ }
    }
    return null;
  }

  let req;
  try {
    req = getRequire();
  } catch (e) {
    alert('Gagal mengakses runtime halaman: ' + e.message);
    return;
  }
  const api = req ? findAffiliateApi(req) : null;
  if (!api) {
    window.__xr_progress = { running: false, phase: 'no-api', error: 'Instance API dashboard tidak ditemukan.' };
    alert('Instance API dashboard tidak ditemukan. Pastikan halaman Penawaran Produk sudah terbuka penuh, lalu muat ulang halaman dan coba lagi.');
    return;
  }

  /* ---------- 2. Ambil & ringkas data produk ---------- */
  function toNumber(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function compactProduct(x) {
    const b = x.batch_item_for_item_card_full || {};
    const rating = b.item_rating || {};
    const ratingCountArr = Array.isArray(rating.rating_count) ? rating.rating_count : [];
    const images = Array.isArray(b.images) ? b.images : [];
    return {
      id: String(x.item_id || b.itemid || ''),
      name: String(b.name || '').replace(/\s+/g, ' ').trim(),
      shopName: String(b.shop_name || '').trim(),
      shopId: b.shopid != null ? String(b.shopid) : '',
      price: Math.round(toNumber(b.price) / 100000),
      rateSeller: String(x.seller_commission_rate || ''),
      rateDefault: String(x.default_commission_rate || ''),
      rateMax: String(x.max_commission_rate || ''),
      sold: Math.round(toNumber(b.sold)),
      soldText: String(b.sold_text || ''),
      historicalSold: Math.round(toNumber(b.historical_sold)),
      historicalSoldText: String(b.historical_sold_text || ''),
      ratingStar: toNumber(rating.rating_star),
      ratingCount: Math.round(toNumber(ratingCountArr[0])),
      reviewCount: Math.round(toNumber(b.cmt_count)),
      stock: Math.round(toNumber(b.stock)),
      likedCount: Math.round(toNumber(b.liked_count)),
      viewCount: Math.round(toNumber(b.view_count)),
      ctime: Math.round(toNumber(b.ctime)),
      catid: b.catid != null ? String(b.catid) : null,
      image: String(b.image || images[0] || ''),
      shopLocation: String(b.shop_location || ''),
      shopRating: toNumber(b.shop_rating),
      officialShop: !!(b.is_official_shop || b.show_official_shop_label),
      isFreeSample: !!x.is_free_sample,
      productLink: String(x.product_link || ''),
      longLink: String(x.long_link || '')
    };
  }

  async function fetchPage(offset) {
    const res = await api.get('/offer/product/list', {
      params: {
        list_type: LIST_TYPE_KOMISI_XTRA,
        sort_type: 1,
        page_offset: offset,
        page_limit: PAGE_LIMIT,
        client_type: 1
      },
      errorToast: false
    });
    return res && res.data ? res.data : res;
  }

  async function fetchPageWithRetry(offset) {
    try {
      return await fetchPage(offset);
    } catch (err) {
      const detail = err && err.response && err.response.data ? err.response.data : null;
      warn(`Halaman offset ${offset} gagal (${(err && err.message) || err}). Mencoba sekali lagi setelah 5 detik…`, detail || '');
      await sleep(5000);
      return fetchPage(offset);
    }
  }

  function downloadPayload(payload) {
    try {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const a = document.createElement('a');
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      a.href = URL.createObjectURL(blob);
      a.download = `xtra-radar-sync-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      log('File data dikirim ke folder Download:', a.download);
    } catch (e) {
      warn('Gagal membuat file unduhan:', e);
    }
  }

  /* ---------- 3. Iterasi halaman Komisi XTRA ---------- */
  const products = [];
  const seen = new Set();
  const failedOffsets = [];
  let pagesExpected = null;
  let pagesFetched = 0;
  let totalReported = null;
  let fatalError = null;

  log('Mulai sinkronisasi Komisi XTRA…');
  try {
    let offset = 0;
    while (offset <= MAX_OFFSET) {
      const data = await fetchPageWithRetry(offset);
      const list = Array.isArray(data && data.list) ? data.list : [];
      pagesFetched += 1;
      if (pagesFetched === 1) {
        totalReported = toNumber(data.total_count);
        const usable = Math.min(totalReported > 0 ? totalReported : 10000, MAX_OFFSET + PAGE_LIMIT);
        pagesExpected = Math.max(1, Math.ceil(usable / PAGE_LIMIT));
        log(`Total dilaporkan: ${totalReported || '—'} produk. Target ${pagesExpected} halaman × ${PAGE_LIMIT}.`);
      }
      for (const x of list) {
        if (!x || !x.item_id) continue;
        const p = compactProduct(x);
        if (!p.id || !p.name) continue;
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        products.push(p);
      }
      log(`Halaman ${pagesFetched}/${pagesExpected || '?'} selesai — ${list.length} item, total unik ${products.length}.`);
      setProgress({ phase: 'fetching', pagesFetched, pagesExpected, products: products.length, totalReported });
      offset += PAGE_LIMIT;
      const lastPageReached = pagesExpected && pagesFetched >= pagesExpected;
      const capReached = offset > MAX_OFFSET;
      if (lastPageReached || capReached || list.length === 0) break;
      await sleep(PAGE_DELAY_MIN + Math.floor(Math.random() * PAGE_DELAY_EXTRA));
    }
  } catch (err) {
    fatalError = err;
    failedOffsets.push('berhenti: ' + ((err && err.message) || String(err)));
    setProgress({ phase: 'stopped-early', error: (err && err.message) || String(err), pagesFetched, products: products.length });
    warn('Sinkronisasi terhenti lebih awal:', err && err.response && err.response.data ? err.response.data : ((err && err.message) || err));
  }
  setProgress({ phase: 'sending', pagesFetched, pagesExpected, products: products.length, totalReported });

  const payload = {
    source: 'dashboard-komisi-xtra',
    capturedAt: new Date().toISOString(),
    meta: {
      pagesExpected: pagesExpected,
      pagesFetched: pagesFetched,
      failedPages: failedOffsets,
      totalReported: totalReported,
      collectorVersion: COLLECTOR_VERSION
    },
    products: products
  };
  window.__xr_last_payload = payload;

  if (!products.length) {
    setProgress({ running: false, phase: 'empty', products: 0, error: fatalError ? ((fatalError && fatalError.message) || String(fatalError)) : 'Tidak ada produk yang berhasil diambil.' });
    alert('Tidak ada produk yang berhasil diambil. Cek Console untuk detail, lalu muat ulang dashboard dan coba lagi.');
    return;
  }

  log(`Mengirim ${products.length} produk ke ${INGEST_URL} …`);
  let sent = false;
  let lastError = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000); // payload s.d. 10.000 produk ±8 MB
    const res = await fetch(INGEST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* bukan JSON */ }
    if (!res.ok) {
      throw new Error((json && (json.message || json.error)) || ('HTTP ' + res.status + ': ' + text.slice(0, 160)));
    }
    sent = true;
    const s = (json && json.summary) || {};
    setProgress({ running: false, phase: 'done', sent: true, pagesFetched, products: products.length, summary: s });
    console.log('%c✓ SINKRON BERHASIL', 'color:#16a34a;font-size:14px;font-weight:800',
      `— ${json.ingested} produk terkirim. Radar: ${s.trackedCount} produk | Trending: ${s.trendingCount} | Berpotensi: ${s.potentialCount} | Snapshot ke-${s.snapshotCount}.`);
    if (failedOffsets.length) warn('Catatan: ada halaman gagal:', failedOffsets);
    log('Buka / refresh http://localhost:8787 untuk melihat hasilnya.');
  } catch (err) {
    lastError = err;
    setProgress({ running: false, phase: 'send-failed', sent: false, error: (err && err.message) || String(err), pagesFetched, products: products.length });
    warn('Gagal mengirim langsung ke aplikasi lokal:', (err && err.message) || err);
    warn('Jangan tutup halaman ini. Data akan diunduh sebagai file JSON; impor file tersebut lewat tab "Sinkron & Metode" di aplikasi.');
    downloadPayload(payload);
    alert('Tidak bisa mengirim langsung ke XtraRadar (mungkin aplikasi belum berjalan atau browser memblokir akses lokal).\n\nData sudah diunduh sebagai file JSON. Buka http://localhost:8787 → tab "Sinkron & Metode" → "Impor file JSON".');
  }

  if (sent && failedOffsets.length) {
    warn('Sinkron selesai sebagian. Halaman gagal:', failedOffsets.join(', '));
  }
  if (!sent && lastError) {
    console.error('[XtraRadar] Detail kegagalan:', lastError);
  }
})();
