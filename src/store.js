'use strict';

const fs = require('fs');
const path = require('path');
const { parseRate, fmtCompact } = require('./scoring');
const { categorize } = require('./categories');
const { parseNumber } = require('./csv');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const MAX_SNAPSHOTS = 150;
// Budget total entri metrik antar-snapshot (±13 MB) — penting saat pool mencapai 10.000 produk.
const MAX_SNAPSHOT_ENTRIES = 120000;

function trimSnapshots(store) {
  if (store.snapshots.length > MAX_SNAPSHOTS) {
    store.snapshots = store.snapshots.slice(store.snapshots.length - MAX_SNAPSHOTS);
  }
  const counts = store.snapshots.map((s) => (s.items ? Object.keys(s.items).length : 0));
  let entries = counts.reduce((a, b) => a + b, 0);
  let i = 0;
  while (entries > MAX_SNAPSHOT_ENTRIES && i < store.snapshots.length - 1) {
    entries -= counts[i];
    i += 1;
  }
  if (i > 0) store.snapshots = store.snapshots.slice(i);
}

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadStore() {
  ensureDataDir();
  if (!fs.existsSync(STORE_FILE)) {
    return { version: 1, updatedAt: null, catalog: {}, snapshots: [] };
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') throw new Error('format tidak dikenal');
    data.catalog = data.catalog && typeof data.catalog === 'object' ? data.catalog : {};
    data.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
    return data;
  } catch (err) {
    console.error('[store] Gagal membaca store.json:', err.message);
    // Jangan hapus file rusak; mulai dengan store kosong tapi simpan cadangan.
    try {
      const backup = path.join(DATA_DIR, `store.corrupt.${Date.now()}.json`);
      fs.copyFileSync(STORE_FILE, backup);
      console.error('[store] Cadangan file rusak disimpan di', backup);
    } catch (_) { /* abaikan */ }
    return { version: 1, updatedAt: null, catalog: {}, snapshots: [] };
  }
}

function saveStore(store) {
  ensureDataDir();
  store.updatedAt = new Date().toISOString();
  const tmp = STORE_FILE + '.tmp';
  const json = JSON.stringify(store);
  fs.writeFileSync(tmp, json, 'utf8');
  try {
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    fs.writeFileSync(STORE_FILE, json, 'utf8');
    try { fs.unlinkSync(tmp); } catch (_) { /* abaikan */ }
  }
}

