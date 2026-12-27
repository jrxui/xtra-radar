'use strict';

/**
 * Klien Shopee Affiliate Open API (GraphQL) — tanpa dependency.
 *
 * Ciri khusus: tidak perlu screenshot atau pencocokan skema manual.
 * Jika server menolak field/argumen yang tidak dikenal, klien menghapusnya
 * otomatis berdasarkan pesan error GraphQL lalu mencoba ulang (probing).
 * Jika nama field offer berbeda dari perkiraan, klien mencoba introspeksi
 * (__schema) untuk menemukannya. Konfigurasi query yang berhasil dipakai
 * di-cache selama proses server hidup.
 */

const crypto = require('crypto');

const ENDPOINT = (process.env.SHOPEE_OPENAPI_ENDPOINT || 'https://open-api.affiliate.shopee.co.id/graphql').trim();

function getCredentials() {
  const appId = (process.env.SHOPEE_APP_ID || process.env.SHOPEE_AFFILIATE_APP_ID || '').trim();
  const secret = (process.env.SHOPEE_APP_SECRET || process.env.SHOPEE_AFFILIATE_APP_SECRET || '').trim();
  return { appId, secret, configured: !!(appId && secret) };
}

function sign(appId, timestamp, payload, secret) {
  return crypto.createHash('sha256').update(String(appId) + String(timestamp) + payload + String(secret)).digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* Field & argumen kandidat. Yang ditolak API akan dihapus otomatis lewat probing error. */
const CANDIDATE_FIELDS = [
  'itemId',
  'productName',
  'commissionRate',
  'commission',
  'sales',
  'price',
  'priceMin',
  'priceMax',
  'imageUrl',
  'shopName',
  'shopId',
  'productLink',
  'offerLink',
  'ratingStar',
  'historicalSold',
  'cmtCount',
  'likedCount',
  'catid',
  'ctime'
];

function defaultPlan() {
  return {
    fieldName: 'productOfferV2',
    fields: CANDIDATE_FIELDS.slice(),
    args: [
      { name: 'page' },
      { name: 'limit' },
      { name: 'listType', value: 2 },
      { name: 'sortType', value: 1 }
    ],
    pageInfoFields: ['page', 'limit', 'hasNextPage']
  };
}

function buildOfferQuery(plan) {
  const varDefs = plan.args.map((a) => `$${a.name}: Int`).join(', ');
  const argList = plan.args.map((a) => `${a.name}: $${a.name}`).join(', ');
  const nodeFields = plan.fields.map((f) => `      ${f}`).join('\n');
  const lines = [
    `query productOfferV2(${varDefs}) {`,
    `  ${plan.fieldName}${argList ? `(${argList})` : ''} {`,
    '    nodes {',
    nodeFields,
    '    }'
  ];
  if (plan.pageInfoFields.length) lines.push(`    pageInfo { ${plan.pageInfoFields.join(' ')} }`);
  lines.push('  }', '}');
  return lines.join('\n');
}

class OpenApiError extends Error {
  constructor(message, { code = 'OPENAPI_ERROR', graphql = false, status = null } = {}) {
    super(message);
    this.name = 'OpenApiError';
    this.code = code;
    this.graphql = graphql;
    this.status = status;
  }
}

const AUTH_HINT =
  'Periksa: (1) App ID & Secret benar, tanpa spasi/baris baru ekstra; (2) jam komputer akurat — signature memakai timestamp; (3) akun benar-benar punya akses Open API Affiliate.';

const AUTH_ERROR_RE = /authorization|signature|credential|1002[01]/i;

async function callGraphql(body, creds) {
  const payload = JSON.stringify(body);
  let res = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ts = Math.floor(Date.now() / 1000);
    const signature = sign(creds.appId, ts, payload, creds.secret);
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `SHA256 Credential=${creds.appId}, Timestamp=${ts}, Signature=${signature}`
        },
        body: payload,
        signal: AbortSignal.timeout(40000)
      });
    } catch (err) {
      lastErr = err;
      if (attempt < 2) await sleep(1000 * (attempt + 1));
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = Math.max(1000, Number.isFinite(retryAfter) ? retryAfter * 1000 : 0) * (attempt + 1);
      await sleep(waitMs);
      continue;
    }
    break;
  }
  if (!res) {
    throw new OpenApiError(
      `Tidak bisa menghubungi Open API Shopee: ${(lastErr && lastErr.message) || 'gagal terhubung'}`,
      { code: 'NETWORK' }
    );
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* ditangani di bawah */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.error || (json.errors && json.errors[0] && json.errors[0].message))) || text.slice(0, 300) || `HTTP ${res.status}`;
    const authy = res.status === 401 || res.status === 403 || AUTH_ERROR_RE.test(String(msg));
    throw new OpenApiError(
      `Open API membalas HTTP ${res.status}: ${msg}${authy ? `. ${AUTH_HINT}` : ''}`,
      { code: authy ? 'AUTH_ERROR' : 'HTTP_ERROR', status: res.status }
    );
  }
  if (!json) {
    throw new OpenApiError('Respons Open API bukan JSON yang valid.', { code: 'BAD_RESPONSE' });
  }
  if (Array.isArray(json.errors) && json.errors.length) {
    const first = json.errors[0] || {};
    const detail = first.message || JSON.stringify(first).slice(0, 300);
    const authy = AUTH_ERROR_RE.test(String(detail));
    throw new OpenApiError(
      `Open API error: ${detail}${authy ? `. ${AUTH_HINT}` : ''}`,
      { code: authy ? 'AUTH_ERROR' : 'GRAPHQL_ERROR', graphql: !authy }
    );
  }
  return json.data || {};
}

