'use strict';

/**
 * Pemeriksaan offline fitur Konten (tanpa jaringan):
 *   node scripts/check-content.js
 * Mencakup: mesin ZIP (CRC32 + round-trip struktur), generator caption,
 * penyimpanan/impor ulasan (JSON, datar, CSV), dan penghapusan.
 * Exit code 1 bila ada yang gagal.
 */

const { crc32, createZip, safeEntryName } = require('../src/zip');
const { generateCaptions } = require('../src/captions');
const {
  makeEmpty, importReviews, parseReviewsCsv, listReviews, deleteReviewProduct
} = require('../src/reviews');

let failures = 0;
function check(cond, message) {
  if (!cond) {
    failures += 1;
    console.error('  GAGAL: ' + message);
  }
}

console.log('XtraRadar — pemeriksaan fitur Konten (offline)');
console.log('----------------------------------------------');

/* ----------------------------- ZIP ----------------------------- */
check(crc32(Buffer.from('123456789')) === 0xcbf43926, 'crc32("123456789") = 0xCBF43926');
check(crc32(Buffer.from('')) === 0, 'crc32("") = 0');

const zipEntries = [
  { name: 'halo.txt', data: Buffer.from('halo dunia', 'utf8') },
  { name: 'data biner.dat', data: Buffer.from([0, 1, 2, 254, 255]) },
  { name: 'kosong.txt', data: Buffer.alloc(0) }
];
const zip = createZip(zipEntries);
check(Buffer.isBuffer(zip) && zip.length > 0, 'createZip mengembalikan Buffer');
check(zip.readUInt32LE(0) === 0x04034b50, 'ZIP: local header signature di offset 0');

// EOCD harus 22 byte terakhir (tanpa komentar)
const eocdOffset = zip.length - 22;
check(zip.readUInt32LE(eocdOffset) === 0x06054b50, 'ZIP: EOCD signature di akhir');
check(zip.readUInt16LE(eocdOffset + 8) === 3 && zip.readUInt16LE(eocdOffset + 10) === 3, 'ZIP: jumlah entri 3');

// Parse central directory → verifikasi nama, offset, dan isi (metode store)
const cdOffset = zip.readUInt32LE(eocdOffset + 16);
check(cdOffset < eocdOffset, 'ZIP: central directory sebelum EOCD');
let cursor = cdOffset;
const names = [];
for (let i = 0; i < 3; i++) {
  check(zip.readUInt32LE(cursor) === 0x02014b50, `ZIP: central header #${i + 1} signature`);
  const flags = zip.readUInt16LE(cursor + 8);
  check((flags & 0x0800) !== 0, `ZIP: entri #${i + 1} memakai flag UTF-8`);
  const compSize = zip.readUInt32LE(cursor + 20);
  const uncompSize = zip.readUInt32LE(cursor + 24);
  check(compSize === uncompSize, `ZIP: entri #${i + 1} metode store (compSize == uncompSize)`);
  const nameLen = zip.readUInt16LE(cursor + 28);
  const localOffset = zip.readUInt32LE(cursor + 42);
  const name = zip.slice(cursor + 46, cursor + 46 + nameLen).toString('utf8');
  names.push(name);
  check(zip.readUInt32LE(localOffset) === 0x04034b50, `ZIP: entri #${i + 1} local header di offset tercatat`);
  const localNameLen = zip.readUInt16LE(localOffset + 26);
  const localExtraLen = zip.readUInt16LE(localOffset + 28);
  const dataStart = localOffset + 30 + localNameLen + localExtraLen;
  const data = zip.slice(dataStart, dataStart + uncompSize);
  const expected = zipEntries[i].data;
  check(data.length === expected.length && data.equals(expected), `ZIP: isi entri "${name}" round-trip utuh`);
  check(crc32(data) === zip.readUInt32LE(localOffset + 14), `ZIP: CRC entri "${name}" cocok`);
  cursor += 46 + nameLen + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
}
check(names[0] === 'halo.txt' && names[2] === 'kosong.txt', 'ZIP: nama entri tersimpan berurutan');

check(safeEntryName('a/b\\c:d*e?f"g<h>i|j.txt') === 'a-b-c-d-e-f-g-h-i-j.txt', 'safeEntryName: karakter terlarang diganti');
check(safeEntryName('') === 'file', 'safeEntryName: kosong → "file"');
check(safeEntryName('x'.repeat(300)).length === 150, 'safeEntryName: dipotong 150 karakter');

