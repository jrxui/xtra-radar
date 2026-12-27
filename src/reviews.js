'use strict';

/**
 * Penyimpanan kumpulan ulasan untuk fitur Konten (video + caption).
 * Data terpisah dari store.json → data/reviews.json.
 *
 * Bentuk store:
 * {
 *   version: 1,
 *   updatedAt: ISO|null,
 *   products: {
 *     [key]: { key, productId|null, name, link, importedAt, updatedAt,
 *              reviews: [{ reviewer, rating, text, videoUrl, date, likedCount, sig }] }
 *   }
 * }
 */

const fs = require('fs');
const path = require('path');
const { parseDelimited, normHeader } = require('./csv');

const DATA_DIR = path.join(__dirname, '..', 'data');
const REVIEWS_FILE = path.join(DATA_DIR, 'reviews.json');
const MAX_REVIEWS_PER_PRODUCT = 500;
const MAX_TEXT = 2000;

function makeEmpty() {
  return { version: 1, updatedAt: null, products: {} };
}

function loadReviews() {
  try {
    if (!fs.existsSync(REVIEWS_FILE)) return makeEmpty();
    const raw = fs.readFileSync(REVIEWS_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.products || typeof data.products !== 'object') {
      throw new Error('format tidak dikenal');
    }
    return data;
  } catch (err) {
    console.error('[reviews] Gagal membaca reviews.json:', err.message);
    try {
      const backup = path.join(DATA_DIR, `reviews.corrupt.${Date.now()}.json`);
      if (fs.existsSync(REVIEWS_FILE)) fs.copyFileSync(REVIEWS_FILE, backup);
      console.error('[reviews] Cadangan file rusak disimpan di', backup);
    } catch (_) { /* abaikan */ }
    return makeEmpty();
  }
}

function saveReviews(data) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    data.updatedAt = new Date().toISOString();
    const tmp = REVIEWS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    try {
      fs.renameSync(tmp, REVIEWS_FILE);
    } catch (_) {
      fs.writeFileSync(REVIEWS_FILE, JSON.stringify(data), 'utf8');
      try { fs.unlinkSync(tmp); } catch (_) { /* abaikan */ }
    }
  } catch (err) {
    console.error('[reviews] Gagal menyimpan reviews.json:', err.message);
  }
}

/* ----------------------------- normalisasi ----------------------------- */

function str(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}