/** Ubah pesan error GraphQL menjadi kategori yang bisa ditindaklanjuti probing. */
function classifyGraphQLError(message) {
  const text = String(message || '');
  let m = text.match(/Cannot query field "([^"]+)"\s+on type "([^"]+)"/i);
  if (m) return { kind: 'field', name: m[1], type: m[2] };
  m = text.match(/Unknown argument "([^"]+)"\s+on field "([^"]+)"/i);
  if (m) return { kind: 'argument', name: m[1], field: m[2] };
  m = text.match(/Cannot query field "([^"]+)"/i);
  if (m) return { kind: 'field', name: m[1], type: '' };
  return { kind: 'other', name: null };
}

/**
 * Coba perbaiki plan query berdasarkan pesan error GraphQL.
 * Mengembalikan plan baru, { replaceFieldName: true } (perlu introspeksi), atau null (tidak bisa diperbaiki).
 */
function applyGraphQLError(plan, message) {
  const info = classifyGraphQLError(message);
  const next = {
    fieldName: plan.fieldName,
    fields: plan.fields.slice(),
    args: plan.args.slice(),
    pageInfoFields: plan.pageInfoFields.slice()
  };
  if (info.kind === 'field') {
    if (info.name === plan.fieldName) return { replaceFieldName: true };
    if (next.fields.includes(info.name)) {
      next.fields = next.fields.filter((f) => f !== info.name);
      return next;
    }
    if (next.pageInfoFields.includes(info.name)) {
      next.pageInfoFields = next.pageInfoFields.filter((f) => f !== info.name);
      return next;
    }
    return null;
  }
  if (info.kind === 'argument') {
    if (next.args.some((a) => a.name === info.name)) {
      next.args = next.args.filter((a) => a.name !== info.name);
      return next;
    }
    return null;
  }
  return null;
}

/** Cari nama field offer yang benar lewat introspeksi; kembalikan null bila introspeksi dimatikan. */
async function discoverOfferFieldName(creds) {
  const query = 'query XtraIntrospection { __schema { queryType { fields { name } } } }';
  let data;
  try {
    data = await callGraphql({ operationName: 'XtraIntrospection', query }, creds);
  } catch (_) {
    return null;
  }
  const qType = data && data.__schema && data.__schema.queryType;
  const fields = qType && Array.isArray(qType.fields) ? qType.fields : [];
  const names = fields.map((f) => (f && f.name) || '').filter(Boolean);
  return names.find((n) => /^productOffer/i.test(n)) || names.find((n) => /offer/i.test(n)) || null;
}

/** Ekstrak daftar node dari bentuk respons offer apa pun (nodes/items/list/edges). */
function extractNodes(offer) {
  if (!offer || typeof offer !== 'object') return [];
  if (Array.isArray(offer.nodes)) return offer.nodes;
  if (Array.isArray(offer.items)) return offer.items;
  if (Array.isArray(offer.list)) return offer.list;
  if (Array.isArray(offer.edges)) {
    return offer.edges
      .map((e) => (e && typeof e === 'object' && e.node) || e)
      .filter((x) => x && typeof x === 'object');
  }
  return [];
}

/** hasNextPage yang toleran: pakai pageInfo bila ada, selain itu heuristik jumlah node. */
function nextHasNext(pageInfo, nodes, limit) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;
  if (pageInfo && typeof pageInfo === 'object') {
    const hp = pageInfo.hasNextPage;
    if (hp !== undefined && hp !== null) return hp === true || hp === 'true';
  }
  return nodes.length >= limit;
}

