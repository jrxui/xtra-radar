'use strict';

/**
 * Pemeriksaan offline parser CSV XtraRadar (tanpa jaringan):
 *   node scripts/check-csv.js
 * Menguji deteksi delimiter, parser berkutip, pemetaan header Indonesia/Inggris,
 * normalisasi angka/komisi, id sintetis stabil, dan penanganan baris bermasalah.
 * Exit code 1 bila ada yang gagal.
 */

const {
  parseNumber,
  parseRateValue,
  detectDelimiter,
  parseDelimited,
  normHeader,
  buildHeaderMap,
  fnv1a,
  parseCsvProducts
} = require('../src/csv');

let failures = 0;
function check(cond, message) {
  if (!cond) {
    failures += 1;
    console.error('  GAGAL: ' + message);
  }
}

console.log('XtraRadar — pemeriksaan parser CSV (offline)');
console.log('---------------------------------------------');

/* parseNumber */
check(parseNumber('Rp50.000') === 50000, 'parseNumber "Rp50.000"');
check(parseNumber('12.000.00') === 12000, 'parseNumber "12.000.00"');
check(parseNumber('12,000.00') === 12000, 'parseNumber "12,000.00"');
check(parseNumber('120,000') === 120000, 'parseNumber "120,000"');
check(parseNumber('120,50') === 120.5, 'parseNumber "120,50"');
check(parseNumber('120000') === 120000, 'parseNumber "120000"');
check(parseNumber('') === null && parseNumber(null) === null && parseNumber('abc') === null, 'parseNumber nilai tak valid → null');

/* parseRateValue */
check(parseRateValue('10%') === 10, 'rate "10%" → 10');
check(parseRateValue('0.1') === 10, 'rate "0.1" → 10');
check(parseRateValue(10) === 10, 'rate 10 → 10');
check(parseRateValue(1) === 1, 'rate 1 → 1 (persen, bukan fraksi)');
check(parseRateValue('8,5%') === 8.5, 'rate "8,5%" → 8.5');

/* normHeader + buildHeaderMap */
check(normHeader('Nama Produk') === 'namaproduk', 'normHeader spasi → kosong, huruf kecil');
check(normHeader('product_link') === 'productlink', 'normHeader underscore dihapus');
const hmap = buildHeaderMap(['Nama Produk', 'Harga', 'Komisi', 'Terjual', 'Link Produk', 'Kolom Asing']);
check(Object.values(hmap).includes('name') && Object.values(hmap).includes('price'), 'headerMap: nama & harga terpetakan');
check(Object.values(hmap).includes('commissionRate') && Object.values(hmap).includes('sold') && Object.values(hmap).includes('productLink'), 'headerMap: komisi/terjual/link terpetakan');
check(Object.keys(hmap).length === 5, 'headerMap: kolom asing diabaikan');

/* detectDelimiter + parseDelimited */
check(detectDelimiter('a,b,c\n1,2,3') === ',', 'delimiter koma');
check(detectDelimiter('a;b;c\n1;2;3') === ';', 'delimiter titik koma');
check(detectDelimiter('a\tb\tc\n1\t2\t3') === '\t', 'delimiter tab');
const quoted = parseDelimited('name,note\n"Barang, murah","baris1\nbaris2"\n');
check(quoted.rows.length === 2, 'parseDelimited: jumlah baris');
check(quoted.rows[1][0] === 'Barang, murah', 'parseDelimited: koma dalam kutip');
check(quoted.rows[1][1] === 'baris1\nbaris2', 'parseDelimited: newline dalam kutip');
const escQuote = parseDelimited('a,b\n"x""y",z\n');
check(escQuote.rows[1][0] === 'x"y', 'parseDelimited: escape "" → "');
const crlf = parseDelimited('a,b\r\n1,2\r\n');
check(crlf.rows.length === 2 && crlf.rows[1][1] === '2', 'parseDelimited: CRLF');
const bom = parseDelimited('\uFEFFname,price\nTas,5000\n');
check(bom.rows[0][0] === 'name' && bom.rows[1][0] === 'Tas', 'parseDelimited: BOM dibuang');

