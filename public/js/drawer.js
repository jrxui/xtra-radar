/* XtraRadar — drawer analisis produk */
(() => {
  'use strict';

  const XR = window.XR;
  const {
    state, $, $$, esc, attr, fmtRp, fmtCompact, fmtRate, fmtFixed,
    fmtDateTime, fmtDateOnly, fmtDateShort, labelKey, initials, imgHtml,
    safeUrl, toast, pct, clampNum
  } = XR;

  const BREAKDOWN = [
    { key: 'momentum', label: 'Momentum', weight: '45% Tren · 30% Potensi' },
    { key: 'demand', label: 'Permintaan', weight: '35% Tren · 15% Potensi' },
    { key: 'freshness', label: 'Kesegaran', weight: '22% Potensi' },
    { key: 'engagement', label: 'Engagement', weight: '20% Tren · 18% Potensi' },
    { key: 'commission', label: 'Komisi', weight: '15% Potensi' }
  ];

  function skeletonHtml() {
    return `<div class="drawer-skeleton">
      <div style="display:flex;gap:14px"><div class="skel" style="width:92px;height:92px;flex-shrink:0"></div><div style="flex:1"><div class="skel" style="height:16px;width:90%;margin-bottom:8px"></div><div class="skel" style="height:16px;width:60%;margin-bottom:10px"></div><div class="skel" style="height:22px;width:45%"></div></div></div>
      <div class="skel" style="height:112px"></div>
      <div class="skel" style="height:150px"></div>
      <div class="skel" style="height:180px"></div>
      <div class="skel" style="height:120px"></div>
    </div>`;
  }

  async function openDrawer(id) {
    if (!id) return;
    state.lastFocus = document.activeElement;
    state.activeId = String(id);
    state.simQty = 10;
    const overlay = $('#drawerOverlay');
    const drawer = $('#drawer');
    if (!overlay || !drawer) return;
    overlay.hidden = false;
    document.body.classList.add('drawer-open');
    drawer.setAttribute('aria-hidden', 'false');
    $('#drawerEyebrow').textContent = 'DETAIL PRODUK';
    $('#drawerTitle').textContent = 'Memuat detail…';
    $('#drawerBody').innerHTML = skeletonHtml();
    requestAnimationFrame(() => {
      overlay.classList.add('open');
      drawer.classList.add('open');
    });
    const closeBtn = $('#drawerClose');
    setTimeout(() => { if (closeBtn && drawer.classList.contains('open')) closeBtn.focus({ preventScroll: true }); }, 80);

    try {
      const json = await XR.fetchJson('/api/products/' + encodeURIComponent(id));
      if (state.activeId !== String(id)) return;
      if (!json || !json.item) throw new Error('Produk tidak ditemukan di Radar 100.');
      renderDrawer(json.item);
    } catch (err) {
      if (state.activeId !== String(id)) return;
      $('#drawerTitle').textContent = 'Gagal memuat detail';
      $('#drawerBody').innerHTML = `<div class="import-result err">${esc((err && err.message) || 'Terjadi kesalahan.')}</div>`;
    }
  }

  function closeDrawer() {
    const overlay = $('#drawerOverlay');
    const drawer = $('#drawer');
    if (!drawer || !drawer.classList.contains('open')) return;
    drawer.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    state.activeId = null;
    setTimeout(() => { if (overlay && !drawer.classList.contains('open')) overlay.hidden = true; }, 320);
    const target = state.lastFocus;
    state.lastFocus = null;
    if (target && typeof target.focus === 'function' && document.contains(target)) {
      try { target.focus({ preventScroll: true }); } catch (_) { /* abaikan */ }
    }
  }

  function buildChart(it) {
    const history = (Array.isArray(it.history) ? it.history : [])
      .filter((p) => p && Number.isFinite(Number(p.sold)))
      .slice(-24);
    const actual = it.momentumSource === 'aktual';
    const md = it.momentumDetails;
    const capped = !!it.deltaCensored;
    const badgeText = actual
      ? `Aktual${md ? ` · ${md.deltaSold > 0 ? '+' : ''}${fmtCompact(md.deltaSold)} unit` : ''}`
      : (capped && history.length >= 2
        ? 'Proxy · sold mentok 10RB+ · delta tidak terukur'
        : (history.length >= 2 ? `Proxy · ${history.length} snapshot · delta belum bermakna` : 'Proxy · 1 snapshot'));
    const badge = `<span class="chart-badge"${actual ? '' : ' style="background:rgba(251,191,36,.12);color:#fcd9a8"'}>${esc(badgeText)}</span>`;

    if (history.length < 2) {
      const d = history.length ? fmtDateOnly(history[0].t) : null;
      return `<div class="d-chart">
        <div class="d-chart-empty">
          <i>∿</i>
          <div>Baru ada <strong>${history.length || 0} titik snapshot</strong>${d ? ` (${esc(d)})` : ''}. Sinkronkan ulang dashboard setelah beberapa jam untuk melihat kurva kenaikan <code>sold</code> aktual.</div>
        </div>
      </div>`;
    }

    const vals = history.map((p) => Number(p.sold) || 0);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (min === max) {
      const pad = Math.max(1, Math.round(max * 0.08));
      max = max + pad;
      min = Math.max(0, min - pad);
    }
    const W = 520, H = 150, L = 14, R = 14, T = 16, B = 18;
    const x = (i) => L + (i * (W - L - R)) / (vals.length - 1);
    const y = (v) => H - B - ((v - min) / (max - min)) * (H - T - B);
    const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    const line = 'M' + pts.join(' L');
    const area = `${line} L${x(vals.length - 1).toFixed(1)},${H - B} L${x(0).toFixed(1)},${H - B} Z`;
    const grid = [T, (T + H - B) / 2, H - B].map((gy) =>
      `<line x1="${L}" y1="${gy}" x2="${W - R}" y2="${gy}" stroke="rgba(148,163,184,.14)" stroke-width="1" stroke-dasharray="3 5"/>`).join('');
    const dots = vals.map((v, i) => {
      const last = i === vals.length - 1;
      return `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${last ? 4.5 : 3}" fill="${last ? '#c8f45a' : '#0d1729'}" stroke="#c8f45a" stroke-width="2"/>`;
    }).join('');

    const first = history[0];
    const last = history[history.length - 1];
    const deltaText = md
      ? (capped
        ? 'delta tidak terukur (sold mentok 10RB+)'
        : `${md.deltaSold > 0 ? '+' : ''}${fmtCompact(md.deltaSold)} unit dalam ${fmtFixed(md.deltaDays, 1)} hari`)
      : 'tiap titik = 1 snapshot';
    return `<div class="d-chart">
      <div style="margin-bottom:6px">${badge}</div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik sold ${history.length} snapshot, dari ${fmtCompact(first.sold)} menjadi ${fmtCompact(last.sold)} unit">
        <defs>
          <linearGradient id="xrAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#c8f45a" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#c8f45a" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${grid}
        <path d="${area}" fill="url(#xrAreaGrad)"/>
        <path d="${line}" fill="none" stroke="#c8f45a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>
      <div class="d-chart-meta">
        <span>${esc(fmtDateShort(first.t))} · ${fmtCompact(first.sold)} unit</span>
        <span>${esc(deltaText)}</span>
        <span>${esc(fmtDateShort(last.t))} · ${fmtCompact(last.sold)} unit</span>
      </div>
    </div>`;
  }

  function renderDrawer(it) {
    const meta = state.meta || {};
    const key = labelKey(it.label);
    const hasImg = !!safeUrl(it.imageUrl);
    const comps = it.components || {};
    const actual = it.momentumSource === 'aktual';
    const reasons = Array.isArray(it.reasons) ? it.reasons : [];
    const risks = Array.isArray(it.risks) ? it.risks : [];
    const seasonMatches = Array.isArray(it.seasonMatches) ? it.seasonMatches : [];
    const score = Math.round(clampNum(it.radarScore, 0, 100));
    const trend = Math.round(clampNum(it.trendScore, 0, 100));
    const potential = Math.round(clampNum(it.potentialScore, 0, 100));

    const productLink = safeUrl(it.productLink);
    const longLink = safeUrl(it.longLink) || productLink;
    const hasAffiliate = !!(longLink && productLink && longLink !== productLink);

    const breakdownRows = BREAKDOWN.map((b) => {
      const val = Math.round(clampNum(comps[b.key], 0, 100));
      return `<div class="bd-row" title="Kontribusi: ${esc(b.weight)}">
        <span>${b.label}</span>
        <div class="bd-track"><div class="bd-fill" style="width:${pct(val)}%"></div></div>
        <b>${val}</b>
      </div>`;
    }).join('');
    const bonus = Number(comps.seasonBoostPts) || 0;
    const bonusNote = `<div class="bd-note">Bonus musim: <b>+${fmtFixed(bonus, 1)} poin</b>${seasonMatches.length ? ` · kata kunci: ${esc(seasonMatches.slice(0, 4).join(', '))}` : ' · tidak ada kata kunci momen aktif yang cocok'}</div>`;

    const metrics = [
      { label: 'Harga', value: fmtRp(it.price), sub: 'harga di dashboard' },
      { label: 'Estimasi komisi/sale', value: fmtRp(it.estCommission), sub: `Komisi hingga ${fmtRate(it.commissionRate)}%`, lime: true },
      { label: 'Terjual terkini', value: fmtCompact(it.sold), sub: 'field sold (proxy 30 hari)' },
      { label: 'Total terjual', value: esc(it.historicalSoldText || fmtCompact(it.historicalSold)), sub: 'sejak listing' },
      { label: 'Rating', value: it.ratingStar > 0 ? `★ ${fmtFixed(it.ratingStar, 2)}` : '—', sub: `${fmtCompact(it.ratingCount)} penilaian` },
      { label: 'Ulasan', value: fmtCompact(it.reviewCount), sub: 'jumlah ulasan' },
      { label: 'Stok', value: fmtCompact(it.stock), sub: 'unit tersedia' },
      { label: 'Umur listing', value: it.ageDays != null ? `≈ ${Math.round(it.ageDays)} hari` : '—', sub: it.listedAt ? fmtDateOnly(it.listedAt) : 'tanggal tidak tersedia' }
    ].map((m) => `<div class="d-metric"><span>${esc(m.label)}</span><b${m.lime ? ' class="lime"' : ''}>${m.value}</b><small>${esc(m.sub)}</small></div>`).join('');

    const reasonsHtml = reasons.length
      ? `<ul class="d-reasons">${reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`
      : '<p class="d-ok-note">Belum ada sinyal kuat yang bisa dijelaskan; pantau setelah snapshot berikutnya.</p>';
    const risksHtml = risks.length
      ? `<ul class="d-risks">${risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`
      : '<p class="d-ok-note">Tidak ada risiko utama yang terdeteksi dari data yang tersedia. Tetap cek ulasan, stok, dan syarat kampanye di dashboard sebelum promosi.</p>';

    const linkHtml = (longLink || productLink)
      ? `<div class="d-links">
          ${longLink ? `<button type="button" class="btn btn-primary" id="drawerCopyLink" data-link="${attr(longLink)}">${hasAffiliate ? 'Salin link afiliasi' : 'Salin link produk'}</button>` : ''}
          ${productLink ? `<a class="btn btn-ghost" href="${attr(productLink)}" target="_blank" rel="noopener noreferrer">Buka produk ↗</a>` : ''}
          ${hasAffiliate ? `<a class="btn btn-ghost" href="${attr(longLink)}" target="_blank" rel="noopener noreferrer">Buka link afiliasi ↗</a>` : ''}
        </div>
        ${hasAffiliate ? '' : '<p class="small-note" style="margin:8px 0 0">Link afiliasi khusus belum tersedia di snapshot ini; tombol menyalin link produk.</p>'}`
      : '<p class="d-ok-note">Link produk tidak tersedia pada snapshot ini.</p>';

    const officialSuffix = (it.officialShop && !/official\s*shop/i.test(it.shopName || '')) ? ' · Official Shop' : '';
    const tagHtml = [
      `<span class="d-label ${key}">${esc(it.label)}</span>`,
      `<span class="d-source-tag${actual ? ' aktual' : ''}">${actual ? 'Momentum aktual' : 'Momentum proxy'}</span>`,
      `<span class="d-source-tag">${esc(it.category || 'Lainnya')}</span>`,
      seasonMatches.length ? `<span class="d-source-tag">Cocok momen: ${esc(seasonMatches.slice(0, 3).join(', '))}</span>` : ''
    ].filter(Boolean).join('');

    $('#drawerEyebrow').textContent = `PERINGKAT #${it.rank} · RADAR 100`;
    $('#drawerTitle').textContent = it.name;
    $('#drawerBody').innerHTML = `
      <div class="d-hero">
        <div class="d-img${hasImg ? '' : ' noimg'}" data-initial="${attr(initials(it.name))}">${imgHtml(it.imageUrl, it.name)}</div>
        <div class="d-hero-info">
          <div class="d-shop">${esc(it.shopName || 'Toko tidak diketahui')}${it.shopLocation ? ' · ' + esc(it.shopLocation) : ''}${officialSuffix}${it.isFreeSample ? ' · Sampel gratis' : ''}</div>
          <div class="d-tags">${tagHtml}</div>
          <div class="d-id">ID Produk ${esc(it.id)}</div>
        </div>
      </div>

      <div class="d-scores">
        <div class="d-score-main">
          <div class="d-ring" style="--v:${score};--ring:var(--lime)"><b>${score}</b></div>
          <div><span>Skor Radar</span><div class="small-note" style="margin-top:2px">45% Tren + 55% Potensi</div></div>
        </div>
        <div class="d-score-mini">
          <div class="d-ring sm" style="--v:${trend}"><b>${trend}</b></div>
          <span>Skor Tren</span>
        </div>
        <div class="d-score-mini potential">
          <div class="d-ring sm" style="--v:${potential}"><b>${potential}</b></div>
          <span>Skor Potensi</span>
        </div>
      </div>

      <div class="d-metrics">${metrics}</div>

      <div class="d-section">
        <h3 class="d-section-title">Kenapa masuk radar <small>alasan dari data snapshot</small></h3>
        ${reasonsHtml}
      </div>

      <div class="d-section">
        <h3 class="d-section-title">Risiko &amp; yang perlu dicek</h3>
        ${risksHtml}
      </div>

      <div class="d-section">
        <h3 class="d-section-title">Rincian skor <small>persentil 0–100 di antara kandidat</small></h3>
        <div class="d-breakdown">${breakdownRows}${bonusNote}</div>
      </div>

      <div class="d-section">
        <h3 class="d-section-title">Riwayat penjualan terkini <small>field sold Shopee per snapshot</small></h3>
        ${buildChart(it)}
      </div>

      <div class="d-section">
        <h3 class="d-section-title">Simulasi komisi <small>angka kotor, bukan jaminan</small></h3>
        <div class="d-sim" data-est="${Number(it.estCommission) || 0}">
          <div class="d-sim-top">
            <label for="simQty">Jika terjual</label>
            <div class="d-sim-controls">
              <input id="simQty" class="d-sim-input" type="number" inputmode="numeric" min="1" max="100000" step="1" value="${Number(state.simQty) || 10}" aria-label="Jumlah unit terjual per bulan">
              <span class="small-note">unit / bulan</span>
            </div>
          </div>
          <div class="d-sim-presets">
            ${[10, 50, 100, 500].map((q) => `<button type="button" class="preset-btn" data-qty="${q}">${q} unit</button>`).join('')}
          </div>
          <div class="d-sim-result"><span>Estimasi komisi kotor</span><strong id="simResult">${fmtRp((Number(state.simQty) || 10) * (Number(it.estCommission) || 0))}</strong></div>
          <p class="d-sim-note">Hitungan: jumlah unit × estimasi komisi per penjualan (${fmtRp(it.estCommission)}). Estimasi memakai “Komisi hingga ${fmtRate(it.commissionRate)}%” dari dashboard; komisi aktual bisa lebih rendah karena pajak, biaya layanan, retur, atau perubahan kampanye.</p>
        </div>
      </div>

      <div class="d-section">
        <h3 class="d-section-title">Link produk &amp; afiliasi</h3>
        ${linkHtml}
      </div>

      <div class="d-official">
        Listing dibuat ${it.listedAt ? esc(fmtDateTime(it.listedAt)) : '—'}${it.ageDays != null ? ` (≈ ${Math.round(it.ageDays)} hari)` : ''}.<br>
        Sumber: ${esc(meta.sourceLabel || '—')} · snapshot ${esc(fmtDateTime(meta.capturedAt))}.<br>
        Semua angka komisi, penjualan, dan skor adalah estimasi/indikator riset — bukan data resmi performa atau jaminan pendapatan.
      </div>`;

    bindSimulator(Number(it.estCommission) || 0);
    bindCopyLink(hasAffiliate);
  }

  function bindSimulator(estCommission) {
    const input = $('#simQty');
    const result = $('#simResult');
    if (!input || !result) return;
    const presets = $$('.preset-btn', $('#drawerBody'));
    const setActive = (q) => presets.forEach((b) => b.classList.toggle('active', Number(b.dataset.qty) === q));
    const update = (q) => {
      const n = Math.min(100000, Math.max(0, Math.floor(Number(q) || 0)));
      result.textContent = fmtRp(n * estCommission);
      setActive(n);
    };
    input.addEventListener('input', () => {
      const raw = input.value.trim();
      const n = Number(raw);
      if (!raw || !Number.isFinite(n) || n < 0) {
        result.textContent = fmtRp(0);
        setActive(-1);
        return;
      }
      update(n);
    });
    input.addEventListener('blur', () => {
      const n = Math.floor(Number(input.value));
      const q = Math.min(100000, Math.max(1, Number.isFinite(n) ? n : 10));
      state.simQty = q;
      input.value = String(q);
      update(q);
    });
    presets.forEach((b) => b.addEventListener('click', () => {
      const q = Number(b.dataset.qty) || 10;
      state.simQty = q;
      input.value = String(q);
      update(q);
    }));
    update(input.value);
  }

  function bindCopyLink(hasAffiliate) {
    const btn = $('#drawerCopyLink');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const ok = await XR.copyText(btn.dataset.link || '');
      if (!ok) {
        toast('Gagal menyalin link. Buka produk lalu salin URL dari browser.', { error: true });
        return;
      }
      toast(hasAffiliate ? 'Link afiliasi disalin.' : 'Link produk disalin (link afiliasi belum tersedia).');
      const orig = btn.textContent;
      btn.textContent = 'Tersalin ✓';
      setTimeout(() => { if (btn.isConnected) btn.textContent = orig; }, 1600);
    });
  }

  XR.openDrawer = openDrawer;
  XR.closeDrawer = closeDrawer;

  XR.bindDrawer = function bindDrawer() {
    const overlay = $('#drawerOverlay');
    const closeBtn = $('#drawerClose');
    if (overlay) overlay.addEventListener('click', closeDrawer);
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);

    document.addEventListener('keydown', (e) => {
      const drawer = $('#drawer');
      if (!drawer || !drawer.classList.contains('open')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', drawer)
          .filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  };
})();