function parseMoney(v) {
  if (v == null) return 0;
  let n;
  if (typeof v === 'number') {
    n = Number.isFinite(v) ? v : 0;
  } else {
    // Format seperti "Rp120.000", "120,000.00", atau "1.200.000,50" → ambil angkanya.
    const cleaned = String(v).replace(/[^\d.,-]/g, '');
    if (!cleaned) return 0;
    const neg = cleaned.startsWith('-');
    const body = cleaned.replace(/-/g, '');
    const lastDot = body.lastIndexOf('.');
    const lastComma = body.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) {
      // Pemisah terakhir adalah desimal; yang lain pemisah ribuan.
      const decSep = lastDot > lastComma ? '.' : ',';
      const thouSep = decSep === '.' ? ',' : '.';
      const intPart = body.split(decSep)[0].split(thouSep).join('');
      const decPart = body.slice(body.lastIndexOf(decSep) + 1);
      n = parseFloat(`${intPart}.${decPart}`);
    } else if (lastComma >= 0) {
      const parts = body.split(',');
      // "120,000" (english/ribuan) vs "120,50" (desimal)
      n = parts.length === 2 && parts[1].length <= 2 ? parseFloat(`${parts[0]}.${parts[1]}`) : parseFloat(body.replace(/,/g, ''));
    } else if (lastDot >= 0) {
      const parts = body.split('.');
      const lastLen = parts[parts.length - 1].length;
      if (parts.length === 2 && lastLen !== 3) {
        n = parseFloat(body); // "120.5" → desimal
      } else if (parts.length > 2 && lastLen <= 2) {
        // "12.000.00" → grup terakhir desimal, sisanya ribuan
        n = parseFloat(`${parts.slice(0, -1).join('')}.${parts[parts.length - 1]}`);
      } else {
        n = parseFloat(body.replace(/\./g, '')); // "120.000", "1.200.000" → ribuan
      }
    } else {
      n = parseFloat(body);
    }
    if (neg && Number.isFinite(n)) n = -n;
  }
  if (!Number.isFinite(n)) return 0;
  // Sebagian API memakai skala internal Shopee (harga × 100.000).
  if (Math.abs(n) >= 1e9 && n % 100000 === 0) n = n / 100000;
  // Pertahankan maksimal 2 desimal (mis. komisi "120,50"); pembulatan penuh dilakukan pemanggil.
  return Math.round(n * 100) / 100;
}

function parseCommissionRate(v) {
  if (typeof v === 'number') return v;
  if (v == null) return 0;
  const s = String(v).replace('%', '').trim();
  if (!s) return 0;
  const n = parseFloat(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s);
  return Number.isFinite(n) ? n : 0;
}

function mapNodeToProduct(node) {
  const price = Math.max(0, parseMoney(node.price ?? node.priceMin));
  const commission = Math.max(0, parseMoney(node.commission));
  let rate = parseCommissionRate(node.commissionRate);
  if (price > 0 && commission > 0) {
    const impliedPct = (commission / price) * 100;
    if (rate > 0 && rate <= 1 && Math.abs(impliedPct - rate * 100) < Math.abs(impliedPct - rate)) rate *= 100;
    else if (!(rate > 0)) rate = impliedPct;
  } else if (rate > 0 && rate <= 1) {
    rate *= 100;
  }
  rate = Math.round(rate * 100) / 100;
  const est = commission > 0 ? Math.round(commission) : Math.round((price * rate) / 100);
  const sales = Math.max(0, Math.round(Number(node.sales) || 0));
  const historicalRaw = Number(node.historicalSold ?? node.historical_sold);
  const historical = Number.isFinite(historicalRaw) ? Math.max(0, Math.round(historicalRaw)) : sales;
  const reviewRaw = Number(node.cmtCount ?? node.cmt_count);
  const likedRaw = Number(node.likedCount ?? node.liked_count);
  const ctimeRaw = Number(node.ctime);
  return {
    id: String(node.itemId || ''),
    name: node.productName || '',
    shopName: node.shopName || '',
    shopId: node.shopId != null ? String(node.shopId) : '',
    price,
    rateSeller: `${rate}%`,
    commissionRate: rate,
    estCommission: est,
    sold: sales,
    historicalSold: Math.max(historical, sales),
    ratingStar: Number(node.ratingStar) || 0,
    ratingCount: 0,
    reviewCount: Number.isFinite(reviewRaw) ? Math.max(0, Math.round(reviewRaw)) : 0,
    likedCount: Number.isFinite(likedRaw) ? Math.max(0, Math.round(likedRaw)) : 0,
    catid: node.catid != null && node.catid !== '' ? String(node.catid) : null,
    ctime: Number.isFinite(ctimeRaw) ? Math.max(0, Math.round(ctimeRaw)) : 0,
    stock: 1, // Open API tidak menyediakan stok; anggap tersedia agar tetap bisa diranking.
    imageUrl: node.imageUrl || '',
    productLink: node.productLink || '',
    longLink: node.offerLink || node.productLink || '',
    isFreeSample: false,
    officialShop: false,
    sourceType: 'openapi'
  };
}

