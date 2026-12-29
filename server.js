'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const COLLECTOR_FILE = path.join(ROOT, 'collector', 'dashboard-sync.js');
const PRODUCT_CAPTURE_FILE = path.join(ROOT, 'collector', 'product-capture.js');
const PRODUCT_GRAB_FILE = path.join(ROOT, 'collector', 'product-grab.js');
const MAX_BODY_BYTES = 15 * 1024 * 1024;

/* ----------------------------- .env loader ----------------------------- */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) process.env[key] = val;
    }
  } catch (err) {
    console.warn('[env] Gagal membaca .env:', err.message);
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const {
  loadStore, ingestPayload, sourceLabelShort,
  upsertManualProduct, listManualProducts, deleteManualProduct
} = require('./src/store');
const { computeDataset } = require('./src/scoring');
const { fetchProductOffers, testConnection, getCredentials, OpenApiError } = require('./src/openapi');
const { parseCsvProducts } = require('./src/csv');
const { createZip, safeEntryName } = require('./src/zip');
const { loadReviews, saveReviews, importReviews, parseReviewsCsv, listReviews, deleteReviewProduct } = require('./src/reviews');
const { generateCaptions } = require('./src/captions');

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '127.0.0.1';

/* ----------------------------- state ----------------------------- */
let store = loadStore();
let reviewsStore = loadReviews();
let dataset = computeNow();

function computeNow() {
  const creds = getCredentials();
  return computeDataset({
    catalog: store.catalog,
    snapshots: store.snapshots,
    now: new Date(),
    extraMeta: {
      officialApi: {
        configured: creds.configured,
        endpoint: 'https://open-api.affiliate.shopee.co.id/graphql',
        appIdHint: creds.configured ? creds.appId.slice(0, 4) + '…' : null
      }
    }
  });
}

function overviewPayload() {
  return {
    meta: dataset.meta,
    stats: dataset.stats,
    season: dataset.season,
    distribution: dataset.distribution,
    officialApi: dataset.meta.officialApi,
    snapshots: store.snapshots.slice(-8).reverse().map((s) => ({
      id: s.id,
      source: s.source,
      sourceLabel: s.sourceLabel,
      capturedAt: s.capturedAt,
      receivedAt: s.receivedAt,
      productCount: s.productCount,
      meta: {
        partial: !!(s.meta && s.meta.partial),
        pagesFetched: s.meta ? s.meta.pagesFetched : null,
        pagesExpected: s.meta ? s.meta.pagesExpected : null,
        failedPageCount: s.meta && Array.isArray(s.meta.failedPages) ? s.meta.failedPages.length : 0
      }
    })),
    serverTime: new Date().toISOString()
  };
}

function syncSummary(extra = {}) {
  return {
    ok: true,
    ...extra,
    summary: {
      trackedCount: dataset.meta.trackedCount,
      poolCount: dataset.meta.poolCount,
      snapshotCount: dataset.meta.snapshotCount,
      trendingCount: dataset.stats.trendingCount,
      potentialCount: dataset.stats.potentialCount,
      medianCommission: dataset.stats.medianCommission,
      capturedAt: dataset.meta.capturedAt,
      source: dataset.meta.source,
      sourceLabel: dataset.meta.sourceLabel
    }
  };
}

/* ----------------------------- helpers ----------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Ukuran payload terlalu besar (maks 15 MB).');
        err.code = 'TOO_LARGE';
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        const err = new Error('Body bukan JSON yang valid.');
        err.code = 'BAD_JSON';
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

function readTextBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Ukuran payload terlalu besar (maks 15 MB).');
        err.code = 'TOO_LARGE';
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

/* ------------------- helper unduhan konten (gambar/video) ------------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function slugName(s, max = 40) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'produk';
}

async function fetchRemoteBuffer(url, { timeoutMs = 15000, maxBytes = 12 * 1024 * 1024 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(String(url), {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) XtraRadar/1.1',
        'Accept': '*/*'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`melebihi batas ukuran (${declared} B)`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`melebihi batas ukuran (${buf.length} B)`);
    if (!buf.length) throw new Error('respons kosong');
    return { buf, contentType: (res.headers.get('content-type') || '').toLowerCase() };
  } finally {
    clearTimeout(timer);
  }
}

