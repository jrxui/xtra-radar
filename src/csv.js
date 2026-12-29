'use strict';

/**
 * Parser CSV untuk impor produk XtraRadar — tanpa dependency.
 *
 * - Deteksi delimiter otomatis (koma, titik koma, tab) dari baris pertama.
 * - Menangani field berkutip, escape "" , CRLF/LF, dan BOM.
 * - Memetakan header Indonesia/Inggris (alias) ke field katalog standar.
 * - Bila tidak ada kolom ID, dibuatkan id stabil (hash FNV-1a dari nama+link)
 *   sehingga impor ulang file yang sama tidak menduplikasi katalog.
 */

function stripBom(text) {
  return String(text == null ? '' : text).replace(/^\uFEFF/, '');
}

function detectDelimiter(text) {
  const firstLine = stripBom(text).split(/\r?\n/).find((l) => String(l).trim() !== '') || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch] += 1;
  }
  let delimiter = ',';
  let best = -1;
  for (const d of Object.keys(counts)) {
    if (counts[d] > best) { best = counts[d]; delimiter = d; }
  }
  return delimiter;
}

/** Parser state-machine: kembalikan { delimiter, rows } (baris kosong dibuang). */
function parseDelimited(text) {
  const clean = stripBom(text);
  const delimiter = detectDelimiter(clean);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return { delimiter, rows: rows.filter((r) => r.some((c) => String(c).trim() !== '')) };
}

/** Normalisasi nama kolom/header: huruf kecil, spasi/underscore/strip dihapus. */
function normHeader(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[\s_\-]+/g, '').replace(/%/g, '');
}

const FIELD_ALIASES = {
  id: ['id', 'itemid', 'productid', 'idproduk', 'kode', 'kodeproduk', 'sku'],
  name: ['name', 'productname', 'nama', 'namaproduk', 'produk', 'product', 'producttitle', 'judul', 'title'],
  price: ['price', 'harga', 'hargaproduk', 'productprice', 'pricemin', 'rp'],
  commissionRate: ['commissionrate', 'rate', 'rateseller', 'sellercommissionrate', 'komisi', 'komisirate', 'ratekomisi', 'persenkomisi', 'persen komisi'],
  estCommission: ['estcommission', 'estimasisKomisi', 'estimasicikomisi', 'commission', 'komisiperpenjualan', 'komisirupiah', 'estimasisKomisiPerPenjualan'],
  sold: ['sold', 'sales', 'terjual', 'jumlahterjual', 'sold30hari', 'penjualan'],
  historicalSold: ['historicalsold', 'totalterjual', 'totalpenjualan', 'totalsold'],
  ratingStar: ['ratingstar', 'rating', 'bintang', 'stars'],
  reviewCount: ['reviewcount', 'cmtcount', 'ulasan', 'jumlahulasan', 'ratingcount'],
  shopName: ['shopname', 'toko', 'namatoko', 'shop', 'penjual'],
  productLink: ['productlink', 'link', 'linkproduk', 'url', 'producturl', 'tautan', 'linkafiliasi'],
  imageUrl: ['imageurl', 'gambar', 'image', 'foto', 'thumbnail', 'thumb'],
  stock: ['stock', 'stok'],
  category: ['category', 'categoryhint', 'kategori', 'kat']
};

// Semua alias dinormalkan sekali saat modul dimuat.
const NORMALIZED_ALIASES = {};
for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
  NORMALIZED_ALIASES[field] = aliases.map(normHeader);
}

