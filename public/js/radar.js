/* XtraRadar — Radar 1000: filter, sort, tabel, pagination, ekspor CSV */
(() => {
  'use strict';

  const XR = window.XR;
  const {
    state, $, $$, esc, attr, fmtRp, fmtCompact, fmtRate, fmtInt, fmtFixed,
    fmtCompactRp, labelKey, initials, imgHtml, safeUrl, toast, SORT_LABELS
  } = XR;

  const LABEL_CHIPS = [
    { key: 'all', label: 'Semua' },
    { key: 'trending', label: 'Sedang Trending' },
    { key: 'potential', label: 'Berpotensi Trending' },
    { key: 'growing', label: 'Bertumbuh' },
    { key: 'stable', label: 'Stabil' },
    { key: 'season', label: 'Cocok Momen' }
  ];

  function labelMatches(item, key) {
    switch (key) {
      case 'trending': return item.label === 'Sedang Trending';
      case 'potential': return item.label === 'Berpotensi Trending';
      case 'growing': return item.label === 'Bertumbuh';
      case 'stable': return item.label === 'Stabil';
      case 'season': return Array.isArray(item.seasonMatches) && item.seasonMatches.length > 0;
      default: return true;
    }
  }

  function populateCategoryFilter() {
    const sel = $('#filterCategory');
    if (!sel) return;
    const counts = new Map();
    for (const it of state.items) counts.set(it.category, (counts.get(it.category) || 0) + 1);
    const cats = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id'));
    sel.innerHTML = `<option value="all">Semua kategori (${fmtInt(state.items.length)})</option>` +
      cats.map(([name, n]) => `<option value="${attr(name)}">${esc(name)} (${n})</option>`).join('');
    if (state.category !== 'all' && !counts.has(state.category)) state.category = 'all';
    sel.value = state.category;
  }

  function renderChips() {
    const el = $('#quickChips');
    if (!el) return;
    const seasonLabel = (state.season && state.season.label) || 'momen aktif';
    const html = LABEL_CHIPS.map((c) => {
      const count = c.key === 'all' ? state.items.length : state.items.filter((it) => labelMatches(it, c.key)).length;
      if (c.key === 'season' && count === 0) return '';
      const active = state.label === c.key;
      const title = c.key === 'season' ? `Produk yang namanya cocok dengan kata kunci ${seasonLabel}` : c.label;
      return `<button type="button" class="chip${active ? ' active' : ''}" data-label="${c.key}" aria-pressed="${active}" title="${attr(title)}">${esc(c.label)} <b>${fmtInt(count)}</b></button>`;
    }).join('');
    el.innerHTML = html;
  }

  function syncChipState() {
    $$('#quickChips .chip').forEach((chip) => {
      const active = chip.dataset.label === state.label;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function sortComparator() {
    switch (state.sort) {
      case 'trend': return (a, b) => b.trendScore - a.trendScore || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'potential': return (a, b) => b.potentialScore - a.potentialScore || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'commission': return (a, b) => b.estCommission - a.estCommission || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'rate': return (a, b) => b.commissionRate - a.commissionRate || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'sold': return (a, b) => b.sold - a.sold || b.historicalSold - a.historicalSold || b.radarScore - a.radarScore;
      case 'price-asc': return (a, b) => a.price - b.price || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'price-desc': return (a, b) => b.price - a.price || b.radarScore - a.radarScore || a.rank - b.rank;
      case 'rating': return (a, b) => b.ratingStar - a.ratingStar || b.ratingCount - a.ratingCount || b.radarScore - a.radarScore;
      case 'newest': return (a, b) => (b.ctime || 0) - (a.ctime || 0) || b.radarScore - a.radarScore || a.rank - b.rank;
      default: return (a, b) => b.radarScore - a.radarScore || b.trendScore - a.trendScore || b.potentialScore - a.potentialScore || a.rank - b.rank;
    }
  }

  function applyFilters() {
    const q = String(state.query || '').trim().toLowerCase();
    const list = state.items.filter((it) => {
      if (!labelMatches(it, state.label)) return false;
      if (state.category !== 'all' && it.category !== state.category) return false;
      if (q) {
        const hay = `${it.name} ${it.shopName} ${it.category} ${it.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    list.sort(sortComparator());
    state.filtered = list;
    const totalPages = Math.max(1, Math.ceil(list.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;
    renderTable(list, totalPages);
    syncChipState();
    const note = $('#radarSortNote');
    if (note) note.textContent = SORT_LABELS[state.sort] || SORT_LABELS.radar;
  }

  function ringColor(label) {
    const k = labelKey(label);
    if (k === 'trending') return '#ff7a3d';
    if (k === 'potential') return '#c8f45a';
    if (k === 'growing') return '#43d9f2';
    return '#94a3b8';
  }

  function rowHtml(it) {
    const key = labelKey(it.label);
    const score = Math.round(XR.clampNum(it.radarScore, 0, 100));
    const hasImg = !!safeUrl(it.imageUrl);
    const badges = [];
    if (it.officialShop) badges.push('<span class="mini-badge mall" title="Toko resmi / official shop">Resmi</span>');
    if (it.isFreeSample) badges.push('<span class="mini-badge sample" title="Produk sampel gratis">Sampel</span>');
    const ratingHtml = it.ratingStar > 0
      ? `<span class="num-main"><span class="star">★</span>${fmtFixed(it.ratingStar, 2)}</span><span class="num-sub">${fmtCompact(it.ratingCount)} penilaian</span>`
      : '<span class="num-main" style="color:var(--faint)">—</span><span class="num-sub">Belum ada rating</span>';
    const rankClass = it.rank <= 3 ? ` r${it.rank}` : '';
    return `<tr tabindex="0" data-id="${attr(it.id)}" aria-label="Peringkat ${it.rank}: ${attr(it.name)}. Buka detail.">
      <td><span class="rank-badge${rankClass}">${it.rank}</span></td>
      <td>
        <div class="prod-cell">
          <div class="thumb${hasImg ? '' : ' noimg'}" data-initial="${attr(initials(it.name))}">${imgHtml(it.imageUrl, it.name)}</div>
          <div class="prod-info">
            <span class="prod-name">${esc(it.name)}</span>
            <span class="prod-shop">${badges.join('')}<span class="shop-text">${esc(it.shopName || 'Toko tidak diketahui')}</span></span>
          </div>
        </div>
      </td>
      <td><span class="cat-pill">${esc(it.category || 'Lainnya')}</span></td>
      <td><span class="num-main">${fmtRp(it.price)}</span><span class="num-sub">Stok ${fmtCompact(it.stock)}</span></td>
      <td><span class="num-main comm-main">${fmtRp(it.estCommission)}</span><span class="num-sub">${fmtRate(it.commissionRate)}% · estimasi</span></td>
      <td><span class="num-main">${fmtCompact(it.sold)}</span><span class="num-sub">Total ${esc(it.historicalSoldText || fmtCompact(it.historicalSold))}</span></td>
      <td class="rating-cell">${ratingHtml}</td>
      <td>
        <div class="score-cell">
          <div class="score-ring" style="--v:${score};--ring-color:${ringColor(it.label)}"><b>${score}</b></div>
          <div class="score-meta">
            <span class="label-tag ${key}">${esc(it.label)}</span>
            <span class="score-sub">Tren ${Math.round(it.trendScore)} · Potensi ${Math.round(it.potentialScore)}</span>
          </div>
        </div>
      </td>
    </tr>`;
  }

  function renderTable(list, totalPages) {
    const tbody = $('#radarBody');
    const wrap = $('.table-wrap');
    const empty = $('#tableEmpty');
    const footCount = $('#tableCount');
    const pageInfo = $('#pageInfo');
    const prev = $('#prevPage');
    const next = $('#nextPage');
    const sub = $('#tableSub');
    if (!tbody) return;

    if (!list.length) {
      tbody.innerHTML = '';
      if (wrap) wrap.classList.add('hidden');
      if (empty) empty.classList.remove('hidden');
      if (sub) sub.textContent = `0 dari ${fmtInt(state.items.length)} produk cocok dengan filter.`;
      if (footCount) footCount.textContent = 'Tidak ada produk yang ditampilkan';
      if (pageInfo) pageInfo.textContent = '0 / 0';
      if (prev) prev.disabled = true;
      if (next) next.disabled = true;
      return;
    }

    if (wrap) wrap.classList.remove('hidden');
    if (empty) empty.classList.add('hidden');
    const total = list.length;
    const start = (state.page - 1) * state.pageSize;
    const end = Math.min(start + state.pageSize, total);
    tbody.innerHTML = list.slice(start, end).map(rowHtml).join('');
    if (footCount) {
      footCount.textContent = `Menampilkan ${start + 1}–${end} dari ${fmtInt(total)} produk` +
        (total !== state.items.length ? ` (difilter dari ${fmtInt(state.items.length)})` : '');
    }
    if (sub) {
      sub.textContent = total === state.items.length
        ? `${fmtInt(state.items.length)} produk teratas berdasarkan Skor Radar.`
        : `${fmtInt(total)} dari ${fmtInt(state.items.length)} produk sesuai filter aktif.`;
    }
    if (pageInfo) pageInfo.textContent = `${state.page} / ${totalPages}`;
    if (prev) prev.disabled = state.page <= 1;
    if (next) next.disabled = state.page >= totalPages;
    const sizeSel = $('#pageSize');
    if (sizeSel && Number(sizeSel.value) !== state.pageSize) sizeSel.value = String(state.pageSize);
  }

  function resetFilters() {
    state.query = '';
    state.category = 'all';
    state.label = 'all';
    state.sort = 'radar';
    state.page = 1;
    const search = $('#searchInput');
    if (search) search.value = '';
    const cat = $('#filterCategory');
    if (cat) cat.value = 'all';
    const sort = $('#sortSelect');
    if (sort) sort.value = 'radar';
    renderChips();
    applyFilters();
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportCsv() {
    const list = state.filtered.length ? state.filtered : [];
    if (!list.length) {
      toast('Tidak ada produk untuk diekspor pada filter ini.', { error: true });
      return;
    }
    // Nilai persentase ditulis dengan koma desimal agar rapi dibuka di Excel locale Indonesia.
    const header = [
      'Peringkat Radar', 'ID Produk', 'Nama Produk', 'Toko', 'Kategori',
      'Harga (Rp)', 'Komisi hingga (%)', 'Estimasi Komisi per Penjualan (Rp)',
      'Terjual Periode Terkini', 'Total Terjual', 'Rating', 'Jumlah Penilaian',
      'Stok', 'Skor Radar', 'Skor Tren', 'Skor Potensi', 'Label', 'Sumber Momentum',
      'Alasan Utama', 'Link Produk', 'Link Afiliasi'
    ];
    const lines = [header.map(csvCell).join(';')];
    for (const it of list) {
      lines.push([
        it.rank, it.id, it.name, it.shopName, it.category,
        Math.round(it.price), String(it.commissionRate).replace('.', ','), Math.round(it.estCommission),
        Math.round(it.sold), Math.round(it.historicalSold), it.ratingStar ? (Math.round(it.ratingStar * 100) / 100).toFixed(2).replace('.', ',') : '', Math.round(it.ratingCount),
        Math.round(it.stock), it.radarScore, it.trendScore, it.potentialScore, it.label,
        it.momentumSource === 'aktual' ? 'Aktual (>=2 snapshot)' : 'Proxy (1 snapshot)',
        (it.reasons || []).join(' '), it.productLink || '', it.longLink || ''
      ].map(csvCell).join(';'));
    }
    const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const filename = `xtra-radar-${list.length}produk-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`CSV diekspor: ${fmtInt(list.length)} produk.`);
  }

  function scrollToTable() {
    const panel = document.querySelector('#view-radar .panel');
    if (!panel) return;
    const y = panel.getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  }

  XR.populateCategoryFilter = populateCategoryFilter;
  XR.renderChips = renderChips;
  XR.applyFilters = applyFilters;
  XR.exportCsv = exportCsv;

  XR.bindRadar = function bindRadar() {
    const search = $('#searchInput');
    if (search) search.addEventListener('input', () => {
      state.query = search.value;
      state.page = 1;
      applyFilters();
    });
    const cat = $('#filterCategory');
    if (cat) cat.addEventListener('change', () => {
      state.category = cat.value;
      state.page = 1;
      applyFilters();
    });
    const sort = $('#sortSelect');
    if (sort) {
      sort.value = SORT_LABELS[state.sort] ? state.sort : 'radar';
      sort.addEventListener('change', () => {
        state.sort = SORT_LABELS[sort.value] ? sort.value : 'radar';
        state.page = 1;
        applyFilters();
      });
    }
    const reset = $('#btnResetFilter');
    if (reset) reset.addEventListener('click', resetFilters);

    const chips = $('#quickChips');
    if (chips) chips.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.label = chip.dataset.label || 'all';
      state.page = 1;
      applyFilters();
    });

    const size = $('#pageSize');
    if (size) size.addEventListener('change', () => {
      const n = parseInt(size.value, 10);
      state.pageSize = [20, 50, 100, 250, 500, 1000].includes(n) ? n : 20;
      state.page = 1;
      applyFilters();
    });
    const prev = $('#prevPage');
    if (prev) prev.addEventListener('click', () => {
      if (state.page > 1) { state.page -= 1; applyFilters(); scrollToTable(); }
    });
    const next = $('#nextPage');
    if (next) next.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
      if (state.page < totalPages) { state.page += 1; applyFilters(); scrollToTable(); }
    });

    const body = $('#radarBody');
    if (body) {
      body.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-id]');
        if (tr) XR.openDrawer(tr.dataset.id);
      });
      body.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const tr = e.target.closest('tr[data-id]');
        if (!tr) return;
        e.preventDefault();
        XR.openDrawer(tr.dataset.id);
      });
    }
    const exportBtn = $('#btnExportTop');
    if (exportBtn) exportBtn.addEventListener('click', exportCsv);
  };
})();