/* ----------------------------- Caption ----------------------------- */
const reviews = [
  { rating: 5, text: 'Pengiriman cepat, barang asli dan sesuai foto. Kualitas bagus!', reviewer: 'a' },
  { rating: 4, text: 'Murah worth it, ukuran pas di badan.', reviewer: 'b' },
  { rating: 2, text: 'Pengiriman lama sekali, kecewa.', reviewer: 'c' }
];
const product = { name: 'Tas Ransel Premium', price: 120000, ratingStar: 4.9, sold: 300 };
const cap = generateCaptions(product, reviews);
check(cap.basedOnReviews === true, 'caption: basedOnReviews true saat ada ulasan');
check(cap.reviewCount === 3 && cap.avgRating === 3.7, 'caption: jumlah & rata-rata rating');
check(Array.isArray(cap.themes) && cap.themes.length >= 2, 'caption: tema terdeteksi');
check(cap.themes.some((t) => t.label === 'pengiriman cepat'), 'caption: tema "pengiriman cepat" (dari ulasan positif saja)');
check(cap.variants.length === 3, 'caption: 3 varian gaya');
check(cap.variants.every((v) => v.id && v.label && v.text && v.text.length > 30), 'caption: semua varian berisi teks bermakna');
check(cap.variants.some((v) => v.text.includes('Tas Ransel Premium')), 'caption: nama produk muncul');
check(cap.variants.some((v) => v.text.includes('120.000')), 'caption: harga terformat Indonesia');
check(cap.quotes.length >= 1 && cap.quotes[0].length > 10, 'caption: kutipan ulasan terpilih');
check(cap.caution && /pengiriman lama/i.test(cap.caution), 'caption: catatan dari ulasan negatif');
check(typeof cap.hashtags === 'string' && cap.hashtags.startsWith('#') && cap.hashtags.includes('#racunshopee'), 'caption: hashtag');

const capNo = generateCaptions(product, []);
check(capNo.basedOnReviews === false, 'caption tanpa ulasan: basedOnReviews false');
check(capNo.variants.length === 3 && capNo.variants[0].text.includes('Tas Ransel Premium'), 'caption tanpa ulasan: tetap 3 varian generik');
check(capNo.variants.every((v) => !v.text.includes('null')), 'caption tanpa harga: tanpa string "null"');
const capNoPrice = generateCaptions({ name: 'Tanpa Harga' }, [{ rating: 5, text: 'Bagus sekali produknya, rekomendasi.' }]);
check(capNoPrice.basedOnReviews === true && capNoPrice.variants.every((v) => !v.text.includes('null')), 'caption dengan ulasan tanpa harga/terjual: tanpa string "null"');
const capEmpty = generateCaptions(null, null);
check(capEmpty && capEmpty.variants.length === 3, 'caption: input null tidak melempar error');

/* ----------------------------- Impor ulasan ----------------------------- */
// Bentuk 1: { products: [...] } + deduplikasi
const store1 = makeEmpty();
const r1 = importReviews(store1, {
  products: [
    { name: 'Tas A', id: '111', link: 'https://s.shopee.co.id/a', reviews: [
      { rating: 5, text: 'Bagus sekali', reviewer: 'x' },
      { rating: 5, text: 'Bagus sekali', reviewer: 'x' }
    ] }
  ]
});
check(r1.imported === 1 && r1.duplicates === 1, 'impor: duplikat identik terdeteksi');
check(store1.products['111'] && store1.products['111'].productId === '111', 'impor: kunci dari productId numerik');
const r1b = importReviews(store1, {
  products: [{ id: '111', reviews: [{ rating: 5, text: 'Bagus sekali', reviewer: 'x' }] }]
});
check(r1b.imported === 0 && r1b.duplicates === 1, 'impor ulang: semuanya duplikat');