/* Plan query yang sudah terbukti diterima API — dipakai ulang selama proses server hidup. */
let cachedPlan = null;

async function fetchProductOffers({ maxProducts = 500, pageSize = 50 } = {}) {
  const creds = getCredentials();
  if (!creds.configured) {
    throw new OpenApiError('Kredensial Open API belum diatur. Isi SHOPEE_APP_ID dan SHOPEE_APP_SECRET di file .env lalu jalankan ulang aplikasi.', { code: 'NO_CREDENTIALS' });
  }
  const limit = Math.max(1, Math.min(50, pageSize));
  const max = Math.max(1, Math.min(1000, maxProducts));

  let plan = cachedPlan || defaultPlan();
  let probed = false;      // probing skema hanya dibutuhkan sekali per proses
  let introspected = false;
  let page = 1;
  let pagesFetched = 0;
  let hasNext = true;
  let totalNodes = 0;
  const products = [];
  const seen = new Set();

  while (hasNext && products.length < max && page <= Math.ceil(max / limit) + 2) {
    let data;
    try {
      const variables = { page, limit };
      for (const a of plan.args) {
        if (a.value !== undefined) variables[a.name] = a.value;
      }
      data = await callGraphql(
        { operationName: 'productOfferV2', query: buildOfferQuery(plan), variables },
        creds
      );
    } catch (err) {
      // Probing skema otomatis: hapus field/argumen yang ditolak server, lalu coba lagi (halaman 1 saja).
      const canProbe = err instanceof OpenApiError && err.graphql && !probed && page === 1;
      if (!canProbe) throw err;
      const fix = applyGraphQLError(plan, err.message);
      if (fix && fix.replaceFieldName) {
        if (introspected) throw err;
        introspected = true;
        const found = await discoverOfferFieldName(creds);
        if (!found || found === plan.fieldName) throw err;
        plan = { ...plan, fieldName: found };
        probed = true;
        continue;
      }
      if (!fix) throw err;
      plan = fix;
      probed = true;
      continue;
    }

    if (!cachedPlan) cachedPlan = plan;

    const offer = data[plan.fieldName] || {};
    const nodes = extractNodes(offer);
    pagesFetched += 1;
    totalNodes += nodes.length;
    for (const node of nodes) {
      if (!node || !node.itemId) continue;
      const mapped = mapNodeToProduct(node);
      if (!mapped.id || !mapped.name) continue;
      if (seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      products.push(mapped);
      if (products.length >= max) break;
    }
    hasNext = nextHasNext(offer.pageInfo || offer.page_info, nodes, limit);
    page += 1;
    if (hasNext) await sleep(400);
  }

  return {
    products,
    pagesFetched,
    pagesExpected: hasNext ? null : pagesFetched,
    hasNext,
    totalNodes,
    queryField: plan.fieldName,
    fieldsUsed: plan.fields.length,
    note: 'Open API tidak memisahkan penjualan 30 hari, tidak menyediakan label Komisi XTRA resmi, dan tidak menyediakan stok; field sales dipakai sebagai proxy penjualan.'
  };
}

/** Uji kredensial + skema dengan 1 produk. Mengembalikan diagnostik tanpa menyentuh data tersimpan. */
async function testConnection() {
  const creds = getCredentials();
  if (!creds.configured) {
    throw new OpenApiError('Kredensial Open API belum diatur. Isi SHOPEE_APP_ID dan SHOPEE_APP_SECRET di file .env lalu jalankan ulang aplikasi.', { code: 'NO_CREDENTIALS' });
  }
  const started = Date.now();
  const result = await fetchProductOffers({ maxProducts: 1, pageSize: 1 });
  const plan = cachedPlan || defaultPlan();
  const sample = result.products[0] || null;
  return {
    endpoint: ENDPOINT,
    appIdHint: creds.appId.slice(0, 4) + '…',
    latencyMs: Date.now() - started,
    pagesFetched: result.pagesFetched,
    queryField: plan.fieldName,
    fieldsUsed: plan.fields.length,
    args: plan.args.map((a) => a.name),
    pageInfoFields: plan.pageInfoFields.slice(),
    droppedFields: CANDIDATE_FIELDS.filter((f) => !plan.fields.includes(f)),
    sample: sample
      ? { id: sample.id, name: sample.name.slice(0, 80), price: sample.price, commissionRate: sample.commissionRate }
      : null
  };
}

module.exports = {
  ENDPOINT,
  OpenApiError,
  getCredentials,
  sign,
  sleep,
  CANDIDATE_FIELDS,
  defaultPlan,
  buildOfferQuery,
  classifyGraphQLError,
  applyGraphQLError,
  discoverOfferFieldName,
  extractNodes,
  nextHasNext,
  fetchProductOffers,
  testConnection,
  mapNodeToProduct,
  parseMoney,
  parseCommissionRate
};