/* fnv1a */
check(fnv1a('tas|ransel') === fnv1a('tas|ransel'), 'fnv1a deterministik');
check(fnv1a('tas') !== fnv1a('sepatu'), 'fnv1a berbeda untuk input berbeda');

/* parseCsvProducts: header Inggris dengan id */
const csvEn = [
  'id,name,price,commissionRate,sold,productLink',
  '123,Test Product,"Rp50.000",10%,120,https://s.shopee.co.id/x',
  '124,Produk Lain,Rp25.000,5%,50,https://s.shopee.co.id/y'
].join('\n');
const rEn = parseCsvProducts(csvEn);
check(rEn.ok === true, 'CSV EN: ok');
check(rEn.products.length === 2 && rEn.totalRows === 2, 'CSV EN: 2 produk');
check(rEn.products[0].id === '123' && rEn.products[0].price === 50000, 'CSV EN: id & harga');
check(rEn.products[0].commissionRate === 10 && rEn.products[0].sold === 120, 'CSV EN: komisi & terjual');
check(rEn.mappedFields.includes('estCommission') === false, 'CSV EN: tanpa kolom estCommission');

/* parseCsvProducts: header Indonesia, delimiter titik koma, tanpa id */
const csvId = [
  'nama produk;harga;komisi;terjual;link produk;rating;toko',
  'Tas Ransel Premium;Rp120.000;8,5%;300;https://shopee.co.id/produk;4,9/5;Toko Maju'
].join('\n');
const rId = parseCsvProducts(csvId);
check(rId.ok === true && rId.delimiter === ';', 'CSV ID: ok, delimiter ;');
const p = rId.products[0];
check(p.name === 'Tas Ransel Premium', 'CSV ID: nama');
check(p.price === 120000, 'CSV ID: harga "Rp120.000"');
check(p.commissionRate === 8.5, 'CSV ID: komisi "8,5%" → 8.5');
check(p.sold === 300, 'CSV ID: terjual');
check(p.ratingStar === 4.9, 'CSV ID: rating "4,9/5" → 4.9');
check(p.shopName === 'Toko Maju' && p.productLink === 'https://shopee.co.id/produk', 'CSV ID: toko & link');
check(/^csv_[a-z0-9]+$/.test(p.id), 'CSV ID: id sintetis stabil formatnya');
const rId2 = parseCsvProducts(csvId);
check(rId2.products[0].id === p.id, 'CSV ID: id sintetis sama untuk input sama (dedupe)');

/* Baris bermasalah */
const csvBad = 'name,price\nProduk Bagus,1000\n,2000\nProduk Lain,abc\n';
const rBad = parseCsvProducts(csvBad);
check(rBad.ok === true && rBad.products.length === 2, 'CSV buruk: 2 valid, 1 dilewati');
check(rBad.skipped === 1 && rBad.errors.length === 1 && /Baris 3/.test(rBad.errors[0]), 'CSV buruk: skip tercatat dengan nomor baris');
check(rBad.products[1].price === 0, 'CSV buruk: harga non-angka → 0');

/* Error tingkat file */
check(parseCsvProducts('').ok === false && parseCsvProducts('').error === 'EMPTY', 'CSV kosong → EMPTY');
check(parseCsvProducts('name,price\n').ok === false && parseCsvProducts('name,price\n').error === 'NO_ROWS', 'CSV tanpa baris data → NO_ROWS');
const noHdr = parseCsvProducts('foo,bar\n1,2\n');
check(noHdr.ok === false && noHdr.error === 'NO_HEADER', 'CSV tanpa header dikenali → NO_HEADER');

/* Batas maxProducts */
let many = 'name\n';
for (let i = 0; i < 50; i++) many += `Produk ${i}\n`;
const rMax = parseCsvProducts(many, { maxProducts: 10 });
check(rMax.products.length === 10, 'maxProducts: terpotong sesuai batas');

console.log('');
if (failures) {
  console.error(`GAGAL: ${failures} pemeriksaan parser CSV tidak lolos.`);
  process.exit(1);
}
console.log('OK: semua pemeriksaan parser CSV lolos (offline).');