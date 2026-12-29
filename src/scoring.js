'use strict';

const { categorize, getSeasonContext, matchSeasonKeywords, formatDateId } = require('./categories');

const SCORING_VERSION = '1.1';
const TOP_N = 1000;
const DAY_MS = 86400000;
// Angka `sold` di dashboard ditampilkan dibulatkan; nilai 10000 = "10RB+" (batas atas).
const SOLD_CAP = 10000;

/* ---------------------------- helpers ---------------------------- */

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function round(v, digits = 0) {
  const f = 10 ** digits;
  return Math.round((Number(v) + Number.EPSILON) * f) / f;
}
function log1p(x) {
  return Math.log1p(Math.max(0, num(x)));
}

// Persentil = porsi kandidat dengan nilai lebih rendah (0..1).
// Nilai terkecil (atau metrik yang seluruhnya nol, mis. view_count) = 0,
// sehingga metrik kosong tidak memberi poin gratis ke semua produk.
function percentile(sorted, value) {
  if (!sorted || !sorted.length) return 0;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo / sorted.length;
}
function sortedCopy(arr) {
  return arr.slice().sort((a, b) => a - b);
}

function parseRate(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v == null ? '' : v).trim().replace(/%/g, '').replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/* ---------------------------- formatting (untuk alasan) ---------------------------- */

function fmtCompact(n) {
  n = num(n);
  if (Math.abs(n) >= 1e9) return `${round(n / 1e9, 1).toString().replace('.', ',')} M`;
  if (Math.abs(n) >= 1e6) return `${round(n / 1e6, 1).toString().replace('.', ',')} jt`;
  if (Math.abs(n) >= 1e3) return `${round(n / 1e3, 1).toString().replace('.0', '').replace('.', ',')} rb`;
  return `${Math.round(n)}`;
}
function fmtRp(n) {
  return 'Rp' + Math.round(num(n)).toLocaleString('id-ID');
}
function fmtRate(r) {
  return round(num(r), 2).toString().replace('.', ',');
}

/* ---------------------------- dataset ---------------------------- */

/**
 * @param {object} args
 * @param {Record<string, object>} args.catalog  produk ternormalisasi (id -> produk)
 * @param {Array<object>} args.snapshots  snapshot terurut naik (lama -> baru)
 * @param {Date} [args.now]
 * @param {object} [args.extraMeta]
 */
