/* XtraRadar — tab Peluang Trending & Wawasan */
(() => {
  'use strict';

  const XR = window.XR;
  const {
    state, $, esc, attr, fmtRp, fmtCompactRp, fmtRate, fmtInt, fmtFixed,
    labelKey, initials, imgHtml, safeUrl, pct
  } = XR;

  /* ================================================================== */
  /* PELUANG TRENDING                                                    */
  /* ================================================================== */

  function oppCard(it, mode) {
    const key = labelKey(it.label);
    const hasImg = !!safeUrl(it.imageUrl);
    const score = mode === 'trend' ? it.trendScore : mode === 'potential' ? it.potentialScore : it.radarScore;
    const scoreLabel = mode === 'trend' ? 'Skor Tren' : mode === 'potential' ? 'Skor Potensi' : 'Skor Radar';
    const reason = (Array.isArray(it.reasons) && it.reasons[0]) || 'Buka analisis lengkap untuk melihat alasan skor.';
    return `<button type="button" class="opp-card" data-open-id="${attr(it.id)}" aria-label="Lihat analisis ${attr(it.name)}">
      <span class="opp-rank">#${it.rank}</span>
      <span class="opp-card-top">
        <span class="opp-thumb${hasImg ? '' : ' noimg'}" data-initial="${attr(initials(it.name))}">${imgHtml(it.imageUrl, it.name)}</span>
        <span class="opp-title-wrap">
          <span class="opp-title">${esc(it.name)}</span>
          <span class="opp-shop">${esc(it.shopName || 'Toko tidak diketahui')} · ${esc(it.category)}</span>
        </span>
      </span>
      <span class="opp-metrics">
        <span class="opp-metric"><span>Harga</span><b>${fmtRp(it.price)}</b></span>
        <span class="opp-metric"><span>Komisi/sale</span><b class="lime">${fmtRp(it.estCommission)}</b></span>
        <span class="opp-metric"><span>${scoreLabel}</span><b>${Math.round(XR.clampNum(score, 0, 100))}</b></span>
      </span>
      <span class="opp-reason">${esc(reason)}</span>
      <span class="opp-card-foot">
        <span class="opp-score-group">
          <span class="label-tag ${key}">${esc(it.label)}</span>
          <span class="score-sub">${fmtRate(it.commissionRate)}% · Radar ${Math.round(it.radarScore)}</span>
        </span>
        <span class="opp-cta">Analisis →</span>
      </span>
    </button>`;
  }

  function oppSection({ title, badgeClass, badgeText, desc, items, mode, emptyMsg }) {
    return `<section class="opp-section">
      <div class="opp-section-head">
        <div>
          <h3>${title} <span class="badge ${badgeClass}">${badgeText}</span></h3>
          <p>${desc}</p>
        </div>
      </div>
      <div class="opp-grid">
        ${items.length ? items.map((it) => oppCard(it, mode)).join('') : `<div class="opp-empty">${emptyMsg}</div>`}
      </div>
    </section>`;
  }

  function renderPeluang() {
    const root = $('#peluangContent');
    if (!root) return;
    const items = state.items || [];
    const meta = state.meta || {};
    const season = state.season || { label: 'Momen umum', themes: [], themeLabels: [] };
    const byRadar = (a, b) => b.radarScore - a.radarScore || a.rank - b.rank;

    const trendingAll = items.filter((it) => it.label === 'Sedang Trending')
      .sort((a, b) => b.trendScore - a.trendScore || byRadar(a, b));
    const potentialAll = items.filter((it) => it.label === 'Berpotensi Trending')
      .sort((a, b) => b.potentialScore - a.potentialScore || byRadar(a, b));
    const seasonAll = items.filter((it) => Array.isArray(it.seasonMatches) && it.seasonMatches.length > 0)
      .sort((a, b) => b.seasonMatches.length - a.seasonMatches.length || byRadar(a, b));

    const snapCount = Number(meta.snapshotCount) || 1;
    const actual = Number(meta.actualMomentumCount) || 0;
    const momentumNote = snapCount >= 2 && actual > 0
      ? `Momentum ${fmtInt(actual)} produk sudah terukur aktual dari ≥2 snapshot.`
      : 'Baru 1 snapshot — momentum masih proxy dari kecepatan jual dan porsi penjualan terkini.';
    const seasonLabel = esc(season.label || 'Momen umum');
    const themes = (season.themeLabels || []).map((t) => esc(t)).join(' + ') || seasonLabel;

    root.innerHTML = `
      <div class="opportunity-hero">
        <div class="eyebrow"><span class="pulse-dot"></span>PELUANG DUA GELOMBANG</div>
        <h2>Yang sedang naik sekarang, dan yang siap naik berikutnya.</h2>
        <p>Radar ini memisahkan produk yang <strong>sedang trending</strong> (momentum + permintaan kuat) dari produk yang <strong>berpotensi trending</strong> (listing segar, engagement sehat, komisi menarik, atau cocok momen musiman). Klik kartu untuk melihat alasan, risiko, riwayat, dan simulasi komisi.</p>
        <div class="opp-stats">
          <span class="opp-stat"><b>${fmtInt(trendingAll.length)}</b> sedang trending</span>
          <span class="opp-stat"><b>${fmtInt(potentialAll.length)}</b> berpotensi trending</span>
          <span class="opp-stat"><b>${fmtInt(seasonAll.length)}</b> cocok momen ${seasonLabel}</span>
          <span class="opp-stat"><b>${snapCount >= 2 && actual > 0 ? 'Aktual' : 'Proxy'}</b> · ${snapCount} snapshot</span>
        </div>
      </div>

      ${oppSection({
        title: 'Sedang Trending',
        badgeClass: 'badge-orange',
        badgeText: 'Gelombang sekarang',
        desc: `Momentum terkuat saat ini, diurutkan dari Skor Tren. ${esc(momentumNote)}`,
        items: trendingAll.slice(0, 6),
        mode: 'trend',
        emptyMsg: 'Belum ada produk yang masuk kriteria “Sedang Trending” pada snapshot ini. Lihat daftar “Berpotensi Trending” dan “Cocok Momen” di bawah, atau sinkronkan ulang setelah beberapa jam.'
      })}

      ${oppSection({
        title: 'Berpotensi Trending',
        badgeClass: 'badge-lime',
        badgeText: 'Gelombang berikutnya',
        desc: 'Listing segar, komisi menarik, dan engagement sehat yang belum tentu sudah ramai — diurutkan dari Skor Potensi.',
        items: potentialAll.slice(0, 6),
        mode: 'potential',
        emptyMsg: 'Belum ada produk berlabel “Berpotensi Trending” pada snapshot ini. Label ini butuh momentum dan Skor Potensi yang sama-sama kuat; cek “Cocok Momen” untuk kandidat musiman.'
      })}

      ${oppSection({
        title: `Cocok Momen ${seasonLabel}`,
        badgeClass: 'badge-orange',
        badgeText: 'Musiman',
        desc: `Nama produk cocok dengan kata kunci momen aktif (${themes}). Bonus musim sudah diperhitungkan ke Skor Potensi.`,
        items: seasonAll.slice(0, 6),
        mode: 'radar',
        emptyMsg: 'Belum ada produk yang namanya cocok dengan kata kunci momen aktif saat ini. Ini wajar di luar musim — tetap pantau produk dengan momentum jual terkuat.'
      })}

      <p class="table-disclaimer">Label dan skor adalah heuristik internal XtraRadar, bukan rekomendasi resmi Shopee. Estimasi komisi dihitung dari harga × “Komisi hingga” dan dapat berbeda dari komisi aktual.</p>`;
  }

  /* ================================================================== */
  /* WAWASAN                                                             */
  /* ================================================================== */

  function categoryStats(items) {
    const map = new Map();
    for (const it of items) {
      const name = it.category || 'Lainnya';
      if (!map.has(name)) {
        map.set(name, { category: name, count: 0, sumRate: 0, sumRadar: 0, est30: 0, sumSold: 0 });
      }
      const c = map.get(name);
      c.count += 1;
      c.sumRate += Number(it.commissionRate) || 0;
      c.sumRadar += Number(it.radarScore) || 0;
      c.est30 += (Number(it.sold) || 0) * (Number(it.estCommission) || 0);
      c.sumSold += Number(it.sold) || 0;
    }
    return Array.from(map.values()).map((c) => ({
      category: c.category,
      count: c.count,
      avgRate: c.sumRate / c.count,
      avgRadar: c.sumRadar / c.count,
      est30: c.est30,
      sumSold: c.sumSold
    })).sort((a, b) => b.count - a.count || b.est30 - a.est30);
  }

  function renderWawasan() {
    const root = $('#wawasanContent');
    if (!root) return;
    const items = state.items || [];
    const meta = state.meta || {};
    const stats = state.stats || {};
    const season = state.season || { label: 'Momen umum', focus: '', themes: [], themeLabels: [] };

    const cats = categoryStats(items);
    const maxCount = cats.length ? cats[0].count : 1;
    const bgClass = ['', 'o', 'c'];
    const catBars = cats.map((c, i) => `
      <div class="cat-bar-row">
        <div class="cat-bar-top">
          <strong>${esc(c.category)}</strong>
          <span>${c.count} produk · rata-rata komisi ${fmtRate(c.avgRate)}% · radar ${fmtFixed(c.avgRadar, 1)}</span>
        </div>
        <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${pct((c.count / maxCount) * 100)}%"></div></div>
      </div>`).join('');

    const counts = { trending: 0, potential: 0, growing: 0, stable: 0 };
    for (const it of items) counts[labelKey(it.label)] += 1;
    const total = items.length || 1;
    const pO = pct((counts.trending / total) * 100);
    const pL = pct((counts.potential / total) * 100);
    const pC = pct((counts.growing / total) * 100);

    const labels = [
      { key: 'trending', name: 'Sedang Trending', color: '#ff7a3d', n: counts.trending },
      { key: 'potential', name: 'Berpotensi Trending', color: '#c8f45a', n: counts.potential },
      { key: 'growing', name: 'Bertumbuh', color: '#43d9f2', n: counts.growing },
      { key: 'stable', name: 'Stabil', color: 'rgba(148,163,184,.38)', n: counts.stable }
    ];
    const legend = labels.map((l) => `<div class="legend-item"><i style="background:${l.color}"></i>${l.name}<b>${l.n} · ${Math.round((l.n / total) * 100)}%</b></div>`).join('');

    const leaders = items.slice().sort((a, b) => b.estCommission - a.estCommission || b.radarScore - a.radarScore).slice(0, 8);
    const leaderRows = leaders.map((it, i) => `
      <button type="button" class="rank-row" data-open-id="${attr(it.id)}" aria-label="Lihat detail ${attr(it.name)}">
        <span class="rank-badge${i < 3 ? ' r' + (i + 1) : ''}">${i + 1}</span>
        <span class="rank-row-name">${esc(it.name)}</span>
        <span class="rank-row-val">${fmtRp(it.estCommission)}<small>${fmtRate(it.commissionRate)}%</small></span>
      </button>`).join('');

    const sr = season.ramadan;
    const eid = season.eid;
    const themePills = (season.themeLabels || []).map((t) => `<span class="season-pill">${esc(t)}</span>`).join('');
    const eventLines = [];
    if (sr && sr.status) eventLines.push(`<p><strong>Ramadan:</strong> ${esc(sr.status)}.</p>`);
    if (eid && eid.status) eventLines.push(`<p><strong>Idul Fitri:</strong> ${esc(eid.status)}.</p>`);
    const eventsHtml = eventLines.length
      ? `<div class="season-events">${eventLines.join('')}<small>Perkiraan tanggal (bukan pengumuman resmi pemerintah/Hisab).</small></div>`
      : '<p style="margin-top:10px">Tidak ada hitung mundur Ramadan/Idul Fitri dalam rentang basis data saat ini.</p>';

    root.innerHTML = `
      <div class="insight-grid">
        <section class="panel span-7">
          <div class="panel-head">
            <div>
              <h2>Kategori paling ramai di Radar 100</h2>
              <p class="panel-sub">Jumlah produk per kategori hasil klasifikasi otomatis, dengan rata-rata komisi dan Skor Radar.</p>
            </div>
          </div>
          <div class="cat-bars">${catBars || '<p class="panel-sub">Belum ada data kategori.</p>'}</div>
        </section>

        <section class="panel span-5">
          <div class="panel-head">
            <div>
              <h2>Komposisi label radar</h2>
              <p class="panel-sub">Seberapa banyak produk di tiap fase momentum.</p>
            </div>
          </div>
          <div class="donut-wrap">
            <div class="donut" style="--p-orange:${pO};--p-lime:${pL};--p-cyan:${pC}" role="img" aria-label="Komposisi label radar">
              <b>${fmtInt(items.length)}<small>produk</small></b>
            </div>
            <div class="legend">${legend}</div>
          </div>
          <p class="small-note" style="margin:16px 0 0">Rata-rata Skor Radar: <strong>${fmtFixed(stats.trackedCount ? items.reduce((s, it) => s + it.radarScore, 0) / items.length : 0, 1)}</strong> · Rating median <strong>${fmtFixed(stats.medianRating, 2)}</strong> dari ${fmtInt(stats.trackedCount)} produk.</p>
        </section>

        <section class="panel span-5">
          <div class="panel-head">
            <div>
              <h2>Momen &amp; musim yang sedang dipantau</h2>
              <p class="panel-sub">Bonus musim dihitung dari kecocokan nama produk dengan kata kunci momen aktif.</p>
            </div>
          </div>
          <div class="season-card" style="margin-top:0">
            <strong><span class="pulse-dot"></span>${esc(season.label || 'Momen umum')}</strong>
            <p>${esc(season.focus || 'Tidak ada momen musiman besar yang aktif saat ini.')}</p>
            ${themePills ? `<div class="season-pills">${themePills}</div>` : ''}
            ${eventsHtml}
          </div>
          <p class="small-note" style="margin:12px 0 0">${fmtInt(meta.seasonMatches)} dari ${fmtInt(items.length)} produk di Radar 100 cocok dengan sedikitnya satu kata kunci momen aktif.</p>
        </section>

        <section class="panel span-7">
          <div class="panel-head">
            <div>
              <h2>Komisi per penjualan tertinggi</h2>
              <p class="panel-sub">Harga × “Komisi hingga” — estimasi kotor per unit sebelum pajak, retur, dan biaya lain. Klik untuk detail.</p>
            </div>
          </div>
          <div class="rank-list">${leaderRows || '<p class="panel-sub">Belum ada data.</p>'}</div>
        </section>

        <section class="panel span-12">
          <div class="panel-head">
            <div>
              <h2>Cara membaca &amp; batasan data</h2>
              <p class="panel-sub">Transparan soal apa yang diukur dan apa yang tidak.</p>
            </div>
          </div>
          <div class="note-grid">
            <div class="note-card">
              <b>Angka penjualan</b>
              <span>Field <code>sold</code> dari dashboard dipakai sebagai proxy penjualan periode terkini (umumnya 30 hari). <code>historical_sold</code> adalah total yang ditampilkan Shopee dan bisa dibulatkan, misalnya “10RB+”.</span>
            </div>
            <div class="note-card warn">
              <b>Momentum &amp; snapshot</b>
              <span>Dengan 1 snapshot, momentum adalah proxy dari kecepatan jual dan porsi penjualan terkini. Setelah ada ≥2 snapshot, kenaikan <code>sold</code> aktual antar-waktu dipakai. Snapshot parsial dapat membuat sebagian produk memakai proxy.</span>
            </div>
            <div class="note-card">
              <b>Klasifikasi &amp; musim</b>
              <span>Kategori dan kata kunci musim dilabeli otomatis dari nama produk + <code>catid</code>, bukan taksonomi resmi Shopee. Tanggal Ramadan/Idul Fitri adalah perkiraan dan dapat bergeser sesuai keputusan resmi.</span>
            </div>
          </div>
          <p class="table-disclaimer">Skor Radar = 45% Skor Tren + 55% Skor Potensi. Semua skor, label, dan estimasi komisi adalah alat bantu riset — bukan jaminan penjualan atau pendapatan.</p>
        </section>
      </div>`;
  }

  XR.renderPeluang = renderPeluang;
  XR.renderWawasan = renderWawasan;
})();
