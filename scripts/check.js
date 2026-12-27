'use strict';

/**
 * Pemeriksaan cepat XtraRadar tanpa dependency:
 *   node scripts/check.js   (atau: npm run check)
 * Memuat data/store.json, menghitung ulang dataset dengan mesin skor terkini,
 * lalu memverifikasi invariant penting. Exit code 1 bila ada yang gagal.
 */

const { loadStore } = require('../src/store');
const { computeDataset } = require('../src/scoring');
const { getSeasonContext } = require('../src/categories');

const failures = [];
function check(cond, message) {
  if (!cond) failures.push(message);
}

const store = loadStore();
const dataset = computeDataset({ catalog: store.catalog, snapshots: store.snapshots });
const meta = dataset.meta;
const items = dataset.items;

console.log('XtraRadar — pemeriksaan data & skor');
console.log('-------------------------------------');
console.log(`Mode              : ${meta.mode}`);
console.log(`Snapshot tersimpan: ${meta.snapshotCount}`);
console.log(`Sumber terakhir   : ${meta.sourceLabel}`);
if (meta.capturedAt) console.log(`Waktu snapshot    : ${meta.capturedAt}`);
console.log(`Kandidat / eligible / dikecualikan: ${meta.poolCount} / ${meta.analyzedCount} / ${meta.excludedCount}`);
console.log(`Ditampilkan       : ${meta.trackedCount} / ${meta.topN}`);
console.log(`Momen aktif       : ${meta.season ? meta.season.label : getSeasonContext().label}`);
console.log(`Label             : ${JSON.stringify(dataset.distribution.labels)}`);

if (meta.mode === 'empty') {
  console.log('\nBelum ada snapshot. Jalankan sinkronisasi dashboard atau impor JSON terlebih dahulu.');
  process.exit(0);
}

check(meta.trackedCount === Math.min(meta.topN, meta.analyzedCount), 'trackedCount harus = min(topN, analyzedCount)');
check(items.length === meta.trackedCount, 'items.length harus sama dengan meta.trackedCount');
check(items.length > 0, 'Dataset live harus punya minimal 1 produk');

const seen = new Set();
let prevScore = Infinity;
let sumLabels = 0;
for (const label of ['Sedang Trending', 'Berpotensi Trending', 'Bertumbuh', 'Stabil']) {
  sumLabels += dataset.stats[{
    'Sedang Trending': 'trendingCount',
    'Berpotensi Trending': 'potentialCount',
    Bertumbuh: 'growingCount',
    Stabil: 'stableCount'
  }[label]];
}

items.forEach((it, idx) => {
  const tag = `#${it.rank} ${it.id}`;
  check(it.rank === idx + 1, `${tag}: rank tidak berurutan`);
  check(!seen.has(it.id), `${tag}: id duplikat`);
  seen.add(it.id);
  check(!!it.name, `${tag}: nama kosong`);
  check(it.price > 0, `${tag}: harga harus > 0`);
  check(it.commissionRate > 0, `${tag}: komisi harus > 0`);
  check(it.stock > 0, `${tag}: stok harus > 0`);
  for (const key of ['radarScore', 'trendScore', 'potentialScore']) {
    check(Number.isFinite(it[key]) && it[key] >= 0 && it[key] <= 100, `${tag}: ${key} di luar 0–100`);
  }
  check(it.radarScore <= prevScore, `${tag}: tidak terurut menurun berdasarkan Skor Radar`);
  prevScore = it.radarScore;
  const expectedEst = Math.round((it.price * it.commissionRate) / 100);
  check(Math.abs(it.estCommission - expectedEst) <= 1, `${tag}: estCommission tidak sama dengan harga × komisi`);
  check(['Sedang Trending', 'Berpotensi Trending', 'Bertumbuh', 'Stabil'].includes(it.label), `${tag}: label tidak dikenal`);
  check(['aktual', 'proxy'].includes(it.momentumSource), `${tag}: momentumSource tidak dikenal`);
  check(Array.isArray(it.history) && it.history.length >= 1, `${tag}: riwayat snapshot kosong`);
  check(Array.isArray(it.reasons) && it.reasons.length >= 1, `${tag}: alasan kosong`);
  check(Array.isArray(it.risks), `${tag}: risks harus array`);
  if (it.momentumSource === 'aktual') {
    check(it.momentumDetails && Number.isFinite(it.momentumDetails.dailyDelta), `${tag}: momentumDetails aktual tidak lengkap`);
  }
});
check(sumLabels === items.length, 'Jumlah label di stats harus sama dengan jumlah produk');
check(Object.values(dataset.distribution.labels).reduce((a, b) => a + b, 0) === items.length, 'Distribusi label tidak konsisten');

const st = dataset.stats;
console.log(`Momentum aktual / proxy: ${meta.actualMomentumCount} / ${meta.proxyMomentumCount}`);
console.log(`Median komisi/sale: Rp${st.medianCommission.toLocaleString('id-ID')} (median rate ${st.medianRate}%)`);
console.log(`Kategori teratas  : ${st.topCategory ? `${st.topCategory.category} (${st.topCategory.count})` : '—'}`);
console.log(`Cocok momen aktif : ${meta.seasonMatches} produk`);

if (items.length) {
  console.log('\nTop 5:');
  for (const it of items.slice(0, 5)) {
    console.log(`  #${it.rank} [${it.label}] Radar ${it.radarScore} · Tren ${it.trendScore} · Potensi ${it.potentialScore} — ${it.name.slice(0, 60)}`);
  }
}

console.log('');
if (failures.length) {
  console.error(`GAGAL: ${failures.length} masalah ditemukan:`);
  for (const f of failures.slice(0, 30)) console.error('  - ' + f);
  process.exit(1);
}
console.log(`OK: ${items.length} produk lolos semua pemeriksaan (skor v${meta.scoringVersion}).`);
