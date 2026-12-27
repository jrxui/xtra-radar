'use strict';

/**
 * Pemeriksaan offline klien Open API (tanpa jaringan, tanpa kredensial):
 *   node scripts/check-openapi.js
 * Menguji parsing uang/komisi, pemetaan node → produk, konstruksi query (termasuk
 * tipe argumen String/Int), buildPlan (keyword/kategori), probing error GraphQL
 * (penghapusan field, renama kandidat argumen, pelepasan argumen), dan hasNextPage.
 * Exit code 1 bila ada yang gagal.
 */

const {
  parseMoney,
  parseCommissionRate,
  mapNodeToProduct,
  buildOfferQuery,
  classifyGraphQLError,
  probePlan,
  buildPlan,
  defaultSchema,
  logicalNameOf,
  extractNodes,
  nextHasNext,
  CANDIDATE_FIELDS,
  CATEGORY_ARG_CANDIDATES
} = require('../src/openapi');

let failures = 0;
function check(cond, message) {
  if (!cond) {
    failures += 1;
    console.error('  GAGAL: ' + message);
  }
}

console.log('XtraRadar — pemeriksaan klien Open API (offline)');
console.log('------------------------------------------------');

/* parseMoney */
check(parseMoney('Rp120.000') === 120000, 'parseMoney "Rp120.000" → 120000');
check(parseMoney('120000') === 120000, 'parseMoney "120000" → 120000');
check(parseMoney(120000) === 120000, 'parseMoney number → number');
check(parseMoney('12.000.00') === 12000, 'parseMoney "12.000.00" (format ID)');
check(parseMoney('12,000.00') === 12000, 'parseMoney "12,000.00" (campuran ID)');
check(parseMoney('120,000') === 120000, 'parseMoney "120,000" (format EN, ribuan)');
check(parseMoney('120,50') === 120.5, 'parseMoney "120,50" (desimal)');
check(parseMoney(null) === 0 && parseMoney(undefined) === 0 && parseMoney('') === 0, 'parseMoney nilai kosong → 0');
check(parseMoney(12000000000) === 120000, 'parseMoney skala internal Shopee (×100.000)');
check(parseMoney(1200000007) === 1200000007, 'parseMoney angka besar bukan skala internal tetap');

/* parseCommissionRate */
check(parseCommissionRate('10%') === 10, 'parseCommissionRate "10%" → 10');
check(parseCommissionRate('5,5%') === 5.5, 'parseCommissionRate "5,5%" → 5.5');
check(parseCommissionRate(10) === 10, 'parseCommissionRate number');
check(parseCommissionRate(null) === 0 && parseCommissionRate('abc') === 0, 'parseCommissionRate nilai tak valid → 0');

/* mapNodeToProduct */
const node = {
  itemId: '123456',
  productName: 'Test Produk XtraRadar',
  price: 'Rp50.000',
  commissionRate: '10%',
  commission: 5000,
  sales: 120,
  historicalSold: 500,
  imageUrl: 'https://down-aka-id.img.susercontent.com/x.webp',
  shopName: 'Toko Contoh',
  shopId: 99,
  productLink: 'https://s.shopee.co.id/a',
  offerLink: 'https://s.shopee.co.id/b',
  ratingStar: '4.8',
  cmtCount: 30,
  likedCount: 7,
  catid: '7',
  ctime: 1700000000
};
const m = mapNodeToProduct(node);
check(m.id === '123456', 'mapNode: id dari itemId');
check(m.name === 'Test Produk XtraRadar', 'mapNode: nama');
check(m.shopName === 'Toko Contoh' && m.shopId === '99', 'mapNode: toko');
check(m.price === 50000, 'mapNode: harga "Rp50.000" → 50000');
check(m.commissionRate === 10, 'mapNode: komisi 10%');
check(m.estCommission === 5000, 'mapNode: estimasi komisi 5000');
check(m.sold === 120 && m.historicalSold === 500, 'mapNode: sold/historicalSold');
check(m.ratingStar === 4.8, 'mapNode: ratingStar string → number');
check(m.reviewCount === 30 && m.likedCount === 7, 'mapNode: cmtCount/likedCount');
check(m.catid === '7' && m.ctime === 1700000000, 'mapNode: catid/ctime');
check(m.stock === 1, 'mapNode: stok default 1');
check(m.longLink === 'https://s.shopee.co.id/b', 'mapNode: longLink dari offerLink');
check(m.sourceType === 'openapi', 'mapNode: sourceType openapi');

