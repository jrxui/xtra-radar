'use strict';

/**
 * Pemeriksaan offline klien Open API (tanpa jaringan, tanpa kredensial):
 *   node scripts/check-openapi.js
 * Menguji parsing uang/komisi, pemetaan node → produk, konstruksi query,
 * probing error GraphQL (penghapusan field/argumen/pageInfo), dan heuristik hasNextPage.
 * Exit code 1 bila ada yang gagal.
 */

const {
  parseMoney,
  parseCommissionRate,
  mapNodeToProduct,
  buildOfferQuery,
  classifyGraphQLError,
  applyGraphQLError,
  extractNodes,
  nextHasNext,
  defaultPlan,
  CANDIDATE_FIELDS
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

/* buildOfferQuery + defaultPlan */
const plan = defaultPlan();
check(plan.fieldName === 'productOfferV2', 'defaultPlan: fieldName');
check(plan.fields.length === CANDIDATE_FIELDS.length, 'defaultPlan: semua field kandidat');
check(plan.args.map((a) => a.name).join(',') === 'page,limit,listType,sortType', 'defaultPlan: argumen');
const q = buildOfferQuery(plan);
check(q.includes('query productOfferV2($page: Int, $limit: Int, $listType: Int, $sortType: Int)'), 'buildQuery: definisi variabel');
check(q.includes('productOfferV2(page: $page, limit: $limit, listType: $listType, sortType: $sortType)'), 'buildQuery: pemakaian argumen');
check(q.includes('itemId') && q.includes('offerLink') && q.includes('ctime'), 'buildQuery: field kandidat masuk');
check(q.includes('pageInfo { page limit hasNextPage }'), 'buildQuery: pageInfo');
const qNoArgs = buildOfferQuery({ ...plan, args: [{ name: 'page' }, { name: 'limit' }] });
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

/* applyGraphQLError (probing) */
const p1 = applyGraphQLError(plan, 'Cannot query field "offerLink" on type "ProductOfferV2Node".');
check(p1 && p1.fields && !p1.fields.includes('offerLink') && p1.fields.includes('itemId'), 'probe: field ditolak → dihapus');
const p2 = applyGraphQLError(plan, 'Unknown argument "sortType" on field "productOfferV2" of type "Query".');
check(p2 && p2.args.map((a) => a.name).join(',') === 'page,limit,listType', 'probe: argumen ditolak → dihapus');
const p3 = applyGraphQLError(plan, 'Cannot query field "hasNextPage" on type "ProductOfferV2PageInfo".');
check(p3 && p3.pageInfoFields.join(',') === 'page,limit', 'probe: field pageInfo ditolak → dihapus');
const p4 = applyGraphQLError(plan, 'Cannot query field "productOfferV2" on type "Query".');
check(p4 && p4.replaceFieldName === true, 'probe: field offer utama salah → sinyal introspeksi');
const p5 = applyGraphQLError(plan, 'Cannot query field "fieldAneh" on type "ProductOfferV2Node".');
check(p5 === null, 'probe: field asing → tidak bisa diperbaiki (null)');
const p6 = applyGraphQLError(plan, 'error [10020]: Invalid Authorization Header');
check(p6 === null, 'probe: error auth → null (bukan masalah skema)');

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