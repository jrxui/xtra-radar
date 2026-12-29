'use strict';

/**
 * Klien Shopee Affiliate Open API (GraphQL) — tanpa dependency.
 *
 * Ciri khusus: tidak perlu screenshot atau pencocokan skema manual.
 * - Field/argumen yang ditolak server dihapus otomatis dari pesan error GraphQL (probing).
 * - Argumen opsional (keyword, kategori) punya daftar nama kandidat; nama yang ditolak
 *   dicoba diganti dengan kandidat berikutnya sebelum akhirnya dilepas.
 * - Nama field offer yang berbeda dicari lewat introspeksi (__schema).
 * - Skema yang terbukti (field + pageInfo) di-cache selama proses server hidup;
 *   hasil probing negatif/renama juga diingat agar tidak mencoba hal yang sama lagi.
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

/* Field node kandidat. Yang ditolak API akan dihapus otomatis lewat probing error. */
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

/* Kandidat nama argumen kategori (berurutan; yang ditolak dicoba kandidat berikutnya). */
const CATEGORY_ARG_CANDIDATES = ['categoryId', 'categoryid', 'catId', 'catid'];

function defaultSchema() {
  return {
    fieldName: 'productOfferV2',
    fields: CANDIDATE_FIELDS.slice(),
    pageInfoFields: ['page', 'limit', 'hasNextPage']
  };
}

/* Skema yang terbukti diterima API + catatan hasil probing antar-panggilan. */
let cachedSchema = null;
const provenUnsupported = new Set();
const provenRenames = new Map();

/**
 * Bangun plan query untuk satu permintaan.
 * opts: { keyword?: string, categoryId?: number }
 */
function buildPlan(opts = {}) {
  const schema = cachedSchema || defaultSchema();
  const args = [
    { name: 'page', type: 'Int' },
    { name: 'limit', type: 'Int' }
  ];
  if (!provenUnsupported.has('listType')) args.push({ name: 'listType', type: 'Int', value: 2 });
  if (!provenUnsupported.has('sortType')) args.push({ name: 'sortType', type: 'Int', value: 1 });

  if (opts.keyword) {
    if (!provenUnsupported.has('keyword')) {
      const name = provenRenames.get('keyword') || 'keyword';
      args.push({
        name,
        type: 'String',
        value: opts.keyword,
        logical: 'keyword',
        candidates: ['keyword'],
        tried: [name]
      });
    }
  }
  if (opts.categoryId) {
    if (!provenUnsupported.has('category')) {
      const cands = CATEGORY_ARG_CANDIDATES.filter((c) => !provenUnsupported.has(c));
      if (cands.length) {
        const proven = provenRenames.get('category');
        const name = proven && cands.includes(proven) ? proven : cands[0];
        args.push({
          name,
          type: 'Int',
          value: opts.categoryId,
          logical: 'category',
          candidates: cands,
          tried: [name]
        });
      }
    }
  }

  return {
    fieldName: schema.fieldName,
    fields: schema.fields.slice(),
    args,
    pageInfoFields: schema.pageInfoFields.slice()
  };
}