/** Petakan baris header → { indexKolom: field }. */
function buildHeaderMap(headerRow) {
  const map = {};
  const used = new Set();
  headerRow.forEach((cell, idx) => {
    const key = normHeader(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(NORMALIZED_ALIASES)) {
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

/** Parse angka dengan konvensi Indonesia & Inggris ("Rp50.000", "12,000.00", "120,50"). */
function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const cleaned = String(v).replace(/[^\d.,-]/g, '');
  if (!cleaned || /^[-.,]+$/.test(cleaned)) return null;
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let n;
  if (lastDot >= 0 && lastComma >= 0) {
    const decSep = lastDot > lastComma ? '.' : ',';
    const thouSep = decSep === '.' ? ',' : '.';
    const intPart = cleaned.split(decSep)[0].split(thouSep).join('');
    const decPart = cleaned.slice(cleaned.lastIndexOf(decSep) + 1);
    n = parseFloat(`${intPart}.${decPart}`);
  } else if (lastComma >= 0) {
    const parts = cleaned.split(',');
    n = parts.length === 2 && parts[1].length <= 2 ? parseFloat(`${parts[0]}.${parts[1]}`) : parseFloat(cleaned.replace(/,/g, ''));
  } else if (lastDot >= 0) {
    const parts = cleaned.split('.');
    const lastLen = parts[parts.length - 1].length;
    if (parts.length === 2 && lastLen !== 3) n = parseFloat(cleaned);
    else if (parts.length > 2 && lastLen <= 2) n = parseFloat(`${parts.slice(0, -1).join('')}.${parts[parts.length - 1]}`);
    else n = parseFloat(cleaned.replace(/\./g, ''));
  } else {
    n = parseFloat(cleaned);
  }
  return Number.isFinite(n) ? n : null;
}

/** "10%" → 10; "0.1" → 10; 10 → 10; 1 → 1 (persen, bukan fraksi). */
function parseRateValue(v) {
  const n = parseNumber(v);
  if (n == null) return null;
  let r = n;
  if (r > 0 && r < 1) r *= 100;
  return Math.round(r * 100) / 100;
}

/** Hash FNV-1a 32-bit → id sintetis yang stabil untuk baris tanpa kolom ID. */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(36);
}

function str(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}

function intOr(v, fallback) {
  const n = parseNumber(v);
  if (n == null) return fallback;
  return Math.max(0, Math.round(n));
}

/**
 * Parse teks CSV menjadi daftar produk mentah (siap dilewatkan ke ingestPayload).
 * @returns {{ok:true, products:Array, totalRows:number, skipped:number, errors:Array,
 *            delimiter:string, headers:Array, mappedFields:Array} | {ok:false, error:string, message:string}}
 */
function parseCsvProducts(text, { maxProducts = 12000 } = {}) {
  const clean = stripBom(text);
  if (!clean.trim()) {
    return { ok: false, error: 'EMPTY', message: 'File CSV kosong.' };
  }
  const { delimiter, rows } = parseDelimited(clean);
  if (rows.length < 2) {
    return {
      ok: false,
      error: 'NO_ROWS',
      message: 'CSV hanya berisi baris judul atau kosong. Butuh minimal satu baris data di bawah header.'
    };
  }
  const headerMap = buildHeaderMap(rows[0]);
  const mappedValues = Object.values(headerMap);
  if (!mappedValues.includes('name')) {
    return {
      ok: false,
      error: 'NO_HEADER',
      message: 'Kolom nama produk tidak dikenali. Pastikan baris pertama adalah header. Kolom wajib: name/nama produk. Kolom opsional yang dikenal: id, price/harga, commissionRate/komisi (%), sold/terjual, historicalSold/total terjual, ratingStar/rating, reviewCount/ulasan, shopName/toko, productLink/link, imageUrl/gambar, stock/stok, category/kategori.'
    };
  }

  const delimiterLabel = delimiter === '\t' ? 'tab' : delimiter;
  const headers = rows[0].map((h) => str(h)).filter(Boolean);
  const products = [];
  const errors = [];
  let skipped = 0;

  for (let r = 1; r < rows.length; r++) {
    if (products.length >= maxProducts) break;
    const row = rows[r];
    const raw = {};
    for (const [idx, field] of Object.entries(headerMap)) {
      raw[field] = row[Number(idx)];
    }
    const name = str(raw.name);
    if (!name) {
      skipped += 1;
      if (errors.length < 5) errors.push(`Baris ${r + 1}: nama produk kosong.`);
      continue;
    }
    const link = str(raw.productLink);
    let id = str(raw.id);
    if (!id) id = `csv_${fnv1a(`${name.toLowerCase()}|${link.toLowerCase()}`)}`;
    const price = parseNumber(raw.price);
    const rate = parseRateValue(raw.commissionRate);
    const est = parseNumber(raw.estCommission);
    const ratingRaw = parseNumber(String(raw.ratingStar == null ? '' : raw.ratingStar).split('/')[0]);
    products.push({
      id,
      name,
      shopName: str(raw.shopName) || null,
      price: price != null && price > 0 ? Math.round(price) : 0,
      commissionRate: rate != null && rate > 0 ? rate : 0,
      estCommission: est != null ? Math.round(est) : undefined,
      sold: intOr(raw.sold, 0),
      historicalSold: intOr(raw.historicalSold, 0) || undefined,
      ratingStar: ratingRaw != null ? Math.max(0, Math.min(5, ratingRaw)) : 0,
      reviewCount: intOr(raw.reviewCount, 0),
      stock: raw.stock == null || String(raw.stock).trim() === '' ? 1 : intOr(raw.stock, 0),
      productLink: link,
      longLink: link,
      imageUrl: str(raw.imageUrl),
      category: str(raw.category) || null,
      sourceType: 'import-csv'
    });
  }

  return {
    ok: true,
    products,
    totalRows: rows.length - 1,
    skipped,
    errors,
    delimiter: delimiterLabel,
    headers,
    mappedFields: mappedValues
  };
}

module.exports = {
  stripBom,
  detectDelimiter,
  parseDelimited,
  normHeader,
  buildHeaderMap,
  parseNumber,
  parseRateValue,
  fnv1a,
  parseCsvProducts,
  FIELD_ALIASES
};