function computeDataset({ catalog = {}, snapshots = [], now = new Date(), extraMeta = {} }) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const season = getSeasonContext(nowDate);

  const snaps = snapshots
    .filter((s) => s && s.items && typeof s.items === 'object')
    .slice()
    .sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());

  const emptyDataset = buildEmptyDataset({ season, nowDate, extraMeta });
  if (!snaps.length) return emptyDataset;

  const latest = snaps[snaps.length - 1];
  const latestTime = new Date(latest.capturedAt).getTime();

  // Riwayat per produk (hanya metrik ringkas).
  const historyMap = new Map();
  for (const snap of snaps) {
    const t = new Date(snap.capturedAt).getTime();
    for (const [id, core] of Object.entries(snap.items || {})) {
      if (!core) continue;
      if (!historyMap.has(id)) historyMap.set(id, []);
      historyMap.get(id).push({
        t,
        capturedAt: snap.capturedAt,
        sold: num(core.s),
        hist: num(core.h),
        price: num(core.p),
        rate: num(core.r),
        stock: num(core.st),
        rating: num(core.rt),
        ratingCount: num(core.rc)
      });
    }
  }

  const rawPool = [];
  let excluded = 0;
  for (const id of Object.keys(latest.items || {})) {
    const p = catalog[id];
    if (!p) {
      excluded += 1;
      continue;
    }
    const price = num(p.price);
    const rate = num(p.commissionRate);
    const stock = num(p.stock);
    if (price <= 0 || rate <= 0 || stock <= 0) {
      excluded += 1;
      continue;
    }
    rawPool.push(p);
  }

  const prepared = rawPool.map((p) => {
    const price = num(p.price);
    const rate = num(p.commissionRate);
    const estCommission = num(p.estCommission, Math.round((price * rate) / 100));
    const sold = Math.max(0, num(p.sold));
    const hist = Math.max(sold, num(p.historicalSold));
    const ctime = num(p.ctime);
    const listedMs = ctime > 0 ? ctime * 1000 : null;
    const ageDays = listedMs ? Math.max(0.5, (nowMs - listedMs) / DAY_MS) : null;
    const effAge = ageDays == null ? 365 : ageDays;
    const salesPerDay = sold / Math.max(1, Math.min(30, effAge));
    const recencyShare = hist > 0 ? clamp(sold / hist, 0, 1) : (sold > 0 ? 1 : 0);
    // Kesegaran listing: meluruh mulus terhadap umur (1 tahun = 0,5; 2 tahun = 0,33;
    // 3 tahun = 0,25), tidak mentok di lantai untuk listing lama yang lazim di pool XTRA.
    const freshRaw = ageDays == null
      ? 0.3
      : clamp(1 / (1 + Math.max(0, ageDays - 14) / 365), 0, 1);

    const history = historyMap.get(p.id) || [];
    let prevPoint = null;
    let deltaDays = null;
    const latestHist = history.length ? history[history.length - 1] : null;
    if (latestHist) {
      for (let i = history.length - 2; i >= 0; i--) {
        const gap = (latestHist.t - history[i].t) / DAY_MS;
        if (gap >= 0.035) {
          prevPoint = history[i];
          deltaDays = gap;
          break;
        }
      }
    }
    const hasPrev = !!prevPoint;
    const deltaSold = hasPrev ? sold - num(prevPoint.sold) : null;
    const dailyDelta = hasPrev ? deltaSold / deltaDays : null;
    // Produk yang sudah mentok di batas tampilan (mis. 10RB+ → 10RB+) tidak bisa
    // diukur kenaikannya dari `sold`; delta 0 di sini berarti "tidak diketahui".
    const deltaCensored = hasPrev && num(prevPoint.sold) >= SOLD_CAP && sold >= SOLD_CAP;

    const rating = num(p.ratingStar);
    const ratingCount = num(p.ratingCount);
    const reviewCount = num(p.reviewCount);
    const likedCount = num(p.likedCount);
    const viewCount = num(p.viewCount);
    const catid = p.catid != null ? p.catid : null;
    const category = p.categoryHint || p.category || categorize(p.name, catid);
    const seasonInfo = matchSeasonKeywords(p.name, season);

    return {
      p,
      price, rate, estCommission, sold, hist, ageDays, salesPerDay, recencyShare, freshRaw,
      history, prevPoint, deltaDays, hasPrev, deltaSold, dailyDelta, deltaCensored,
      rating, ratingCount, reviewCount, likedCount, viewCount, category, seasonInfo
    };
  });

  if (!prepared.length) {
    return { ...emptyDataset, meta: { ...emptyDataset.meta, poolCount: Object.keys(latest.items || {}).length, excludedCount: excluded, snapshotCount: snaps.length } };
  }

  /* ---------- percentile arrays ---------- */
  const logs = {
    sold: sortedCopy(prepared.map((x) => log1p(x.sold))),
    hist: sortedCopy(prepared.map((x) => log1p(x.hist))),
    vel: sortedCopy(prepared.map((x) => log1p(x.salesPerDay))),
    recency: sortedCopy(prepared.map((x) => x.recencyShare)),
    likes: sortedCopy(prepared.map((x) => log1p(x.likedCount))),
    views: sortedCopy(prepared.map((x) => log1p(x.viewCount))),
    reviews: sortedCopy(prepared.map((x) => log1p(x.reviewCount))),
    rate: sortedCopy(prepared.map((x) => x.rate)),
    est: sortedCopy(prepared.map((x) => log1p(x.estCommission)))
  };
  const prevItems = prepared.filter((x) => x.hasPrev && !x.deltaCensored && x.dailyDelta != null);
  const deltaLogs = sortedCopy(prevItems.map((x) => log1p(Math.max(0, x.dailyDelta))));
  // Momentum aktual hanya dipakai bila minimal 3 produk benar-benar berubah sold-nya
  // dibanding snapshot sebelumnya. Jika hampir semuanya delta 0 (dashboard belum
  // memperbarui angka sold, atau sinkron terlalu cepat), delta tidak bermakna dan
  // seluruh pool kembali memakai momentum proxy agar peringkat tidak runtuh.
  const movedCount = prevItems.filter((x) => Math.abs(x.deltaSold) > 0).length;
  const useDelta = prevItems.length >= 3 && movedCount >= 3;

  /* ---------- score per produk ---------- */
  const scored = prepared.map((x) => {
    const soldPct = percentile(logs.sold, log1p(x.sold));
    const histPct = percentile(logs.hist, log1p(x.hist));
    const velPct = percentile(logs.vel, log1p(x.salesPerDay));
    const recPct = percentile(logs.recency, x.recencyShare);
    const likePct = percentile(logs.likes, log1p(x.likedCount));
    const viewPct = percentile(logs.views, log1p(x.viewCount));
    const reviewPct = percentile(logs.reviews, log1p(x.reviewCount));
    const ratePct = percentile(logs.rate, x.rate);
    const estPct = percentile(logs.est, log1p(x.estCommission));

    const demand01 = 0.55 * soldPct + 0.25 * histPct + 0.20 * velPct;

    let momentum01;
    let momentumSource;
    if (x.hasPrev && !x.deltaCensored && useDelta) {
      const dPct = percentile(deltaLogs, log1p(Math.max(0, x.dailyDelta)));
      momentum01 = 0.65 * dPct + 0.25 * velPct + 0.10 * recPct;
      momentumSource = 'aktual';
    } else {
      // Termasuk produk yang sold-nya mentok di batas tampilan (10RB+) saat mode aktual aktif.
      momentum01 = 0.58 * velPct + 0.42 * recPct;
      momentumSource = 'proxy';
    }

    // Kualitas rating (0..1) x kepercayaan jumlah ulasan
    let quality01;
    if (x.rating > 0) {
      const rating01 = clamp((x.rating - 3.6) / 1.4, 0, 1);
      const reviewConfidence = clamp(log1p(x.ratingCount) / log1p(1000), 0.15, 1);
      quality01 = rating01 * (0.55 + 0.45 * reviewConfidence);
    } else {
      quality01 = 0.25;
    }
    const engagement01 = 0.45 * quality01 + 0.25 * reviewPct + 0.15 * likePct + 0.15 * viewPct;
    const commission01 = 0.50 * ratePct + 0.50 * estPct;
    const freshness01 = x.freshRaw;

    const trend01 = 0.45 * momentum01 + 0.35 * demand01 + 0.20 * engagement01;
    const potentialBase01 = 0.30 * momentum01 + 0.22 * freshness01 + 0.18 * engagement01
      + 0.15 * commission01 + 0.15 * demand01;
    const seasonBonusPts = x.seasonInfo.boost > 0 ? round(0.6 * x.seasonInfo.boost, 1) : 0;

    const trendScore = clamp(Math.round(trend01 * 100), 0, 100);
    const potentialScore = clamp(Math.round(potentialBase01 * 100 + seasonBonusPts), 0, 100);
    const radarScore = clamp(Math.round(0.45 * trendScore + 0.55 * potentialScore), 0, 100);

    // Label relatif terhadap sebaran persentil pool. Ambang dikalibrasi untuk
    // pool Komisi XTRA (lihat README): gelombang sekarang vs gelombang berikutnya.
    const momentumPct = Math.round(momentum01 * 100);
    let label;
    if (trendScore >= 87 && momentumPct >= 85) label = 'Sedang Trending';
    else if (potentialScore >= 65 && momentumPct >= 60) label = 'Berpotensi Trending';
    else if (trendScore >= 76 || potentialScore >= 61) label = 'Bertumbuh';
    else label = 'Stabil';

    return {
      ...x,
      momentum01, momentumSource, quality01, engagement01, commission01, freshness01,
      components: {
        momentum: Math.round(momentum01 * 100),
        demand: Math.round(demand01 * 100),
        freshness: Math.round(freshness01 * 100),
        engagement: Math.round(engagement01 * 100),
        commission: Math.round(commission01 * 100),
        seasonBoostPts: seasonBonusPts
      },
      trendScore, potentialScore, radarScore, label
    };
  });

  // Ranking & tie-break
  const rankBy = (scoreKey) => {
    const sorted = scored.slice().sort((a, b) => b[scoreKey] - a[scoreKey] || b.radarScore - a.radarScore || num(b.estCommission) - num(a.estCommission));
    const map = new Map();
    sorted.forEach((x, i) => map.set(x.p.id, i + 1));
    return map;
  };
  const radarRank = rankBy('radarScore');
  const trendRank = rankBy('trendScore');
  const potentialRank = rankBy('potentialScore');
  const momentumRank = rankBy('momentum01');

  const sortedAll = scored.slice().sort((a, b) =>
    b.radarScore - a.radarScore ||
    b.trendScore - a.trendScore ||
    b.potentialScore - a.potentialScore ||
    num(b.estCommission) - num(a.estCommission) ||
    num(b.sold) - num(a.sold)
  );
  const top = sortedAll.slice(0, TOP_N);

  const tracked = top.map((x, index) => {
    const p = x.p;
    const rank = index + 1;
    const histPoints = x.history.map((h) => ({
      t: new Date(h.t).toISOString(),
      sold: h.sold,
      price: h.price,
      rate: h.rate,
      stock: h.stock
    }));
    // Batasi chart pada 40 titik terakhir
    const history = histPoints.slice(-40);

    const item = {
      rank,
      id: p.id,
      name: p.name,
      shopName: p.shopName || '',
      shopId: p.shopId || '',
      imageUrl: p.imageUrl || '',
      productLink: p.productLink || '',
      longLink: p.longLink || p.productLink || '',
      category: x.category,
      catid: p.catid != null ? p.catid : null,
      price: x.price,
      commissionRate: x.rate,
      rateLabel: p.rateLabel || `${fmtRate(x.rate)}%`,
      estCommission: x.estCommission,
      sold: x.sold,
      soldText: p.soldText || fmtCompact(x.sold),
      historicalSold: x.hist,
      historicalSoldText: p.historicalSoldText || fmtCompact(x.hist),
      ratingStar: x.rating,
      ratingCount: x.ratingCount,
      reviewCount: x.reviewCount,
      stock: num(p.stock),
      likedCount: x.likedCount,
      viewCount: x.viewCount,
      ctime: num(p.ctime),
      listedAt: x.ageDays != null && num(p.ctime) > 0 ? new Date(num(p.ctime) * 1000).toISOString() : null,
      ageDays: x.ageDays != null ? round(x.ageDays, 1) : null,
      isFreeSample: !!p.isFreeSample,
      officialShop: !!p.officialShop,
      shopLocation: p.shopLocation || null,
      shopRating: num(p.shopRating),
      salesPerDay: round(x.salesPerDay, 2),
      recencyShare: round(x.recencyShare, 3),
      trendScore: x.trendScore,
      potentialScore: x.potentialScore,
      radarScore: x.radarScore,
      label: x.label,
      momentumSource: x.momentumSource,
      deltaCensored: !!(useDelta && x.deltaCensored),
      trendRank: trendRank.get(p.id),
      potentialRank: potentialRank.get(p.id),
      momentumRank: momentumRank.get(p.id),
      components: x.components,
      seasonMatches: x.seasonInfo.matches,
      seasonBoost: x.seasonInfo.boost,
      momentumDetails: x.hasPrev
        ? {
            previousSold: num(x.prevPoint.sold),
            previousCapturedAt: new Date(x.prevPoint.t).toISOString(),
            deltaSold: x.deltaSold,
            deltaDays: round(x.deltaDays, 2),
            dailyDelta: round(x.dailyDelta, 2)
          }
        : null,
      history
    };

    item.reasons = buildReasons(item);
    item.risks = buildRisks(item, season);
    return item;
  });

  /* ---------- statistik ---------- */
  const stats = buildStats(tracked, scored.length);
  const distribution = { labels: {}, categories: [] };
  for (const it of tracked) {
    distribution.labels[it.label] = (distribution.labels[it.label] || 0) + 1;
  }

  const catMap = new Map();
  for (const it of tracked) {
    if (!catMap.has(it.category)) {
      catMap.set(it.category, {
        category: it.category,
        count: 0,
        trendingCount: 0,
        potentialCount: 0,
        sumRate: 0,
        sumRadar: 0,
        estCommission30d: 0,
        sumSold: 0
      });
    }
    const c = catMap.get(it.category);
    c.count += 1;
    if (it.label === 'Sedang Trending') c.trendingCount += 1;
    if (it.label === 'Berpotensi Trending') c.potentialCount += 1;
    c.sumRate += it.commissionRate;
    c.sumRadar += it.radarScore;
    c.estCommission30d += it.sold * it.estCommission;
    c.sumSold += it.sold;
  }
  distribution.categories = Array.from(catMap.values())
    .map((c) => ({
      category: c.category,
      count: c.count,
      trendingCount: c.trendingCount,
      potentialCount: c.potentialCount,
      avgRate: round(c.sumRate / c.count, 2),
      avgRadarScore: round(c.sumRadar / c.count, 1),
      estCommission30d: Math.round(c.estCommission30d),
      totalSold30d: c.sumSold
    }))
    .sort((a, b) => b.count - a.count || b.estCommission30d - a.estCommission30d);

  const historyDates = snaps.map((s) => new Date(s.capturedAt).getTime()).filter(Number.isFinite);
  const historySpanDays = historyDates.length >= 2 ? round((Math.max(...historyDates) - Math.min(...historyDates)) / DAY_MS, 2) : 0;

  const meta = {
    mode: 'live',
    scoringVersion: SCORING_VERSION,
    generatedAt: nowDate.toISOString(),
    source: latest.source || 'unknown',
    sourceLabel: sourceLabel(latest.source),
    capturedAt: latest.capturedAt,
    receivedAt: latest.receivedAt,
    poolCount: Object.keys(latest.items || {}).length,
    analyzedCount: scored.length,
    eligibleCount: scored.length,
    excludedCount: excluded,
    trackedCount: tracked.length,
    topN: TOP_N,
    snapshotCount: snaps.length,
    historySpanDays,
    season,
    seasonMatches: tracked.filter((it) => it.seasonMatches.length > 0).length,
    sourceMeta: latest.meta || {},
    officialApi: extraMeta.officialApi || { configured: false },
    actualMomentumCount: tracked.filter((it) => it.momentumSource === 'aktual').length,
    proxyMomentumCount: tracked.filter((it) => it.momentumSource === 'proxy').length,
    notes: [
      'Estimasi komisi = harga × persentase "Komisi hingga" (seller commission rate) dari dashboard Shopee Affiliate.',
      'Angka komisi, penjualan, dan rating adalah data dashboard saat snapshot; dapat berubah sewaktu-waktu.',
      'Skor tren & potensi adalah heuristik internal, bukan data resmi atau jaminan performa.',
      'Dengan 1 snapshot, momentum masih berupa proxy; sinkronkan ulang secara berkala untuk mengukur kenaikan penjualan aktual.'
    ]
  };

  return {
    meta,
    stats,
    season,
    distribution,
    items: tracked,
    allCount: scored.length
  };
}

