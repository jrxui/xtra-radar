'use strict';

/**
 * Pemeriksaan offline fitur produk manual (tanpa jaringan, tanpa menulis
 * data/store.json — semua operasi memakai opts.persist:false):
 *   node scripts/check-manual.js
 * Mencakup: parse URL produk Shopee, upsert+merge, snapshot 'manual-product',
 * carryover manual saat ingest sinkron, list, dan delete.
 * Exit code 1 bila ada yang gagal.
 */

const {
  parseShopeeProductUrl,
  upsertManualProduct,
  listManualProducts,
  deleteManualProduct,
  ingestPayload
} = require('../src/store');

let failures = 0;
function check(cond, message) {
  if (!cond) {
    failures += 1;
    console.error('  GAGAL: ' + message);
  }
}
function throwsWith(fn, code, message) {
  try {
    fn();
    check(false, message);
  } catch (err) {
    check(err.code === code, `${message} (kode: ${err.code || err.message})`);
  }
}

function freshStore() {
  return { version: 1, updatedAt: null, catalog: {}, snapshots: [] };
}
const NO_PERSIST = { persist: false };

console.log('XtraRadar — pemeriksaan produk manual (offline)');
console.log('------------------------------------------------');

/* ------------------------- parseShopeeProductUrl ------------------------- */
const u1 = parseShopeeProductUrl('https://shopee.co.id/product/462123491/25518296413');
check(u1 && u1.shopId === '462123491' && u1.itemId === '25518296413', 'url: pola /product/shopId/itemId');
const u2 = parseShopeeProductUrl('https://shopee.co.id/Produk-Contoh-i.462123491.25518296413');
check(u2 && u2.shopId === '462123491' && u2.itemId === '25518296413', 'url: pola -i.shopId.itemId');
const u3 = parseShopeeProductUrl('https://s.shopee.co.id/abc123XYZ');
check(u3 && u3.shortLink === true, 'url: link pendek terdeteksi');
check(parseShopeeProductUrl('https://tokopedia.com/produk/1/2') === null, 'url: domain lain → null');
const u5 = parseShopeeProductUrl('https://shopee.co.id/some-other-page');
check(u5 && u5.unparsed === true, 'url: shopee tanpa pola produk → unparsed');
check(parseShopeeProductUrl('bukan-url') === null, 'url: teks biasa → null');

/* ------------------------- upsert + snapshot ------------------------- */
const store = freshStore();
const r1 = upsertManualProduct(store, {
  url: 'https://shopee.co.id/product/462123491/25518296413',
  name: 'Kaos Observe Testing',
  price: 'Rp84.900',
  sold: 120,
  ratingStar: '4,8'
}, NO_PERSIST);
check(r1.updated === false, 'upsert baru: updated false');
check(r1.product.id === '25518296413', 'upsert: id dari URL');
check(r1.product.isManual === true && r1.product.sourceType === 'manual', 'upsert: flag manual');
check(r1.product.price === 84900, 'upsert: harga "Rp84.900" → 84900');
check(r1.product.ratingStar === 4.8, 'upsert: rating "4,8" → 4.8');
check(r1.eligible === false && r1.pendingCommission === true, 'upsert: komisi 0 → belum eligible (menunggu komisi)');
check(store.snapshots.length === 1 && store.snapshots[0].source === 'manual-product', 'upsert: snapshot manual-product dibuat');
check(store.snapshots[0].items['25518296413'] && store.snapshots[0].productCount === 1, 'upsert: item masuk snapshot');
check(!!store.catalog['25518296413'], 'upsert: katalog terisi');

// Merge: isi komisi saja, field lain dipertahankan
const r2 = upsertManualProduct(store, { id: '25518296413', commissionRate: '10%' }, NO_PERSIST);
check(r2.updated === true, 'upsert merge: updated true');
check(r2.product.commissionRate === 10, 'upsert merge: komisi "10%" → 10');
check(r2.product.name === 'Kaos Observe Testing' && r2.product.price === 84900, 'upsert merge: nama & harga dipertahankan');
check(r2.eligible === true, 'upsert merge: kini eligible');
check(store.snapshots.length === 2, 'upsert merge: snapshot baru (snapshot lama tidak diubah)');
check(store.snapshots[1].items['25518296413'].r === 10, 'snapshot merge: nilai komisi terbaru');