function pickNum(...vals) {
  for (const v of vals) {
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function parseBool(v) {
  return v === true || v === 1 || v === 'true' || v === '1';
}

function toIsoOrNull(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/**
 * Normalisasi produk mentah (dari collector dashboard / Open API / impor) ke bentuk katalog standar.
 */
function normalizeProduct(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? raw.itemId ?? raw.item_id ?? '').trim();
  const name = String(raw.name ?? raw.productName ?? raw.product_name ?? '').replace(/\s+/g, ' ').trim();
  if (!id || !name) return null;

  let price = Math.round(pickNum(raw.price, 0));
  if (price < 0) price = 0;

  const rateSellerRaw = raw.rateSeller ?? raw.sellerCommissionRate ?? raw.seller_commission_rate ?? null;
  const rateDefaultRaw = raw.rateDefault ?? raw.defaultCommissionRate ?? raw.default_commission_rate ?? null;
  const rateMaxRaw = raw.rateMax ?? raw.maxCommissionRate ?? raw.max_commission_rate ?? null;

  let commissionRate = Number(raw.commissionRate);
  if (!Number.isFinite(commissionRate) || commissionRate <= 0) commissionRate = parseRate(rateSellerRaw);
  if (!(commissionRate > 0)) commissionRate = parseRate(rateDefaultRaw);
  if (!(commissionRate > 0)) commissionRate = parseRate(rateMaxRaw);
  if (!Number.isFinite(commissionRate) || commissionRate < 0) commissionRate = 0;
  commissionRate = Math.round(commissionRate * 100) / 100;

  let estCommission = Math.round(pickNum(raw.estCommission, 0));
  if (!(estCommission > 0) && price > 0 && commissionRate > 0) {
    estCommission = Math.round((price * commissionRate) / 100);
  }

  let rateLabel = '';
  if (typeof rateSellerRaw === 'string' && rateSellerRaw.includes('%')) rateLabel = rateSellerRaw.trim();
  else if (typeof raw.rateLabel === 'string' && raw.rateLabel) rateLabel = raw.rateLabel.trim();
  if (!rateLabel) rateLabel = `${String(commissionRate).replace('.', ',')}%`;

  let sold = Math.max(0, Math.round(pickNum(raw.sold, raw.sales, 0)));
  let historicalSold = Math.max(0, Math.round(pickNum(raw.historicalSold, raw.historical_sold, raw.sales, sold, 0)));
  if (historicalSold < sold) historicalSold = sold;

  const ratingStar = Math.max(0, Math.min(5, pickNum(raw.ratingStar, raw.rating_star, 0)));
  const ratingCount = Math.max(0, Math.round(pickNum(raw.ratingCount, raw.rating_count, 0)));
  const reviewCount = Math.max(0, Math.round(pickNum(raw.reviewCount, raw.cmt_count, 0)));
  const stock = Math.max(0, Math.round(pickNum(raw.stock, 0)));
  const likedCount = Math.max(0, Math.round(pickNum(raw.likedCount, raw.liked_count, 0)));
  const viewCount = Math.max(0, Math.round(pickNum(raw.viewCount, raw.view_count, 0)));

  let ctime = Math.round(pickNum(raw.ctime, 0));
  if (!ctime && raw.listedAt) {
    const ms = Date.parse(raw.listedAt);
    if (Number.isFinite(ms)) ctime = Math.round(ms / 1000);
  }

  const catid = raw.catid != null && raw.catid !== '' ? String(raw.catid) : null;
  const image = raw.image || '';
  const imageUrl = raw.imageUrl || raw.image_url || (image ? `https://down-aka-id.img.susercontent.com/${String(image).replace(/\.(webp|jpg|jpeg|png)$/i, '')}.webp` : '');
  const productLink = raw.productLink || raw.product_link || '';
  const longLink = raw.longLink || raw.long_link || raw.offerLink || raw.offer_link || productLink;

  const shopName = String(raw.shopName ?? raw.shop_name ?? '').replace(/\s+/g, ' ').trim();
  const shopId = raw.shopId != null ? String(raw.shopId) : (raw.shopid != null ? String(raw.shopid) : '');

  return {
    id,
    name,
    shopName,
    shopId,
    price,
    commissionRate,
    rateLabel,
    rateSellerRaw: typeof rateSellerRaw === 'string' ? rateSellerRaw : null,
    rateDefaultRaw: typeof rateDefaultRaw === 'string' ? rateDefaultRaw : null,
    rateMaxRaw: typeof rateMaxRaw === 'string' ? rateMaxRaw : null,
    estCommission,
    sold,
    soldText: (raw.soldText || raw.sold_text || '').trim() || fmtCompact(sold),
    historicalSold,
    historicalSoldText: (raw.historicalSoldText || raw.historical_sold_text || '').trim() || fmtCompact(historicalSold),
    ratingStar,
    ratingCount,
    reviewCount,
    stock,
    likedCount,
    viewCount,
    ctime,
    catid,
    image: typeof image === 'string' ? image : '',
    imageUrl,
    shopLocation: (raw.shopLocation || raw.shop_location || '').trim() || null,
    shopRating: pickNum(raw.shopRating, raw.shop_rating, 0),
    officialShop: parseBool(raw.officialShop ?? raw.official_shop ?? raw.is_official_shop),
    isFreeSample: parseBool(raw.isFreeSample ?? raw.is_free_sample),
    productLink,
    longLink,
    categoryHint: raw.category || raw.categoryHint || null,
    sourceType: raw.sourceType || null,
    isManual: parseBool(raw.isManual ?? raw.manual),
    manualAddedAt: typeof raw.manualAddedAt === 'string' && raw.manualAddedAt ? raw.manualAddedAt : null,
    importedAt: new Date().toISOString()
  };
}

function sourceLabelShort(source) {
  switch (String(source || '')) {
    case 'dashboard-komisi-xtra': return 'Dashboard Komisi XTRA';
    case 'openapi-product-offer': return 'Open API';
    case 'import-csv': return 'Impor CSV';
    case 'manual-product': return 'Produk Manual';
    case 'import-file': return 'Impor file';
    default: return source || 'Tidak diketahui';
  }
}

/* ------------------------- produk manual via link ------------------------- */

function badPayload(message) {
  const err = new Error(message);
  err.code = 'BAD_PAYLOAD';
  return err;
}

/** Parse URL produk Shopee → { shopId, itemId } | { shortLink: true } | { unparsed: true } | null. */
function parseShopeeProductUrl(url) {
  const s = String(url == null ? '' : url).trim();
  if (!/^https?:\/\//i.test(s)) return null;
  if (/^https?:\/\/s\.shopee\.[a-z.]+\//i.test(s)) return { shortLink: true };
  if (!/shopee\.[a-z.]+\//i.test(s)) return null;
  const m = s.match(/\/product\/(\d+)\/(\d+)/i) || s.match(/-i\.(\d+)\.(\d+)/i);
  if (m) return { shopId: m[1], itemId: m[2] };
  return { unparsed: true };
}

function manualHash(str) {
  let h = 0x811c9dc5;
  const s = String(str == null ? '' : str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(36);
}

function manualSlug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

function coreOf(prod) {
  return { p: prod.price, r: prod.commissionRate, s: prod.sold, h: prod.historicalSold, st: prod.stock, rt: prod.ratingStar, rc: prod.ratingCount };
}

function numOr(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === '') return fallback;
  const n = parseNumber(v);
  return n != null ? n : fallback;
}

/**
 * Tambah/perbarui produk manual (via link Shopee atau form).
 * Field yang tidak dikirim di-merge dari entri yang sudah ada (mis. isi komisi
 * saja tanpa mengirim ulang nama/harga). Setiap upsert membuat snapshot baru
 * 'manual-product' yang membawa pool snapshot sebelumnya — sehingga produk
 * manual langsung tampil di radar, dan sinkron berikutnya tetap membawanya
 * (lihat carryover di ingestPayload).
 * @param {{persist?: boolean}} [opts] persist:false untuk pengujian offline
 */
function upsertManualProduct(store, raw, opts = {}) {
  if (!store || !store.catalog) throw badPayload('Store tidak valid.');
  if (!raw || typeof raw !== 'object') throw badPayload('Payload produk tidak valid.');

  const urlRaw = String(raw.url ?? raw.link ?? raw.productLink ?? '').trim();
  const parsed = urlRaw ? parseShopeeProductUrl(urlRaw) : null;
  if (parsed && parsed.shortLink) {
    throw badPayload('Link pendek (s.shopee.co.id/…) tidak bisa diurai tanpa request ke Shopee. Buka link itu dulu di browser (akan otomatis redirect), lalu tempel URL akhirnya — atau jalankan skrip grab produk di halaman tersebut.');
  }
  const url = parsed && !parsed.shortLink && !parsed.unparsed ? urlRaw : (/^https?:\/\//i.test(urlRaw) && /shopee\./i.test(urlRaw) ? urlRaw : '');

  let id = String(raw.itemId ?? raw.id ?? '').trim();
  if (!id && parsed && parsed.itemId) id = parsed.itemId;
  const shopId = String(raw.shopId ?? '').trim() || (parsed && parsed.shopId) || '';
  const name = String(raw.name ?? raw.productName ?? '').replace(/\s+/g, ' ').trim();
  if (!id && !name) throw badPayload('Produk butuh link Shopee (atau itemId) dan/atau nama.');
  if (!id) id = `man_${manualSlug(name)}_${manualHash(`${name}|${url}`)}`;

  const ex = store.catalog[id] || null;
  const finalName = name || (ex ? ex.name : '');
  if (!finalName) throw badPayload('Nama produk wajib diisi.');

  const price = Math.max(0, Math.round(numOr(raw.price, ex ? ex.price : 0) || 0));
  const rateInput = raw.commissionRate !== undefined && raw.commissionRate !== null && String(raw.commissionRate).trim() !== ''
    ? parseRate(raw.commissionRate)
    : null;
  const commissionRate = Math.max(0, Math.min(100, Math.round((rateInput != null ? rateInput : (ex ? ex.commissionRate : 0) || 0) * 100) / 100));
  const sold = Math.max(0, Math.round(numOr(raw.sold, ex ? ex.sold : 0) || 0));
  const historicalSold = Math.max(sold, Math.round(numOr(raw.historicalSold, ex ? ex.historicalSold : 0) || 0));
  const ratingStar = Math.max(0, Math.min(5, Math.round(Math.max(0, Math.min(5, numOr(raw.ratingStar, ex ? ex.ratingStar : 0) || 0)) * 10) / 10));
  const stock = raw.stock !== undefined && raw.stock !== null && String(raw.stock).trim() !== ''
    ? Math.max(0, Math.round(numOr(raw.stock, 1)))
    : Math.max(1, Math.round((ex ? ex.stock : 1) || 1));

  const prod = normalizeProduct({
    id,
    name: finalName,
    price,
    commissionRate,
    sold,
    historicalSold,
    ratingStar,
    stock,
    shopName: String(raw.shopName ?? '').trim() || (ex ? ex.shopName : '') || '',
    shopId: shopId || (ex ? ex.shopId : '') || '',
    imageUrl: String(raw.imageUrl ?? raw.image ?? '').trim() || (ex ? ex.imageUrl : '') || '',
    productLink: url || (ex ? ex.productLink : '') || '',
    longLink: url || (ex ? ex.longLink : '') || '',
    catid: raw.catid != null && raw.catid !== '' ? String(raw.catid) : (ex ? ex.catid : null),
    ctime: numOr(raw.ctime, ex ? ex.ctime : 0) || 0,
    categoryHint: ex ? ex.categoryHint : null,
    sourceType: 'manual',
    isManual: true,
    manualAddedAt: (ex && ex.manualAddedAt) || new Date().toISOString()
  });

  store.catalog[id] = prod;

  const prev = store.snapshots.length ? store.snapshots[store.snapshots.length - 1] : null;
  const items = prev && prev.items ? Object.assign({}, prev.items) : {};
  items[id] = coreOf(prod);
  const now = new Date();
  const snapshot = {
    id: `snap_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    source: 'manual-product',
    sourceLabel: sourceLabelShort('manual-product'),
    capturedAt: now.toISOString(),
    receivedAt: now.toISOString(),
    productCount: Object.keys(items).length,
    meta: {
      pagesExpected: null,
      pagesFetched: null,
      failedPages: [],
      partial: false,
      note: prev
        ? `Penambahan produk manual (${ex ? 'perbaruan' : 'baru'}) — pool ${Object.keys(prev.items || {}).length} produk dari snapshot sebelumnya ikut terbawa.`
        : 'Penambahan produk manual via link.',
      collectorVersion: 'manual-1.0',
      manualId: id,
      carriedManual: 0
    },
    items
  };
  store.snapshots.push(snapshot);
  store.snapshots.sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
  trimSnapshots(store);
  if (opts.persist !== false) saveStore(store);

  return {
    product: prod,
    updated: !!ex,
    eligible: prod.price > 0 && prod.commissionRate > 0 && prod.stock > 0,
    pendingCommission: !(prod.commissionRate > 0),
    snapshotId: snapshot.id
  };
}

function countManual(store) {
  return Object.values(store.catalog || {}).filter((p) => p && p.isManual).length;
}

function listManualProducts(store) {
  const latest = store.snapshots && store.snapshots.length ? store.snapshots[store.snapshots.length - 1] : null;
  return Object.values(store.catalog || {})
    .filter((p) => p && p.isManual)
    .map((p) => ({
      id: p.id,
      name: p.name,
      price: p.price,
      commissionRate: p.commissionRate,
      sold: p.sold,
      historicalSold: p.historicalSold,
      ratingStar: p.ratingStar,
      stock: p.stock,
      imageUrl: p.imageUrl || '',
      productLink: p.longLink || p.productLink || '',
      shopName: p.shopName || '',
      manualAddedAt: p.manualAddedAt || p.importedAt || null,
      eligible: p.price > 0 && p.commissionRate > 0 && p.stock > 0,
      pendingCommission: !(p.commissionRate > 0),
      inLatestSnapshot: !!(latest && latest.items && latest.items[p.id])
    }))
    .sort((a, b) => String(b.manualAddedAt || '').localeCompare(String(a.manualAddedAt || '')));
}

/** Hapus produk manual (hanya yang ber-flag isManual; produk hasil sinkron tidak tersentuh). */
function deleteManualProduct(store, { id = null, all = false } = {}, opts = {}) {
  const ids = all
    ? Object.keys(store.catalog).filter((cid) => store.catalog[cid] && store.catalog[cid].isManual)
    : (id ? [String(id)] : []);
  if (!ids.length) return { deleted: 0, remaining: countManual(store) };
  let deleted = 0;
  for (const cid of ids) {
    if (store.catalog[cid] && store.catalog[cid].isManual) {
      delete store.catalog[cid];
      deleted += 1;
    }
  }
  const latest = store.snapshots.length ? store.snapshots[store.snapshots.length - 1] : null;
  if (latest && latest.items) {
    for (const cid of ids) {
      if (latest.items[cid]) delete latest.items[cid];
    }
    latest.productCount = Object.keys(latest.items).length;
  }
  if (opts.persist !== false) saveStore(store);
  return { deleted, remaining: countManual(store) };
}

/**
 * Masukkan payload hasil sinkron ke store.
 * @returns {{snapshot: object, ingested: number, skipped: number, duplicates: number}}
 */
function ingestPayload(store, payload, opts = {}) {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('Payload tidak valid.');
    err.code = 'BAD_PAYLOAD';
    throw err;
  }
  const list = Array.isArray(payload) ? payload : payload.products;
  if (!Array.isArray(list)) {
    const err = new Error('Field "products" harus berupa array.');
    err.code = 'BAD_PAYLOAD';
    throw err;
  }
  if (list.length === 0) {
    const err = new Error('Daftar produk kosong.');
    err.code = 'BAD_PAYLOAD';
    throw err;
  }
  if (list.length > 12000) {
    const err = new Error('Terlalu banyak produk dalam satu payload (maks 12000).');
    err.code = 'BAD_PAYLOAD';
    throw err;
  }

  const now = new Date();
  let skipped = 0;
  let duplicates = 0;
  const map = new Map();
  for (const raw of list) {
    const prod = normalizeProduct(raw);
    if (!prod) { skipped += 1; continue; }
    if (map.has(prod.id)) duplicates += 1;
    map.set(prod.id, prod);
  }
  if (map.size === 0) {
    const err = new Error('Tidak ada produk valid (butuh id dan nama).');
    err.code = 'BAD_PAYLOAD';
    throw err;
  }

  const sourceInput = Array.isArray(payload) ? 'import-file' : String(payload.source || 'import-file');
  const source = sourceInput === 'dashboard-komisi-xtra' || sourceInput === 'openapi-product-offer' || sourceInput === 'import-csv' || sourceInput === 'manual-product' || sourceInput === 'import-file'
    ? sourceInput
    : 'import-file';

  let capturedAt = toIsoOrNull(Array.isArray(payload) ? null : payload.capturedAt) || now.toISOString();
  // Tolak waktu yang jauh di masa depan (clock skew) agar urutan snapshot tidak rusak.
  if (new Date(capturedAt).getTime() > now.getTime() + 15 * 60 * 1000) capturedAt = now.toISOString();

  const metaIn = (!Array.isArray(payload) && payload.meta && typeof payload.meta === 'object') ? payload.meta : {};
  const pagesExpected = Number.isFinite(Number(metaIn.pagesExpected)) ? Number(metaIn.pagesExpected) : null;
  const pagesFetched = Number.isFinite(Number(metaIn.pagesFetched)) ? Number(metaIn.pagesFetched) : null;
  const failedPages = Array.isArray(metaIn.failedPages) ? metaIn.failedPages.slice(0, 50) : [];

  // Hindari duplikat persis (sumber, waktu koleksi, jumlah, dan set id sama) —
  // mis. file JSON yang sama diimpor ulang atau dikirim ulang setelah koneksi putus.
  const existing = store.snapshots.find((snap) => snap
    && snap.source === source
    && snap.capturedAt === capturedAt
    && snap.productCount === map.size
    && snap.items
    && Object.keys(snap.items).length === map.size
    && Object.keys(snap.items).every((id) => map.has(id)));
  if (existing) {
    return { snapshot: existing, ingested: map.size, skipped, duplicates, alreadyExists: true };
  }

  const items = {};
  for (const [id, prod] of map.entries()) {
    store.catalog[id] = prod;
    items[id] = coreOf(prod);
  }

  // Carryover produk manual yang tidak ada di payload, agar tidak hilang dari
  // radar setelah sinkron berikutnya. Bila produk manual ikut muncul di payload,
  // data sinkron yang menang (sold aktual → momentum aktual mulai terukur).
  let carriedManual = 0;
  for (const [cid, cprod] of Object.entries(store.catalog)) {
    if (cprod && cprod.isManual && !items[cid]) {
      items[cid] = coreOf(cprod);
      carriedManual += 1;
    }
  }

  const snapshot = {
    id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    source,
    sourceLabel: sourceLabelShort(source),
    capturedAt,
    receivedAt: now.toISOString(),
    productCount: Object.keys(items).length,
    meta: {
      pagesExpected,
      pagesFetched,
      failedPages,
      partial: pagesExpected != null && pagesFetched != null ? pagesFetched < pagesExpected : false,
      note: typeof metaIn.note === 'string' ? metaIn.note.slice(0, 300) : null,
      collectorVersion: metaIn.collectorVersion || null,
      carriedManual
    },
    items
  };

  store.snapshots.push(snapshot);
  store.snapshots.sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
  trimSnapshots(store);
  if (opts.persist !== false) saveStore(store);

  return { snapshot, ingested: map.size, skipped, duplicates, alreadyExists: false, carriedManual };
}

function getLatestSnapshot(store) {
  return store.snapshots.length ? store.snapshots[store.snapshots.length - 1] : null;
}

module.exports = {
  DATA_DIR,
  STORE_FILE,
  loadStore,
  saveStore,
  normalizeProduct,
  ingestPayload,
  getLatestSnapshot,
  sourceLabelShort,
  parseShopeeProductUrl,
  upsertManualProduct,
  listManualProducts,
  deleteManualProduct
};