function sourceLabel(source) {
  switch (String(source || '')) {
    case 'dashboard-komisi-xtra':
      return 'Dashboard Shopee Affiliate — tab Komisi XTRA';
    case 'openapi-product-offer':
      return 'Shopee Affiliate Open API (productOfferV2)';
    case 'import-csv':
      return 'Impor file CSV';
    case 'manual-product':
      return 'Produk manual (ditambahkan via link)';
    case 'import-file':
      return 'Impor file JSON';
    default:
      return source ? String(source) : 'Belum diketahui';
  }
}

function buildEmptyDataset({ season, nowDate, extraMeta }) {
  return {
    meta: {
      mode: 'empty',
      scoringVersion: SCORING_VERSION,
      generatedAt: nowDate.toISOString(),
      source: null,
      sourceLabel: 'Belum ada data',
      capturedAt: null,
      receivedAt: null,
      poolCount: 0,
      analyzedCount: 0,
      eligibleCount: 0,
      excludedCount: 0,
      trackedCount: 0,
      topN: TOP_N,
      snapshotCount: 0,
      historySpanDays: 0,
      season,
      seasonMatches: 0,
      sourceMeta: {},
      officialApi: extraMeta.officialApi || { configured: false },
      actualMomentumCount: 0,
      proxyMomentumCount: 0,
      notes: []
    },
    stats: {
      trackedCount: 0,
      poolCount: 0,
      trendingCount: 0,
      potentialCount: 0,
      growingCount: 0,
      stableCount: 0,
      medianCommission: 0,
      meanCommission: 0,
      minCommission: 0,
      maxCommission: 0,
      medianRate: 0,
      meanRate: 0,
      totalEstCommission30d: 0,
      medianRating: 0,
      topCategory: null
    },
    season,
    distribution: { labels: {}, categories: [] },
    items: [],
    allCount: 0
  };
}