// Snapshot kedua membawa pool snapshot pertama
const r3 = upsertManualProduct(store, {
  url: 'https://shopee.co.id/product/111/222',
  name: 'Produk Manual Kedua',
  price: 25000,
  commissionRate: 5
}, NO_PERSIST);
check(r3.product.id === '222', 'upsert kedua: id dari URL');
check(Object.keys(store.snapshots[store.snapshots.length - 1].items).length === 2, 'snapshot: pool membawa produk sebelumnya');

// Id sintetis tanpa link
const r4 = upsertManualProduct(store, { name: 'Produk Tanpa Link', price: 5000, commissionRate: 5 }, NO_PERSIST);
check(/^man_produk-tanpa-link_[a-z0-9]+$/.test(r4.product.id), 'upsert tanpa link: id sintetis man_*');

// Validasi
throwsWith(() => upsertManualProduct(store, { url: 'https://s.shopee.co.id/abc' }, NO_PERSIST), 'BAD_PAYLOAD', 'upsert: link pendek ditolak dengan pesan jelas');
throwsWith(() => upsertManualProduct(store, {}, NO_PERSIST), 'BAD_PAYLOAD', 'upsert: tanpa link & nama ditolak');

/* ------------------------- list ------------------------- */
const list = listManualProducts(store);
check(list.length === 3, 'list: 3 produk manual');
const first = list.find((p) => p.id === '25518296413');
check(!!first && first.eligible === true && first.pendingCommission === false, 'list: produk terisi komisi eligible');
check(!!first && first.inLatestSnapshot === true, 'list: inLatestSnapshot true');
const pending = list.filter((p) => p.pendingCommission);
check(pending.length === 0, 'list: tidak ada yang pending (semua sudah diisi/diberi komisi)');

/* ------------------------- carryover saat ingest sinkron ------------------------- */
const payloadSync = [
  { id: '999', name: 'Produk Sync Biasa', price: 1000, commissionRate: 5, sold: 10, stock: 1 }
];
const rs1 = ingestPayload(store, { source: 'dashboard-komisi-xtra', capturedAt: new Date().toISOString(), products: payloadSync }, NO_PERSIST);
check(rs1.carriedManual === 3, 'carryover: 3 produk manual terbawa ke snapshot sinkron');
const latestItems = rs1.snapshot.items;
check(!!latestItems['999'] && !!latestItems['25518296413'] && !!latestItems['222'], 'carryover: id sync + manual ada di snapshot');
check(rs1.snapshot.productCount === 4, 'carryover: productCount = payload + manual');
check(rs1.snapshot.meta.carriedManual === 3, 'carryover: tercatat di meta');

// Produk manual yang ikut di payload → data sinkron menang, tidak di-carryover
const payloadWithManual = [
  { id: '25518296413', name: 'Kaos Observe Testing', price: 99000, commissionRate: 12, sold: 555, stock: 1 }
];
const rs2 = ingestPayload(store, { source: 'dashboard-komisi-xtra', capturedAt: new Date().toISOString(), products: payloadWithManual }, NO_PERSIST);
check(rs2.carriedManual === 2, 'carryover: hanya 2 manual lain yang carried (produk di payload tidak)');
check(rs2.snapshot.items['25518296413'].s === 555, 'carryover: data sinkron menang (sold 555)');
check(rs2.snapshot.items['25518296413'].r === 12, 'carryover: komisi dari payload');

// Katalog: produk yang tersentuh sync tidak lagi manual
check(store.catalog['25518296413'].isManual === false, 'carryover: produk yang masuk payload jadi produk sync biasa');
check(listManualProducts(store).length === 2, 'list: tinggal 2 produk manual setelah satu produk jadi produk sync');

/* ------------------------- delete ------------------------- */
const del1 = deleteManualProduct(store, { id: '222' }, NO_PERSIST);
check(del1.deleted === 1 && del1.remaining === 1, 'delete: satu produk manual terhapus');
check(!store.catalog['222'], 'delete: katalog kosong untuk id tersebut');
const latest2 = store.snapshots[store.snapshots.length - 1];
check(!latest2.items['222'], 'delete: hilang dari snapshot terbaru');
const del2 = deleteManualProduct(store, { id: '999' }, NO_PERSIST);
check(del2.deleted === 0, 'delete: produk sync biasa tidak ikut terhapus');
const del3 = deleteManualProduct(store, { all: true }, NO_PERSIST);
check(del3.remaining === 0, 'delete all: semua produk manual habis');

console.log('');
if (failures) {
  console.error(`GAGAL: ${failures} pemeriksaan produk manual tidak lolos.`);
  process.exit(1);
}
console.log('OK: semua pemeriksaan produk manual lolos (offline, store.json tidak tersentuh).');