function slugify(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function safeHttpUrl(v) {
  const s = String(v == null ? '' : v).trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function parseRating(v) {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).replace(',', '.');
  const n = Number.parseFloat(s.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(5, Math.round(n * 10) / 10));
}

function parseDate(v) {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : s.slice(0, 40);
}

function reviewSig(r) {
  return [r.rating == null ? '' : r.rating, r.reviewer, String(r.text).slice(0, 120), r.videoUrl].join('|');
}

/** Normalisasi satu baris ulasan mentah; null bila tidak punya teks maupun video. */
function normalizeReview(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = str(raw.text ?? raw.review ?? raw.ulasan ?? raw.komentar ?? raw.isi).slice(0, MAX_TEXT);
  const videoUrl = safeHttpUrl(raw.videoUrl ?? raw.video_url ?? raw.video ?? raw.linkVideo ?? raw.link_video ?? raw.urlVideo);
  if (!text && !videoUrl) return null;
  const liked = Number(raw.likedCount ?? raw.liked_count ?? raw.suka);
  return {
    reviewer: str(raw.reviewer ?? raw.penulis ?? raw.user ?? raw.akun).slice(0, 80) || null,
    rating: parseRating(raw.rating ?? raw.bintang ?? raw.star ?? raw.stars),
    text,
    videoUrl: videoUrl || null,
    date: parseDate(raw.date ?? raw.tanggal ?? raw.tgl),
    likedCount: Number.isFinite(liked) ? Math.max(0, Math.round(liked)) : 0
  };
}

/** Produk kunci: pakai productId bila ada, selain itu slug nama+link. */
function productKey(raw) {
  const productId = str(raw.productId ?? raw.product_id ?? raw.item_id ?? raw.itemId ?? raw.id);
  if (productId) return productId;
  const name = str(raw.name ?? raw.productName ?? raw.product_name ?? raw.product ?? raw.nama ?? raw.produk);
  const link = safeHttpUrl(raw.productLink ?? raw.product_link ?? raw.link ?? raw.url);
  const slug = slugify(`${name}|${link}`);
  return slug || '';
}

function productName(raw) {
  return str(raw.name ?? raw.productName ?? raw.product_name ?? raw.product ?? raw.nama ?? raw.produk);
}

function productLink(raw) {
  return safeHttpUrl(raw.productLink ?? raw.product_link ?? raw.link ?? raw.url ?? raw.linkProduk);
}

/**
 * Impor payload ulasan ke store (dimutasi).
 * Bentuk yang diterima:
 *  a) { products: [ { name/id/link?, reviews: [ ... ] } ] } atau array produk langsung
 *  b) { name, reviews: [ ... ] } tunggal
 *  c) array datar baris ulasan: [ { product/name, review/text, rating, video, ... } ]
 * @returns {{imported:number, duplicates:number, skipped:number, products:Array<{key,name,reviewCount,videoCount}>, capped:boolean}}
 */
function importReviews(store, payload) {
  if (!store || typeof store !== 'object' || !store.products) throw new Error('store tidak valid');
  let productBlocks = [];
  let flatRows = null;

  if (Array.isArray(payload)) {
    // Campuran boleh: elemen dengan field `reviews` = blok produk; selain itu = baris ulasan datar.
    const asProducts = [];
    const asFlat = [];
    for (const p of payload) {
      if (p && typeof p === 'object' && Array.isArray(p.reviews)) asProducts.push(p);
      else asFlat.push(p);
    }
    productBlocks = asProducts;
    if (asFlat.length) flatRows = asFlat;
  } else if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.products)) productBlocks = payload.products;
    else if (Array.isArray(payload.reviews)) productBlocks = [payload];
    else flatRows = [payload];
  }

  // Baris datar → kelompokkan per produk
  if (flatRows && flatRows.length) {
    const groups = new Map();
    for (const row of flatRows) {
      if (!row || typeof row !== 'object') continue;
      const key = productKey(row);
      if (!key) continue;
      if (!groups.has(key)) {
        groups.set(key, { key, productId: /^\d+$/.test(key) ? key : null, name: productName(row) || key, link: productLink(row), reviews: [] });
      }
      const g = groups.get(key);
      const r = normalizeReview(row);
      if (r) g.reviews.push(r);
    }
    productBlocks = productBlocks.concat([...groups.values()].filter((g) => g.reviews.length));
  }

  let imported = 0;
  let duplicates = 0;
  let skipped = 0;
  let capped = false;
  const touched = [];

  for (const block of productBlocks) {
    if (!block || typeof block !== 'object') { skipped += 1; continue; }
    const name = productName(block);
    const key = productKey(block);
    if (!key) { skipped += 1; continue; }
    const list = Array.isArray(block.reviews) ? block.reviews : [];
    if (!list.length) { skipped += 1; continue; }

    if (!store.products[key]) {
      store.products[key] = {
        key,
        productId: /^\d+$/.test(key) ? key : null,
        name: name || key,
        link: productLink(block),
        importedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        reviews: []
      };
    }
    const entry = store.products[key];
    if (name && (!entry.name || entry.name === key)) entry.name = name;
    const link = productLink(block);
    if (link && !entry.link) entry.link = link;

    const seen = new Set(entry.reviews.map((r) => r.sig));
    for (const raw of list) {
      const r = normalizeReview(raw);
      if (!r) { skipped += 1; continue; }
      const sig = reviewSig(r);
      if (seen.has(sig)) { duplicates += 1; continue; }
      if (entry.reviews.length >= MAX_REVIEWS_PER_PRODUCT) { capped = true; continue; }
      seen.add(sig);
      entry.reviews.push({ ...r, sig });
      imported += 1;
    }
    entry.updatedAt = new Date().toISOString();
    touched.push({ key, name: entry.name, reviewCount: entry.reviews.length, videoCount: entry.reviews.filter((r) => r.videoUrl).length });
  }

  return { imported, duplicates, skipped, capped, products: touched };
}

/* ----------------------------- CSV ulasan ----------------------------- */

const REVIEW_HEADER_ALIASES = {
  product: ['produk', 'product', 'nama', 'name', 'namaproduk', 'productname', 'namaprodukviral'],
  productId: ['productid', 'product_id', 'itemid', 'idproduk', 'id'],
  link: ['link', 'linkproduk', 'productlink', 'url', 'producturl'],
  text: ['ulasan', 'review', 'text', 'komentar', 'isiulasan', 'reviewtext'],
  rating: ['rating', 'bintang', 'star', 'stars', 'ratingstar'],
  videoUrl: ['video', 'videourl', 'linkvideo', 'urlvideo', 'video_review', 'videoreview'],
  reviewer: ['reviewer', 'penulis', 'namareviewer', 'user', 'akun', 'pengulas'],
  date: ['tanggal', 'date', 'tgl', 'ulasantanggal'],
  likedCount: ['likedcount', 'suka', 'likes', 'terbanyak']
};