function buildStats(tracked, eligibleCount) {
  const n = tracked.length;
  const ests = sortedCopy(tracked.map((x) => x.estCommission));
  const rates = sortedCopy(tracked.map((x) => x.commissionRate));
  const ratings = sortedCopy(tracked.filter((x) => x.ratingStar > 0).map((x) => x.ratingStar));
  const median = (arr) => (arr.length ? (arr.length % 2 ? arr[(arr.length - 1) / 2] : (arr[arr.length / 2 - 1] + arr[arr.length / 2]) / 2) : 0);
  const totalEstCommission30d = tracked.reduce((sum, x) => sum + x.sold * x.estCommission, 0);
  const catCount = new Map();
  for (const x of tracked) catCount.set(x.category, (catCount.get(x.category) || 0) + 1);
  const topCategory = Array.from(catCount.entries()).sort((a, b) => b[1] - a[1])[0] || null;

  const countLabel = (label) => tracked.filter((x) => x.label === label).length;

  return {
    trackedCount: n,
    poolCount: eligibleCount,
    trendingCount: countLabel('Sedang Trending'),
    potentialCount: countLabel('Berpotensi Trending'),
    growingCount: countLabel('Bertumbuh'),
    stableCount: countLabel('Stabil'),
    medianCommission: Math.round(median(ests)),
    meanCommission: n ? Math.round(ests.reduce((a, b) => a + b, 0) / n) : 0,
    minCommission: ests.length ? ests[0] : 0,
    maxCommission: ests.length ? ests[ests.length - 1] : 0,
    medianRate: rates.length ? round(median(rates), 2) : 0,
    meanRate: rates.length ? round(rates.reduce((a, b) => a + b, 0) / rates.length, 2) : 0,
    totalEstCommission30d: Math.round(totalEstCommission30d),
    medianRating: ratings.length ? round(median(ratings), 2) : 0,
    topCategory: topCategory ? { category: topCategory[0], count: topCategory[1] } : null
  };
}