const m2 = mapNodeToProduct({ itemId: '1', productName: 'Tanpa Komisi', price: 25000, commissionRate: '0.1' });
check(m2.commissionRate === 10, 'mapNode: rate 0.1 (skala fraksi) → 10%');
check(m2.estCommission === 2500, 'mapNode: est dari harga × rate');
const m3 = mapNodeToProduct({ itemId: '2', productName: 'Harga skala internal', price: 2500000000, commission: 2500000000 });
check(m3.price === 25000, 'mapNode: harga skala internal (×100.000) → 25000');
check(m3.commissionRate === 100, 'mapNode: komisi implisit dari harga × commission skala internal');
check(m3.estCommission === 25000, 'mapNode: est komisi = nilai commission ternormalisasi');

/* defaultSchema + buildPlan */
const schema = defaultSchema();
check(schema.fieldName === 'productOfferV2', 'defaultSchema: fieldName');
check(schema.fields.length === CANDIDATE_FIELDS.length, 'defaultSchema: semua field kandidat');
check(schema.pageInfoFields.join(',') === 'page,limit,hasNextPage', 'defaultSchema: pageInfoFields');

const plan0 = buildPlan();
check(plan0.args.map((a) => a.name).join(',') === 'page,limit,listType,sortType', 'buildPlan default: argumen standar');
check(plan0.args.find((a) => a.name === 'listType').value === 2, 'buildPlan default: listType=2');
check(plan0.args.find((a) => a.name === 'sortType').value === 1, 'buildPlan default: sortType=1');

const planKw = buildPlan({ keyword: 'tas ransel' });
const kwArg = planKw.args.find((a) => a.logical === 'keyword');
check(!!kwArg && kwArg.name === 'keyword' && kwArg.type === 'String' && kwArg.value === 'tas ransel', 'buildPlan: argumen keyword String bernilai');

const planCat = buildPlan({ categoryId: 100640 });
const catArg = planCat.args.find((a) => a.logical === 'category');
check(!!catArg && catArg.name === 'categoryId' && catArg.type === 'Int' && catArg.value === 100640, 'buildPlan: argumen kategori Int bernilai');
check(catArg && catArg.candidates.join(',') === CATEGORY_ARG_CANDIDATES.join(','), 'buildPlan: kandidat nama argumen kategori');

const planBoth = buildPlan({ keyword: 'sepatu', categoryId: 5 });
check(planBoth.args.length === 6, 'buildPlan: keyword + kategori → 6 argumen');
check(planBoth.args.some((a) => a.logical === 'keyword' && a.value === 'sepatu') && planBoth.args.some((a) => a.logical === 'category' && a.value === 5), 'buildPlan: nilai keyword & kategori keduanya ada');

/* buildOfferQuery */
const q = buildOfferQuery(planKw);
check(q.includes('query productOfferV2($page: Int, $limit: Int, $listType: Int, $sortType: Int, $keyword: String)'), 'buildQuery: definisi variabel bertipe');
check(q.includes('keyword: $keyword'), 'buildQuery: argumen keyword dipakai');
check(q.includes('itemId') && q.includes('offerLink') && q.includes('ctime'), 'buildQuery: field kandidat masuk');
check(q.includes('pageInfo { page limit hasNextPage }'), 'buildQuery: pageInfo');
const qNoArgs = buildOfferQuery({ ...plan0, args: [{ name: 'page', type: 'Int' }, { name: 'limit', type: 'Int' }] });
check(qNoArgs.includes('productOfferV2(page: $page, limit: $limit)'), 'buildQuery: tanpa listType/sortType');
check(!qNoArgs.includes('listType'), 'buildQuery: listType hilang bila argumen dihapus');

/* classifyGraphQLError */
const c1 = classifyGraphQLError('Cannot query field "offerLink" on type "ProductOfferV2Node".');
check(c1.kind === 'field' && c1.name === 'offerLink', 'classify: field tidak dikenal');
const c2 = classifyGraphQLError('Unknown argument "sortType" on field "productOfferV2" of type "Query".');
check(c2.kind === 'argument' && c2.name === 'sortType', 'classify: argumen tidak dikenal');
const c3 = classifyGraphQLError('Cannot query field "hasNextPage" on type "ProductOfferV2PageInfo".');
check(c3.kind === 'field' && c3.name === 'hasNextPage', 'classify: field pageInfo');
const c4 = classifyGraphQLError('error [10020]: Invalid Authorization Header');
check(c4.kind === 'other', 'classify: error auth bukan field error');