function extForUrl(url, contentType) {
  const m = String(url).match(/\.(webp|jpe?g|png|gif|mp4|mov|mkv|webm)(?:[?#]|$)/i);
  if (m) {
    const ext = m[1].toLowerCase();
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  const ct = String(contentType || '');
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  if (ct.includes('png')) return 'png';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('mp4')) return 'mp4';
  if (ct.includes('webm')) return 'webm';
  if (ct.includes('quicktime')) return 'mov';
  return ct.startsWith('image/') ? 'img' : 'bin';
}

function sendZip(res, filename, zipBuf) {
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': zipBuf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(zipBuf);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    return sendText(res, 403, 'Forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return sendText(res, 404, 'Halaman tidak ditemukan. Buka http://localhost:' + PORT + '/');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ----------------------------- routes ----------------------------- */
const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch (_) {
    return sendText(res, 400, 'Bad Request');
  }
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  if (pathname.startsWith('/api/')) {
    setCors(res);
    if (method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
  }

  try {
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString(), port: PORT });
    }

    if (method === 'GET' && pathname === '/api/overview') {
      return sendJson(res, 200, overviewPayload());
    }

    if (method === 'GET' && pathname === '/api/products') {
      return sendJson(res, 200, {
        meta: dataset.meta,
        stats: dataset.stats,
        season: dataset.season,
        items: dataset.items
      });
    }

    // HARUS sebelum route /api/products/:id (startsWith) agar tidak tertangkap.
    if (method === 'GET' && pathname === '/api/products/manual') {
      const items = listManualProducts(store);
      return sendJson(res, 200, {
        ok: true,
        items,
        totals: {
          manual: items.length,
          eligible: items.filter((p) => p.eligible).length,
          pendingCommission: items.filter((p) => p.pendingCommission).length
        }
      });
    }

    if (method === 'GET' && pathname.startsWith('/api/products/')) {
      const id = decodeURIComponent(pathname.slice('/api/products/'.length));
      const item = dataset.items.find((it) => it.id === id);
      if (!item) return sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: 'Produk tidak ada di 100 radar teratas.' });
      return sendJson(res, 200, { ok: true, item });
    }

    if (method === 'GET' && pathname === '/api/sync/snippet') {
      if (!fs.existsSync(COLLECTOR_FILE)) return sendText(res, 404, 'Skrip sinkronisasi tidak ditemukan.');
      const snippet = fs.readFileSync(COLLECTOR_FILE, 'utf8').replace(/__XTRA_APP_URL__/g, `http://localhost:${PORT}`);
      return sendText(res, 200, snippet);
    }

    if (method === 'GET' && pathname === '/api/sync/snippet-product') {
      if (!fs.existsSync(PRODUCT_CAPTURE_FILE)) return sendText(res, 404, 'Skrip capture produk tidak ditemukan.');
      const snippet = fs.readFileSync(PRODUCT_CAPTURE_FILE, 'utf8').replace(/__XTRA_APP_URL__/g, `http://localhost:${PORT}`);
      return sendText(res, 200, snippet);
    }

    if (method === 'GET' && pathname === '/api/sync/snippet-grab') {
      if (!fs.existsSync(PRODUCT_GRAB_FILE)) return sendText(res, 404, 'Skrip grab produk tidak ditemukan.');
      const snippet = fs.readFileSync(PRODUCT_GRAB_FILE, 'utf8').replace(/__XTRA_APP_URL__/g, `http://localhost:${PORT}`);
      return sendText(res, 200, snippet);
    }

    if (method === 'POST' && pathname === '/api/ingest') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, err.code === 'TOO_LARGE' ? 413 : 400, { ok: false, error: err.code || 'BAD_REQUEST', message: err.message });
      }
      try {
        const result = ingestPayload(store, body);
        dataset = computeNow();
        return sendJson(res, 200, syncSummary({
          ingested: result.ingested,
          skipped: result.skipped,
          duplicates: result.duplicates,
          alreadyExists: !!result.alreadyExists,
          snapshot: {
            id: result.snapshot.id,
            source: result.snapshot.source,
            sourceLabel: result.snapshot.sourceLabel,
            capturedAt: result.snapshot.capturedAt,
            productCount: result.snapshot.productCount,
            partial: result.snapshot.meta.partial
          }
        }));
      } catch (err) {
        return sendJson(res, err.code === 'BAD_PAYLOAD' ? 400 : 500, { ok: false, error: err.code || 'INGEST_FAILED', message: err.message });
      }
    }

    if (method === 'POST' && pathname === '/api/ingest/csv') {
      let text;
      try {
        text = await readTextBody(req);
      } catch (err) {
        return sendJson(res, err.code === 'TOO_LARGE' ? 413 : 400, { ok: false, error: err.code || 'BAD_REQUEST', message: err.message });
      }
      let parsed;
      try {
        parsed = parseCsvProducts(text);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: 'CSV_PARSE_FAILED', message: err.message || String(err) });
      }
      if (!parsed.ok) {
        return sendJson(res, 400, { ok: false, error: parsed.error, message: parsed.message });
      }
      if (!parsed.products.length) {
        return sendJson(res, 400, {
          ok: false,
          error: 'NO_VALID_ROWS',
          message: `Tidak ada baris produk valid (butuh kolom nama produk).${parsed.errors.length ? ` Contoh: ${parsed.errors.join(' ')}` : ''}`
        });
      }
      try {
        const payload = {
          source: 'import-csv',
          capturedAt: new Date().toISOString(),
          meta: {
            note: `Impor CSV — ${parsed.totalRows} baris, delimiter "${parsed.delimiter}", field terpeta: ${parsed.mappedFields.join(', ')}`.slice(0, 300),
            collectorVersion: 'csv-1.0'
          },
          products: parsed.products
        };
        const result = ingestPayload(store, payload);
        dataset = computeNow();
        return sendJson(res, 200, syncSummary({
          ingested: result.ingested,
          skipped: result.skipped,
          duplicates: result.duplicates,
          alreadyExists: !!result.alreadyExists,
          csv: {
            totalRows: parsed.totalRows,
            delimiter: parsed.delimiter,
            mappedFields: parsed.mappedFields,
            rowErrors: parsed.errors
          },
          snapshot: {
            id: result.snapshot.id,
            source: result.snapshot.source,
            sourceLabel: result.snapshot.sourceLabel,
            capturedAt: result.snapshot.capturedAt,
            productCount: result.snapshot.productCount,
            partial: result.snapshot.meta.partial
          }
        }));
      } catch (err) {
        return sendJson(res, err.code === 'BAD_PAYLOAD' ? 400 : 500, { ok: false, error: err.code || 'INGEST_FAILED', message: err.message });
      }
    }

    /* ------------------- Konten: unduh gambar katalog (ZIP) ------------------- */
    if (method === 'POST' && pathname === '/api/images/download') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
      const urlList = Array.isArray(body.urls)
        ? body.urls.map((u) => String(u == null ? '' : u).trim()).filter((u) => /^https?:\/\//i.test(u)).slice(0, 50)
        : null;
      let targets;
      if (urlList) {
        if (!urlList.length) {
          return sendJson(res, 400, { ok: false, error: 'NO_VALID_URLS', message: 'Daftar URL gambar kosong / tidak ada yang http(s).' });
        }
        targets = urlList.map((u, i) => ({ rank: i + 1, id: `url-${i + 1}`, name: `Gambar URL ${i + 1}`, imageUrl: u, price: null }));
      } else {
        targets = (ids && ids.length ? dataset.items.filter((it) => ids.includes(it.id)) : dataset.items)
          .filter((it) => it && it.imageUrl);
        if (!targets.length) {
          return sendJson(res, 404, {
            ok: false,
            error: 'NO_IMAGES',
            message: ids
              ? 'Produk yang diminta tidak ada di Radar 100 atau tidak punya URL gambar.'
              : 'Belum ada produk ber-gambar di dataset saat ini. Sinkron/impor data dulu.'
          });
        }
      }
      const entries = [];
      const manifest = ['# XtraRadar — manifest unduhan gambar katalog', `Dibuat: ${new Date().toISOString()}`, ''];
      let ok = 0;
      let failed = 0;
      try {
        for (let i = 0; i < targets.length; i++) {
          const it = targets[i];
          const base = `${String(it.rank || i + 1).padStart(3, '0')}_${it.id}_${slugName(it.name)}`;
          try {
            const { buf, contentType } = await fetchRemoteBuffer(it.imageUrl, { timeoutMs: 15000, maxBytes: 12 * 1024 * 1024 });
            const ext = extForUrl(it.imageUrl, contentType);
            entries.push({ name: safeEntryName(`${base}.${ext}`), data: buf });
            ok += 1;
            manifest.push(`OK\t${base}.${ext}\t${it.name}\t${it.price != null ? 'Rp' + it.price : '-'}\t${it.imageUrl}`);
          } catch (err) {
            failed += 1;
            manifest.push(`GAGAL\t${base}\t${it.name}\t${(err && err.message) || err}\t${it.imageUrl}`);
          }
          if (i < targets.length - 1) await sleep(120);
        }
        entries.push({ name: 'MANIFEST.txt', data: Buffer.from(manifest.join('\n'), 'utf8') });
        const zip = createZip(entries);
        return sendZip(res, `xtra-radar-gambar-${stamp()}.zip`, zip);
      } catch (err) {
        return sendJson(res, 502, { ok: false, error: 'IMAGE_DOWNLOAD_FAILED', message: (err && err.message) || String(err) });
      }
    }

    /* ------------------- Konten: ulasan (impor / daftar / hapus) ------------------- */
    if (method === 'GET' && pathname === '/api/reviews') {
      const items = listReviews(reviewsStore);
      return sendJson(res, 200, {
        ok: true,
        items,
        totals: {
          products: items.length,
          reviews: items.reduce((a, p) => a + p.reviewCount, 0),
          videos: items.reduce((a, p) => a + p.videoCount, 0)
        }
      });
    }

    if (method === 'POST' && pathname === '/api/reviews/import') {
      let body;
      try { body = await readJsonBody(req); }
      catch (err) { return sendJson(res, 400, { ok: false, error: err.code || 'BAD_REQUEST', message: err.message }); }
      let result;
      try {
        result = importReviews(reviewsStore, body);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: 'BAD_PAYLOAD', message: err.message || String(err) });
      }
      if (!result.imported && !result.products.length) {
        return sendJson(res, 400, {
          ok: false,
          error: 'NO_VALID_REVIEWS',
          message: 'Tidak ada ulasan valid. Tiap produk butuh nama/id; tiap ulasan butuh teks atau URL video http(s).'
        });
      }
      saveReviews(reviewsStore);
      return sendJson(res, 200, { ok: true, ...result, items: listReviews(reviewsStore) });
    }

    if (method === 'POST' && pathname === '/api/reviews/import-csv') {
      let text;
      try { text = await readTextBody(req); }
      catch (err) { return sendJson(res, err.code === 'TOO_LARGE' ? 413 : 400, { ok: false, error: err.code || 'BAD_REQUEST', message: err.message }); }
      const parsed = parseReviewsCsv(text);
      if (!parsed.ok) return sendJson(res, 400, { ok: false, error: parsed.error, message: parsed.message });
      let result;
      try {
        result = importReviews(reviewsStore, { products: parsed.products });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'INGEST_FAILED', message: err.message || String(err) });
      }
      if (!result.imported) {
        return sendJson(res, 400, { ok: false, error: 'NO_VALID_REVIEWS', message: 'Tidak ada baris ulasan valid setelah normalisasi.' });
      }
      saveReviews(reviewsStore);
      return sendJson(res, 200, {
        ok: true,
        ...result,
        csv: { totalRows: parsed.totalRows, delimiter: parsed.delimiter, skippedRows: parsed.skipped },
        items: listReviews(reviewsStore)
      });
    }

    if (method === 'POST' && pathname === '/api/reviews/delete') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const result = deleteReviewProduct(reviewsStore, body.key, { all: !!body.all });
      if (body.all || result.deleted) saveReviews(reviewsStore);
      return sendJson(res, 200, { ok: true, ...result, items: listReviews(reviewsStore) });
    }

    /* ------------------- Konten: unduh video ulasan + ULASAN.txt (ZIP) ------------------- */
    if (method === 'POST' && pathname === '/api/reviews/videos') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const key = body.key ? String(body.key) : null;
      const maxVideos = Math.max(1, Math.min(50, Number(body.maxVideos) > 0 ? Number(body.maxVideos) : 30));
      const products = key ? [reviewsStore.products[key]].filter(Boolean) : Object.values(reviewsStore.products);
      if (key && !reviewsStore.products[key]) {
        return sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: 'Kunci ulasan tidak ditemukan.' });
      }
      const withVideos = [];
      for (const p of products) {
        for (const r of (p.reviews || [])) {
          if (r && r.videoUrl) withVideos.push({ product: p, review: r });
        }
      }
      if (!withVideos.length) {
        return sendJson(res, 404, {
          ok: false,
          error: 'NO_VIDEOS',
          message: key ? 'Produk itu tidak punya video ulasan di data impor.' : 'Belum ada video ulasan di data impor.'
        });
      }
      const selected = withVideos.slice(0, maxVideos);
      const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
      const MAX_TOTAL_BYTES = 300 * 1024 * 1024;
      const entries = [];
      const manifest = [];
      const ulasanLines = ['XTRA RADAR — KUMPULAN VIDEO & ULASAN', `Dibuat: ${new Date().toISOString()}`, ''];
      let totalBytes = 0;
      let okCount = 0;
      let skipped = 0;
      try {
        for (let i = 0; i < selected.length; i++) {
          const { product, review } = selected[i];
          const base = `video_${String(i + 1).padStart(3, '0')}_${slugName(product.name, 30)}`;
          if (totalBytes >= MAX_TOTAL_BYTES) {
            skipped += 1;
            manifest.push({ file: null, productKey: product.key, productName: product.name, reason: 'batas total 300 MB tercapai', videoUrl: review.videoUrl, rating: review.rating, reviewer: review.reviewer, date: review.date, text: String(review.text || '').slice(0, 200) });
            continue;
          }
          try {
            const { buf, contentType } = await fetchRemoteBuffer(review.videoUrl, { timeoutMs: 60000, maxBytes: MAX_VIDEO_BYTES });
            const ext = extForUrl(review.videoUrl, contentType);
            const fileName = safeEntryName(`${base}.${ext}`);
            entries.push({ name: fileName, data: buf });
            totalBytes += buf.length;
            okCount += 1;
            manifest.push({ file: fileName, productKey: product.key, productName: product.name, rating: review.rating, reviewer: review.reviewer, date: review.date, videoUrl: review.videoUrl, bytes: buf.length, text: String(review.text || '').slice(0, 500) });
          } catch (err) {
            skipped += 1;
            manifest.push({ file: null, productKey: product.key, productName: product.name, reason: (err && err.message) || String(err), videoUrl: review.videoUrl, rating: review.rating, reviewer: review.reviewer, date: review.date, text: String(review.text || '').slice(0, 200) });
          }
          await sleep(200);
        }
        // ULASAN.txt: per produk, semua ulasan (termasuk yang tanpa video) + nama file videonya
        for (const p of products) {
          const fileByUrl = new Map();
          for (const m of manifest) {
            if (m.file && m.productKey === p.key && !fileByUrl.has(m.videoUrl)) fileByUrl.set(m.videoUrl, m.file);
          }
          ulasanLines.push(`=== PRODUK: ${p.name} (${p.key}) ===`);
          for (const r of (p.reviews || [])) {
            const star = Number.isFinite(Number(r.rating)) ? `⭐${r.rating}` : '⭐?';
            const who = r.reviewer ? ` · ${r.reviewer}` : '';
            const when = r.date ? ` · ${String(r.date).slice(0, 10)}` : '';
            const videoTag = r.videoUrl ? ` · 🎬 ${fileByUrl.get(r.videoUrl) || '(video gagal diunduh)'}` : ' · (tanpa video)';
            ulasanLines.push(`${star}${who}${when}${videoTag}`);
            if (r.text) ulasanLines.push(`   Ulasan: ${r.text}`);
          }
          ulasanLines.push('');
        }
        entries.push({ name: 'ULASAN.txt', data: Buffer.from(ulasanLines.join('\n'), 'utf8') });
        entries.push({
          name: 'manifest.json',
          data: Buffer.from(JSON.stringify({ generatedAt: new Date().toISOString(), downloaded: okCount, skipped, maxVideos, videos: manifest }, null, 2), 'utf8')
        });
        const zip = createZip(entries);
        const keyName = key && reviewsStore.products[key] ? `-${slugName(reviewsStore.products[key].name, 30)}` : '';
        return sendZip(res, `xtra-radar-ulasan${keyName}-${stamp()}.zip`, zip);
      } catch (err) {
        return sendJson(res, 502, { ok: false, error: 'VIDEO_DOWNLOAD_FAILED', message: (err && err.message) || String(err) });
      }
    }

    /* ------------------- Konten: generator caption dari ulasan ------------------- */
    if (method === 'POST' && pathname === '/api/reviews/captions') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const keys = Array.isArray(body.keys) && body.keys.length ? body.keys.map(String) : Object.keys(reviewsStore.products);
      const results = [];
      for (const key of keys) {
        const rp = reviewsStore.products[key];
        if (!rp) continue;
        const catItem = rp.productId ? dataset.items.find((it) => it.id === rp.productId) : null;
        const cat = catItem || (rp.productId ? store.catalog[rp.productId] : null);
        const productInfo = {
          name: (cat && cat.name) || rp.name,
          price: cat ? cat.price : null,
          ratingStar: cat ? cat.ratingStar : null,
          reviewCount: cat ? (cat.reviewCount || cat.ratingCount) : null,
          sold: cat ? cat.sold : null,
          category: catItem ? catItem.category : (cat ? cat.categoryHint : null),
          productLink: (cat && (cat.longLink || cat.productLink)) || rp.link || null
        };
        results.push({
          key,
          productName: productInfo.name,
          reviewCount: (rp.reviews || []).length,
          videoCount: (rp.reviews || []).filter((r) => r.videoUrl).length,
          caption: generateCaptions(productInfo, rp.reviews || [])
        });
      }
      if (!results.length) {
        return sendJson(res, 404, { ok: false, error: 'NO_REVIEWS', message: 'Tidak ada ulasan untuk kunci yang diminta. Impor ulasan dulu.' });
      }
      return sendJson(res, 200, { ok: true, results, generatedAt: new Date().toISOString() });
    }

    /* ------------------- Produk manual via link ------------------- */
    if (method === 'POST' && pathname === '/api/products/manual') {
      let body;
      try { body = await readJsonBody(req); }
      catch (err) { return sendJson(res, 400, { ok: false, error: err.code || 'BAD_REQUEST', message: err.message }); }
      const list = Array.isArray(body.products) ? body.products : (Array.isArray(body) ? body : [body]);
      const results = [];
      const errors = [];
      let added = 0;
      let updated = 0;
      let failed = 0;
      for (const raw of list.slice(0, 50)) {
        try {
          const r = upsertManualProduct(store, raw);
          results.push({
            id: r.product.id,
            name: r.product.name,
            eligible: r.eligible,
            pendingCommission: r.pendingCommission,
            updated: r.updated
          });
          if (r.updated) updated += 1;
          else added += 1;
        } catch (err) {
          failed += 1;
          if (errors.length < 5) errors.push(err.message || String(err));
        }
      }
      dataset = computeNow();
      return sendJson(res, 200, {
        ok: failed === 0 && (added + updated) > 0,
        added, updated, failed,
        errors,
        results,
        items: listManualProducts(store)
      });
    }

    if (method === 'POST' && pathname === '/api/products/manual/delete') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const result = deleteManualProduct(store, { id: body.id ? String(body.id) : null, all: !!body.all });
      dataset = computeNow();
      return sendJson(res, 200, { ok: true, ...result, items: listManualProducts(store) });
    }

    if (method === 'POST' && pathname === '/api/sync/openapi/test') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const creds = getCredentials();
      if (!creds.configured) {
        return sendJson(res, 400, {
          ok: false,
          error: 'NO_CREDENTIALS',
          message: 'Kredensial Open API belum diatur. Buat file .env berisi SHOPEE_APP_ID dan SHOPEE_APP_SECRET (lihat .env.example), lalu jalankan ulang aplikasi.'
        });
      }
      try {
        const test = await testConnection();
        return sendJson(res, 200, { ok: true, test });
      } catch (err) {
        if (err instanceof OpenApiError) {
          const status = err.code === 'NO_CREDENTIALS' ? 400 : 502;
          return sendJson(res, status, { ok: false, error: err.code, message: err.message });
        }
        return sendJson(res, 502, { ok: false, error: 'OPENAPI_FAILED', message: err.message || String(err) });
      }
    }

    if (method === 'POST' && pathname === '/api/sync/openapi') {
      let body = {};
      try { body = await readJsonBody(req); } catch (_) { body = {}; }
      const creds = getCredentials();
      if (!creds.configured) {
        return sendJson(res, 400, {
          ok: false,
          error: 'NO_CREDENTIALS',
          message: 'Kredensial Open API belum diatur. Buat file .env berisi SHOPEE_APP_ID dan SHOPEE_APP_SECRET (lihat .env.example), lalu jalankan ulang aplikasi.'
        });
      }
      try {
        const maxProducts = Number(body.maxProducts) > 0 ? Math.min(10000, Number(body.maxProducts)) : 10000;
        const keyword = typeof body.keyword === 'string' ? body.keyword.trim().slice(0, 100) : '';
        let categoryId = null;
        if (body.categoryId != null && String(body.categoryId).trim() !== '') {
          const n = Number(String(body.categoryId).trim());
          if (Number.isInteger(n) && n > 0) categoryId = n;
        }
        const fetched = await fetchProductOffers({
          maxProducts,
          pageSize: 50,
          keyword: keyword || null,
          categoryId
        });
        if (!fetched.products.length) {
          return sendJson(res, 502, { ok: false, error: 'EMPTY', message: 'Open API tidak mengembalikan produk.' });
        }
        const payload = {
          source: 'openapi-product-offer',
          capturedAt: new Date().toISOString(),
          meta: {
            pagesFetched: fetched.pagesFetched,
            pagesExpected: fetched.pagesExpected,
            failedPages: fetched.hasNext ? ['batas halaman'] : [],
            note: fetched.note,
            collectorVersion: 'openapi-1.0'
          },
          products: fetched.products
        };
        const result = ingestPayload(store, payload);
        dataset = computeNow();
        return sendJson(res, 200, syncSummary({
          ingested: result.ingested,
          skipped: result.skipped,
          duplicates: result.duplicates,
          snapshot: {
            id: result.snapshot.id,
            source: result.snapshot.source,
            sourceLabel: result.snapshot.sourceLabel,
            capturedAt: result.snapshot.capturedAt,
            productCount: result.snapshot.productCount,
            partial: result.snapshot.meta.partial
          },
          queryField: fetched.queryField,
          fieldsUsed: fetched.fieldsUsed,
          applied: fetched.applied
        }));
      } catch (err) {
        if (err instanceof OpenApiError) {
          const status = err.code === 'NO_CREDENTIALS' ? 400 : 502;
          return sendJson(res, status, { ok: false, error: err.code, message: err.message });
        }
        return sendJson(res, 502, { ok: false, error: 'OPENAPI_FAILED', message: err.message || String(err) });
      }
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return sendText(res, 405, 'Method Not Allowed');
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[server] Unhandled error:', err);
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR', message: err.message || 'Terjadi kesalahan server.' });
    }
    return sendText(res, 500, 'Internal Server Error');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} sudah dipakai. Tutup aplikasi lain atau jalankan dengan PORT lain, mis. set PORT=8788.\n`);
  } else {
    console.error('[server] Error:', err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log('');
  console.log('  XtraRadar — Radar 100 Produk Komisi XTRA');
  console.log('  ------------------------------------------------');
  console.log(`  Aplikasi berjalan di : ${url}`);
  if (dataset.meta.mode === 'live') {
    console.log(`  Snapshot terakhir    : ${dataset.meta.poolCount} produk (${dataset.meta.sourceLabel})`);
    console.log(`  Radar 100            : ${dataset.meta.trackedCount} produk ditampilkan`);
    console.log(`  Jumlah snapshot      : ${dataset.meta.snapshotCount}`);
  } else {
    console.log('  Data                 : belum ada. Klik "Sinkron Data" di aplikasi untuk panduan.');
  }
  console.log(`  Open API resmi       : ${getCredentials().configured ? 'terkonfigurasi' : 'belum diatur (opsional)'}`);
  console.log('  Tekan Ctrl+C untuk menghentikan.');
  console.log('');
});