function fmtDelta1(v) {
  return round(num(v), 1).toLocaleString('id-ID', { maximumFractionDigits: 1 });
}

function buildReasons(it) {
  const r = [];
  if (it.momentumSource === 'aktual' && it.momentumDetails) {
    const d = it.momentumDetails;
    const date = formatDateId(d.previousCapturedAt);
    const rate = `${d.dailyDelta > 0 ? '+' : ''}${fmtDelta1(d.dailyDelta)} unit/hari`;
    if (d.deltaSold > 0) {
      r.push(`Naik +${fmtCompact(d.deltaSold)} unit sejak snapshot ${date} (≈ ${rate}).`);
    } else if (d.deltaSold < 0) {
      r.push(`Turun ${fmtCompact(Math.abs(d.deltaSold))} unit sejak snapshot ${date} (≈ ${rate}).`);
    } else {
      r.push(`Belum ada kenaikan sold sejak snapshot ${date} (0 unit dalam ${fmtDelta1(d.deltaDays)} hari).`);
      if (it.sold > 0) {
        r.push(`Total terjual ${fmtCompact(it.sold)} unit pada periode terkini (field sold Shopee; proxy 30 hari).`);
      }
    }
  } else if (it.sold > 0) {
    r.push(`Terjual ${fmtCompact(it.sold)} unit pada periode terkini (field sold Shopee; proxy 30 hari).`);
  }
  if (it.ageDays != null && it.ageDays <= 120) {
    r.push(`Listing baru ≈ ${Math.round(it.ageDays)} hari — masih fase pertumbuhan awal.`);
  } else if (it.historicalSold > 0 && it.recencyShare >= 0.35) {
    r.push(`${Math.round(it.recencyShare * 100)}% penjualan total terjadi di periode terkini (sinyal akselerasi).`);
  }
  r.push(`Komisi hingga ${fmtRate(it.commissionRate)}% ≈ ${fmtRp(it.estCommission)} per penjualan.`);
  if (it.ratingStar > 0) {
    r.push(`Rating ${it.ratingStar.toFixed(2)} dari ${fmtCompact(it.ratingCount)} penilaian.`);
  }
  if (it.seasonMatches && it.seasonMatches.length) {
    r.push(`Cocok momen aktif: ${it.seasonMatches.slice(0, 3).join(', ')}${it.seasonMatches.length > 3 ? ', dll.' : ''}.`);
  }
  if (!r.length) r.push('Belum ada sinyal penjualan kuat; pantau setelah snapshot berikutnya.');
  return r.slice(0, 5);
}