const NORMALIZED_REVIEW_ALIASES = {};
for (const [field, aliases] of Object.entries(REVIEW_HEADER_ALIASES)) {
  NORMALIZED_REVIEW_ALIASES[field] = aliases.map((a) => normHeader(a));
}

function buildReviewHeaderMap(headerRow) {
  const map = {};
  const used = new Set();
  headerRow.forEach((cell, idx) => {
    const key = normHeader(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(NORMALIZED_REVIEW_ALIASES)) {
      if (used.has(field)) continue;
      if (aliases.includes(key)) {
        map[idx] = field;
        used.add(field);
        break;
      }
    }
  });
  return map;
}

/** Parse CSV flat ulasan → payload produk untuk importReviews. */
function parseReviewsCsv(text) {
  const clean = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  if (!clean.trim()) return { ok: false, error: 'EMPTY', message: 'File CSV kosong.' };
  const { delimiter, rows } = parseDelimited(clean);
  if (rows.length < 2) return { ok: false, error: 'NO_ROWS', message: 'CSV hanya berisi baris judul. Butuh minimal satu baris ulasan.' };
  const headerMap = buildReviewHeaderMap(rows[0]);
  const mapped = Object.values(headerMap);
  if (!mapped.includes('text') && !mapped.includes('videoUrl')) {
    return { ok: false, error: 'NO_HEADER', message: 'Kolom ulasan/video tidak dikenali. Header yang dikenal: produk, id, link, ulasan/review/text, rating, video/video_url, reviewer, tanggal.' };
  }
  const hasProduct = mapped.includes('product') || mapped.includes('productId');
  if (!hasProduct) {
    return { ok: false, error: 'NO_HEADER', message: 'Kolom produk tidak dikenali. Tambahkan kolom "produk" (atau product/name/id) agar ulasan terkelompok per produk.' };
  }
  const groups = new Map();
  let skipped = 0;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const raw = {};
    for (const [idx, field] of Object.entries(headerMap)) raw[field] = row[Number(idx)];
    const review = normalizeReview(raw);
    if (!review) { skipped += 1; continue; }
    const name = str(raw.product) || str(raw.productId);
    const key = productKey({ productId: raw.productId, name: raw.product, link: raw.link });
    if (!key) { skipped += 1; continue; }
    if (!groups.has(key)) groups.set(key, { key, productId: /^\d+$/.test(key) ? key : null, name: name || key, link: safeHttpUrl(raw.link), reviews: [] });
    groups.get(key).reviews.push(review);
  }
  const products = [...groups.values()].filter((g) => g.reviews.length);
  if (!products.length) {
    return { ok: false, error: 'NO_VALID_ROWS', message: `Tidak ada baris ulasan valid.${skipped ? ` ${skipped} baris dilewati.` : ''}` };
  }
  return { ok: true, products, skipped, totalRows: rows.length - 1, delimiter: delimiter === '\t' ? 'tab' : delimiter };
}

/* ----------------------------- operasinya ----------------------------- */

function listReviews(store) {
  return Object.values(store.products || {})
    .map((p) => ({
      key: p.key,
      productId: p.productId || null,
      name: p.name,
      link: p.link || null,
      importedAt: p.importedAt,
      updatedAt: p.updatedAt,
      reviewCount: (p.reviews || []).length,
      videoCount: (p.reviews || []).filter((r) => r.videoUrl).length,
      avgRating: (() => {
        const rated = (p.reviews || []).filter((r) => Number.isFinite(r.rating));
        if (!rated.length) return null;
        return Math.round((rated.reduce((a, r) => a + r.rating, 0) / rated.length) * 10) / 10;
      })()
    }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function deleteReviewProduct(store, key, { all = false } = {}) {
  if (all) {
    store.products = {};
    return { deleted: 1, remaining: 0 };
  }
  const k = String(key == null ? '' : key);
  if (!store.products[k]) return { deleted: 0, remaining: Object.keys(store.products).length };
  delete store.products[k];
  return { deleted: 1, remaining: Object.keys(store.products).length };
}

module.exports = {
  DATA_DIR,
  REVIEWS_FILE,
  MAX_REVIEWS_PER_PRODUCT,
  makeEmpty,
  loadReviews,
  saveReviews,
  slugify,
  safeHttpUrl,
  normalizeReview,
  importReviews,
  parseReviewsCsv,
  listReviews,
  deleteReviewProduct
};