function buildOfferQuery(plan) {
  const varDefs = plan.args.map((a) => `$${a.name}: ${a.type || 'Int'}`).join(', ');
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
 * Coba perbaiki plan berdasarkan pesan error GraphQL.
 * Hasil: { plan? } (field dihapus), { plan, renamed } (argumen ganti kandidat),
 * { plan, unsupported } (kandidat argumen habis), { replaceFieldName } (introspeksi),
 * atau null (tidak bisa diperbaiki / bukan error skema).
 */
function probePlan(plan, message) {
  const info = classifyGraphQLError(message);
  if (info.kind === 'field') {
    if (info.name === plan.fieldName) return { replaceFieldName: true };
    if (plan.fields.includes(info.name)) {
      return { plan: { ...plan, fields: plan.fields.filter((f) => f !== info.name) } };
    }
    if (plan.pageInfoFields.includes(info.name)) {
      return { plan: { ...plan, pageInfoFields: plan.pageInfoFields.filter((f) => f !== info.name) } };
    }
    return null;
  }
  if (info.kind === 'argument') {
    const idx = plan.args.findIndex((a) => a.name === info.name);
    if (idx === -1) return null;
    const arg = plan.args[idx];
    const cands = Array.isArray(arg.candidates) && arg.candidates.length ? arg.candidates : [arg.name];
    const tried = new Set(Array.isArray(arg.tried) ? arg.tried : [arg.name]);
    tried.add(arg.name);
    const next = cands.find((c) => !tried.has(c));
    const args = plan.args.slice();
    if (next) {
      args[idx] = { ...arg, name: next, tried: [...tried, next] };
      return { plan: { ...plan, args }, renamed: { from: info.name, to: next } };
    }
    return { plan: { ...plan, args: args.filter((_, i) => i !== idx) }, unsupported: info.name };
  }
  return null;
}

/** Nama logis dari nama argumen konkret ('categoryId' → 'category', 'keyword' → 'keyword'). */
function logicalNameOf(argName) {
  if (argName === 'keyword') return 'keyword';
  if (CATEGORY_ARG_CANDIDATES.includes(argName)) return 'category';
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

async function fetchProductOffers({ maxProducts = 10000, pageSize = 50, keyword = null, categoryId = null } = {}) {
  const creds = getCredentials();
  if (!creds.configured) {
    throw new OpenApiError('Kredensial Open API belum diatur. Isi SHOPEE_APP_ID dan SHOPEE_APP_SECRET di file .env lalu jalankan ulang aplikasi.', { code: 'NO_CREDENTIALS' });
  }
  const limit = Math.max(1, Math.min(50, pageSize));
  const max = Math.max(1, Math.min(10000, maxProducts));
  const cleanKeyword = typeof keyword === 'string' ? keyword.trim().slice(0, 100) : '';
  const cleanCategory = Number.isInteger(Number(categoryId)) && Number(categoryId) > 0 ? Number(categoryId) : null;

  let plan = buildPlan({ keyword: cleanKeyword || null, categoryId: cleanCategory });
  let introspected = false;
  let probeBudget = 20;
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
      // Probing skema otomatis: hapus/ganti field-argumen yang ditolak server, lalu coba lagi.
      const canProbe = err instanceof OpenApiError && err.graphql && page === 1 && probeBudget > 0;
      if (!canProbe) throw err;
      const probe = probePlan(plan, err.message);
      if (!probe) throw err;
      probeBudget -= 1;
      if (probe.replaceFieldName) {
        if (introspected) throw err;
        introspected = true;
        const found = await discoverOfferFieldName(creds);
        if (!found || found === plan.fieldName) throw err;
        plan = { ...plan, fieldName: found };
        continue;
      }
      if (probe.renamed) {
        const logical = logicalNameOf(probe.renamed.from);
        if (logical) provenRenames.set(logical, probe.renamed.to);
      }
      if (probe.unsupported) {
        provenUnsupported.add(probe.unsupported);
        const logical = logicalNameOf(probe.unsupported);
        if (logical) provenUnsupported.add(logical);
      }
      if (probe.plan) plan = probe.plan;
      continue;
    }

    if (!cachedSchema) {
      cachedSchema = {
        fieldName: plan.fieldName,
        fields: plan.fields.slice(),
        pageInfoFields: plan.pageInfoFields.slice()
      };
    }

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

  const keywordApplied = cleanKeyword && plan.args.some((a) => a.logical === 'keyword') ? cleanKeyword : null;
  const categoryApplied = cleanCategory && plan.args.some((a) => a.logical === 'category') ? cleanCategory : null;

  return {
    products,
    pagesFetched,
    pagesExpected: hasNext ? null : pagesFetched,
    hasNext,
    totalNodes,
    queryField: plan.fieldName,
    fieldsUsed: plan.fields.length,
    argsUsed: plan.args.map((a) => a.name),
    applied: {
      keyword: keywordApplied,
      categoryId: categoryApplied,
      unsupported: [...provenUnsupported].sort()
    },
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
  const sample = result.products[0] || null;
  return {
    endpoint: ENDPOINT,
    appIdHint: creds.appId.slice(0, 4) + '…',
    latencyMs: Date.now() - started,
    pagesFetched: result.pagesFetched,
    queryField: result.queryField,
    fieldsUsed: result.fieldsUsed,
    argsUsed: result.argsUsed,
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
  CATEGORY_ARG_CANDIDATES,
  defaultSchema,
  buildPlan,
  buildOfferQuery,
  classifyGraphQLError,
  probePlan,
  logicalNameOf,
  discoverOfferFieldName,
  extractNodes,
  nextHasNext,
  fetchProductOffers,
  testConnection,
  mapNodeToProduct,
  parseMoney,
  parseCommissionRate
};