function buildRisks(it, season) {
  const risks = [];
  if (it.momentumSource === 'proxy') {
    if (it.deltaCensored) {
      risks.push('Momentum dihitung proxy karena angka terjual di dashboard sudah mentok di batas tampilan (10RB+), sehingga kenaikannya tidak bisa diukur dari field sold.');
    } else {
      risks.push('Momentum masih proxy — verifikasi dengan sinkron berikutnya setelah dashboard diperbarui.');
    }
  } else if (it.momentumDetails && it.momentumDetails.deltaSold < 0) {
    risks.push('Penjualan terkini turun dibanding snapshot sebelumnya — cek penyebabnya sebelum dipromosikan.');
  } else if (it.momentumDetails && it.momentumDetails.deltaSold === 0) {
    risks.push('Belum ada kenaikan penjualan sejak snapshot sebelumnya.');
  }
  if (it.ratingStar > 0 && it.ratingStar < 4.5) {
    risks.push(`Rating ${it.ratingStar.toFixed(2)} di bawah 4,5 — cek ulasan negatif sebelum promosi.`);
  }
  if (it.ratingCount < 25) {
    risks.push(`Penilaian masih sedikit (${Math.round(it.ratingCount)}) — bukti kualitas belum kuat.`);
  }
  if (it.stock > 0 && it.stock < 60) {
    risks.push(`Stok terbatas (${it.stock} unit) — risiko kehabisan stok saat ramai.`);
  }
  if (it.commissionRate < 5) {
    risks.push(`Komisi relatif kecil (${fmtRate(it.commissionRate)}%).`);
  }
  if (it.sold === 0) {
    risks.push('Belum ada penjualan tercatat pada periode terkini.');
  }
  const nameLower = String(it.name || '').toLowerCase();
  if (/(obat|herbal|suplemen|kapsul|salep|\bhiv\b|kanker|diabetes|pemutih|pelangsing|menyembuhkan|penyakit|infeksi)/.test(nameLower)) {
    risks.push('Nama menyebut klaim kesehatan/obat — cek izin edar (mis. BPOM) dan patuhi aturan iklan afiliasi sebelum mempromosikan.');
  }
  if (/(spaylater|paylater|pinjaman|pinjol|kredit|cicilan|asuransi|investasi|reksa dana|saham|kripto|trading|forex)/.test(nameLower)) {
    risks.push('Terkait layanan keuangan/kredit — pahami skema, bunga, dan syaratnya sebelum mempromosikan.');
  }
  return risks;
}

module.exports = {
  SCORING_VERSION,
  computeDataset,
  parseRate,
  percentile,
  fmtCompact,
  fmtRp,
  fmtRate
};