/* probePlan */
const p1 = probePlan(plan0, 'Cannot query field "offerLink" on type "ProductOfferV2Node".');
check(p1 && p1.plan && !p1.plan.fields.includes('offerLink') && p1.plan.fields.includes('itemId'), 'probe: field ditolak → dihapus');
const p2 = probePlan(plan0, 'Unknown argument "sortType" on field "productOfferV2" of type "Query".');
check(p2 && p2.plan && !p2.plan.args.some((a) => a.name === 'sortType') && p2.unsupported === 'sortType', 'probe: argumen standar ditolak → dilepas + unsupported');
const p3 = probePlan(plan0, 'Cannot query field "hasNextPage" on type "ProductOfferV2PageInfo".');
check(p3 && p3.plan && p3.plan.pageInfoFields.join(',') === 'page,limit', 'probe: field pageInfo ditolak → dihapus');
const p4 = probePlan(plan0, 'Cannot query field "productOfferV2" on type "Query".');
check(p4 && p4.replaceFieldName === true, 'probe: field offer utama salah → sinyal introspeksi');
const p5 = probePlan(plan0, 'Cannot query field "fieldAneh" on type "ProductOfferV2Node".');
check(p5 === null, 'probe: field asing → null');
const p6 = probePlan(plan0, 'error [10020]: Invalid Authorization Header');
check(p6 === null, 'probe: error auth → null (bukan masalah skema)');

/* probePlan: renama kandidat argumen kategori */
const pCat = probePlan(planCat, 'Unknown argument "categoryId" on field "productOfferV2" of type "Query".');
check(pCat && pCat.renamed && pCat.renamed.from === 'categoryId' && pCat.renamed.to === 'categoryid', 'probe: categoryId ditolak → rename ke categoryid');
check(pCat && pCat.plan && pCat.plan.args.some((a) => a.name === 'categoryid' && a.value === 100640), 'probe: rename mempertahankan nilai');
const pCat2 = probePlan(pCat.plan, 'Unknown argument "categoryid" on field "productOfferV2" of type "Query".');
check(pCat2 && pCat2.renamed && pCat2.renamed.to === 'catId', 'probe: kategori kedua ditolak → catId');
let planCatExhausted = pCat2.plan;
for (const nm of ['catId']) {
  const r = probePlan(planCatExhausted, `Unknown argument "${nm}" on field "productOfferV2" of type "Query".`);
  planCatExhausted = r.plan;
}
const pCat3 = probePlan(planCatExhausted, 'Unknown argument "catid" on field "productOfferV2" of type "Query".');
check(pCat3 && pCat3.unsupported === 'catid' && !pCat3.plan.args.some((a) => a.logical === 'category'), 'probe: semua kandidat kategori habis → argumen dilepas + unsupported');

/* probePlan: keyword tanpa kandidat lain */
const pKw = probePlan(planKw, 'Unknown argument "keyword" on field "productOfferV2" of type "Query".');
check(pKw && pKw.unsupported === 'keyword' && !pKw.plan.args.some((a) => a.logical === 'keyword'), 'probe: keyword ditolak → dilepas + unsupported');

/* logicalNameOf */
check(logicalNameOf('categoryId') === 'category', 'logical: categoryId → category');
check(logicalNameOf('catid') === 'category', 'logical: catid → category');
check(logicalNameOf('keyword') === 'keyword', 'logical: keyword → keyword');
check(logicalNameOf('listType') === null, 'logical: listType → null');

/* extractNodes */
check(extractNodes({ nodes: [1, 2] }).length === 2, 'extractNodes: nodes');
check(extractNodes({ items: [1] }).length === 1, 'extractNodes: items');
check(extractNodes({ edges: [{ node: { a: 1 } }] })[0].a === 1, 'extractNodes: edges.node');
check(extractNodes(null).length === 0, 'extractNodes: null → []');

/* nextHasNext */
check(nextHasNext({ hasNextPage: true }, [{}], 50) === true, 'hasNext: pageInfo true');
check(nextHasNext({ hasNextPage: false }, [{}], 50) === false, 'hasNext: pageInfo false');
check(nextHasNext({ hasNextPage: 'true' }, [{}], 50) === true, 'hasNext: pageInfo string "true"');
check(nextHasNext(null, new Array(50).fill({}), 50) === true, 'hasNext: tanpa pageInfo, node penuh limit → lanjut');
check(nextHasNext(null, [{}], 50) === false, 'hasNext: tanpa pageInfo, node < limit → berhenti');
check(nextHasNext({ hasNextPage: true }, [], 50) === false, 'hasNext: nodes kosong → berhenti');

console.log('');
if (failures) {
  console.error(`GAGAL: ${failures} pemeriksaan klien Open API tidak lolos.`);
  process.exit(1);
}
console.log('OK: semua pemeriksaan klien Open API lolos (offline, tanpa kredensial).');