// Bentuk 2: array datar (satu baris = satu ulasan), pengelompokan per produk
const store2 = makeEmpty();
const r2 = importReviews(store2, [
  { product: 'Sepatu B', rating: 5, review: 'Nyaman', video: 'https://x/v2.mp4' },
  { product: 'Sepatu B', rating: 4, text: 'Okay', date: '2026-12-01' },
  { product: 'Sepatu C' }
]);
check(r2.imported === 2, 'impor datar: 2 ulasan valid masuk');
const sepB = Object.values(store2.products).find((p) => p.name === 'Sepatu B');
check(!!sepB && sepB.reviews.length === 2 && sepB.reviews.filter((r) => r.videoUrl).length === 1, 'impor datar: pengelompokan + videoUrl');
check(sepB.reviews.some((r) => r.date && r.date.startsWith('2026-12-01')), 'impor datar: tanggal ternormalisasi');

// Bentuk 3: satu produk { name, reviews }
const store3 = makeEmpty();
const r3 = importReviews(store3, { name: 'Topi C', reviews: [{ rating: 3, text: 'Lumayan' }] });
check(r3.imported === 1 && store3.products['topi-c'], 'impor tunggal: slug nama sebagai kunci');

// Baris tak valid
const store4 = makeEmpty();
const r4 = importReviews(store4, { products: [{ reviews: [{ text: 'tanpa produk' }] }, { name: '' }] });
check(r4.imported === 0 && r4.skipped >= 2, 'impor: blok tanpa nama/id dilewati');

/* ----------------------------- CSV ulasan ----------------------------- */
const csvOk = parseReviewsCsv('produk;ulasan;rating;video\nTas D;Bagus sekali;5;https://x/v3.mp4\nTas D;Lambat;2;\n');
check(csvOk.ok === true && csvOk.delimiter === ';', 'csv ulasan: ok + delimiter ;');
check(csvOk.products.length === 1 && csvOk.products[0].reviews.length === 2, 'csv ulasan: 2 ulasan 1 produk');
const store5 = makeEmpty();
const r5 = importReviews(store5, { products: csvOk.products });
const l5 = listReviews(store5);
check(l5.length === 1 && l5[0].reviewCount === 2 && l5[0].videoCount === 1, 'csv→impor: hitungan ulasan & video');
check(l5[0].avgRating === 3.5, 'csv→impor: rata-rata rating 3,5');

// Regresi: kolom id numerik harus dipertahankan sebagai kunci produk (merge katalog)
const csvId = parseReviewsCsv('produk;id;ulasan;rating\nKaos X;25518296413;Bagus;5\n');
check(csvId.ok === true && csvId.products[0].key === '25518296413' && csvId.products[0].productId === '25518296413', 'csv ulasan: id numerik jadi kunci + productId');
const storeId = makeEmpty();
importReviews(storeId, { products: csvId.products });
check(storeId.products['25518296413'] && storeId.products['25518296413'].productId === '25518296413', 'impor csv: kunci tetap id numerik (tidak jatuh ke slug)');

check(parseReviewsCsv('').ok === false && parseReviewsCsv('').error === 'EMPTY', 'csv ulasan kosong → EMPTY');
check(parseReviewsCsv('ulasan,rating\nbagus,5\n').ok === false && parseReviewsCsv('ulasan,rating\nbagus,5\n').error === 'NO_HEADER', 'csv tanpa kolom produk → NO_HEADER');
check(parseReviewsCsv('produk,ulasan\n').ok === false && parseReviewsCsv('produk,ulasan\n').error === 'NO_ROWS', 'csv hanya header → NO_ROWS');
check(parseReviewsCsv('foo,bar\n1,2\n').ok === false, 'csv header asing → gagal');

/* ----------------------------- hapus ----------------------------- */
const del1 = deleteReviewProduct(store5, l5[0].key);
check(del1.deleted === 1 && del1.remaining === 0, 'hapus per produk');
check(deleteReviewProduct(store5, 'tidak-ada').deleted === 0, 'hapus kunci tak dikenal → 0');
importReviews(store5, { name: 'E', reviews: [{ text: 'x' }] });
importReviews(store5, { name: 'F', reviews: [{ text: 'y' }] });
const delAll = deleteReviewProduct(store5, null, { all: true });
check(delAll.remaining === 0, 'hapus semua');

console.log('');
if (failures) {
  console.error(`GAGAL: ${failures} pemeriksaan fitur Konten tidak lolos.`);
  process.exit(1);
}
console.log('OK: semua pemeriksaan fitur Konten lolos (offline).');