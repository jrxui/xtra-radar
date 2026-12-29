/* XtraRadar — core: state, formatting, data loading, tab & empty-state */
(() => {
  'use strict';

  const TABS = ['radar', 'peluang', 'wawasan', 'konten', 'sinkron'];
  const LABEL_KEYS = {
    'Sedang Trending': 'trending',
    'Berpotensi Trending': 'potential',
    'Bertumbuh': 'growing',
    'Stabil': 'stable'
  };
  const SORT_LABELS = {
    radar: 'Urut: Skor Radar ↓',
    trend: 'Urut: Skor Tren ↓',
    potential: 'Urut: Skor Potensi ↓',
    commission: 'Urut: Estimasi komisi/sale ↓',
    rate: 'Urut: Persentase komisi ↓',
    sold: 'Urut: Terjual terkini ↓',
    'price-asc': 'Urut: Harga terendah',
    'price-desc': 'Urut: Harga tertinggi',
    rating: 'Urut: Rating tertinggi',
    newest: 'Urut: Listing terbaru'
  };

  const state = {
    items: [],
    meta: null,
    stats: null,
    season: null,
    overview: null,
    officialApi: null,
    snapshots: [],
    distribution: null,
    filtered: [],
    sort: 'radar',
    query: '',
    category: 'all',
    label: 'all',
    page: 1,
    pageSize: 20,
    activeTab: 'radar',
    snippet: '',
    snippetState: 'idle',
    activeId: null,
    lastFocus: null,
    simQty: 10,
    toastTimer: null,
    loading: true,
    loadError: null
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ----------------------------- escape ----------------------------- */
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  const attr = esc;

  function clampNum(v, lo, hi) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }
  function pct(v) {
    return Math.round(clampNum(v, 0, 100) * 10) / 10;
  }
  function safeUrl(u) {
    const s = String(u || '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  /* ----------------------------- format ----------------------------- */
  function fmtRp(n) {
    const v = Number(n);
    return 'Rp' + Math.round(Number.isFinite(v) ? v : 0).toLocaleString('id-ID');
  }
  function fmtCompact(n) {
    const v = Number(n) || 0;
    const a = Math.abs(v);
    if (a >= 1e9) return String(Math.round((v / 1e9) * 10) / 10).replace('.', ',') + ' M';
    if (a >= 1e6) return String(Math.round((v / 1e6) * 10) / 10).replace('.', ',') + ' jt';
    if (a >= 1e3) return String(Math.round((v / 1e3) * 10) / 10).replace('.', ',') + ' rb';
    return String(Math.round(v));
  }
  function fmtCompactRp(n) {
    const v = Number(n) || 0;
    const a = Math.abs(v);
    if (a >= 1e9) return 'Rp' + String(Math.round((v / 1e9) * 10) / 10).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp' + String(Math.round((v / 1e6) * 10) / 10).replace('.', ',') + ' jt';
    if (a >= 1e3) return 'Rp' + String(Math.round((v / 1e3) * 10) / 10).replace('.', ',') + ' rb';
    return fmtRp(v);
  }
  function fmtRate(v) {
    const n = Number(v);
    return (Number.isFinite(n) ? n : 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
  }
  function fmtInt(v) {
    const n = Number(v);
    return Math.round(Number.isFinite(n) ? n : 0).toLocaleString('id-ID');
  }
  function fmtFixed(v, digits = 2) {
    const n = Number(v);
    return (Number.isFinite(n) ? n : 0).toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  const DT_FMT = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta'
  });
  function dateParts(iso) {
    const d = new Date(iso);
    if (!iso || Number.isNaN(d.getTime())) return null;
    const out = {};
    for (const p of DT_FMT.formatToParts(d)) out[p.type] = p.value;
    out.month = String(out.month || '').replace(/\./g, '');
    if (out.hour === '24') out.hour = '00';
    return out;
  }
  function fmtDateTime(iso) {
    const p = dateParts(iso);
    if (!p) return '—';
    return `${p.day} ${p.month} ${p.year} · ${p.hour}.${p.minute} WIB`;
  }
  function fmtDateShort(iso) {
    const p = dateParts(iso);
    if (!p) return '—';
    return `${p.day} ${p.month}`;
  }
  function fmtDateOnly(iso) {
    const p = dateParts(iso);
    if (!p) return '—';
    return `${p.day} ${p.month} ${p.year}`;
  }
  function labelKey(label) {
    return LABEL_KEYS[label] || 'stable';
  }
  function initials(name) {
    const words = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words[0][0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }
  function imgHtml(url, alt) {
    const safe = safeUrl(url);
    if (!safe) return '';
    return `<img src="${attr(safe)}" alt="${attr(alt || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.parentElement.classList.add('noimg')">`;
  }

  /* ----------------------------- toast & clipboard ----------------------------- */
  function toast(message, { error = false, duration = 2600 } = {}) {
    const el = $('#toast');
    if (!el) return;
    clearTimeout(state.toastTimer);
    el.textContent = message;
    el.classList.toggle('err', !!error);
    el.classList.add('show');
    state.toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  async function copyText(text) {
    const value = String(text == null ? '' : text);
    if (!value) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) { /* coba fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  /* ----------------------------- data ----------------------------- */
  async function fetchJson(url, opts) {
    let res;
    try {
      res = await fetch(url, { cache: 'no-store', ...(opts || {}) });
    } catch (err) {
      throw new Error('Tidak bisa menghubungi server lokal XtraRadar. Pastikan jendela server masih berjalan.');
    }
    let json = null;
    const text = await res.text();
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
    if (!res.ok) {
      const err = new Error((json && (json.message || json.error)) || `Server membalas HTTP ${res.status}.`);
      err.payload = json;
      err.status = res.status;
      throw err;
    }
    if (!json) throw new Error('Respons server bukan JSON yang valid.');
    return json;
  }

  function hasData() {
    return !!(state.meta && state.meta.mode === 'live' && Array.isArray(state.items) && state.items.length);
  }

  async function loadData() {
    const [overview, products] = await Promise.all([
      fetchJson('/api/overview'),
      fetchJson('/api/products')
    ]);
    state.overview = overview;
    state.meta = products.meta || overview.meta || null;
    state.stats = products.stats || overview.stats || null;
    state.season = products.season || overview.season || null;
    state.officialApi = overview.officialApi || (state.meta && state.meta.officialApi) || { configured: false };
    state.snapshots = Array.isArray(overview.snapshots) ? overview.snapshots : [];
    state.distribution = overview.distribution || { labels: {}, categories: [] };
    state.items = Array.isArray(products.items) ? products.items : [];
    state.loadError = null;
    state.loading = false;

    if (hasData()) {
      const cats = new Set(state.items.map((it) => it.category));
      if (state.category !== 'all' && !cats.has(state.category)) state.category = 'all';
      const validLabels = new Set(['all', 'trending', 'potential', 'growing', 'stable', 'season']);
      if (!validLabels.has(state.label)) state.label = 'all';
      if (!SORT_LABELS[state.sort]) state.sort = 'radar';
      if (![20, 50, 100, 250, 500, 1000].includes(state.pageSize)) state.pageSize = 20;
    }
    renderAll();
  }

  async function reloadData({ quiet = false } = {}) {
    try {
      await loadData();
      if (!quiet) toast('Tampilan diperbarui.');
      return true;
    } catch (err) {
      state.loadError = err;
      if (!quiet) toast(err.message || 'Gagal memuat data.', { error: true });
      throw err;
    }
  }

  /* ----------------------------- header status ----------------------------- */
  function renderTopStatus() {
    const pill = $('#topStatus');
    if (!pill) return;
    const labelEl = pill.querySelector('span');
    pill.classList.remove('is-live', 'is-warn');
    if (hasData()) {
      const n = Number(state.meta.snapshotCount) || 1;
      const actual = Number(state.meta.actualMomentumCount) || 0;
      if (n >= 2 && actual > 0) {
        pill.classList.add('is-live');
        labelEl.textContent = `Aktif · ${n} snapshot`;
        pill.title = `Data aktif dari ${n} snapshot; ${actual} produk punya momentum aktual.`;
      } else {
        pill.classList.add('is-warn');
        labelEl.textContent = 'Aktif · momentum proxy';
        pill.title = 'Baru ada 1 snapshot (atau belum ada pembanding); momentum masih proxy.';
      }
    } else if (state.loading) {
      labelEl.textContent = 'Memuat…';
    } else if (state.loadError) {
      pill.classList.add('is-warn');
      labelEl.textContent = 'Gagal memuat';
    } else {
      labelEl.textContent = 'Belum ada data';
    }
  }

  /* ----------------------------- tabs ----------------------------- */
  function setTab(tab) {
    const dataReady = hasData();
    let target = TABS.includes(tab) ? tab : 'radar';
    if (!dataReady && target !== 'sinkron') target = 'radar';
    state.activeTab = target;

    $$('.navbtn').forEach((btn) => {
      const on = btn.dataset.tab === target;
      btn.classList.toggle('active', on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    const main = $('#mainApp');
    const empty = $('#emptyState');
    const onboarding = !dataReady && (target === 'sinkron' || target === 'konten');
    if (main) main.classList.toggle('hidden', !(dataReady || onboarding));
    if (empty) empty.classList.toggle('hidden', !(!dataReady && !onboarding));

    if (main) {
      const hero = main.querySelector('.hero');
      if (hero) hero.classList.toggle('hidden', !dataReady);
      const kpi = $('#kpiGrid');
      if (kpi) kpi.classList.toggle('hidden', !dataReady);
      if (!dataReady) {
        const banner = $('#confidenceBanner');
        if (banner) banner.classList.add('hidden');
      }
      $$('.tab-view', main).forEach((view) => {
        view.classList.toggle('hidden', view.id !== 'view-' + target);
      });
    }

    if (target === 'sinkron') {
      if (typeof XR.loadSnippet === 'function') XR.loadSnippet();
      if (typeof XR.renderSyncStatus === 'function') XR.renderSyncStatus();
      if (typeof XR.renderOpenApiStatus === 'function') XR.renderOpenApiStatus();
    }

    if (location.hash !== '#' + target) {
      try { history.replaceState(null, '', '#' + target); } catch (_) { /* abaikan */ }
    }
  }

  function initialTab() {
    const h = String(location.hash || '').replace(/^#/, '').toLowerCase();
    return TABS.includes(h) ? h : 'radar';
  }

  /* ----------------------------- loading & empty states ----------------------------- */
  function radarOrb() {
    return '<div class="empty-radar" aria-hidden="true"></div>';
  }

  function showLoading() {
    state.loading = true;
    const empty = $('#emptyState');
    const main = $('#mainApp');
    if (main) main.classList.add('hidden');
    if (empty) {
      empty.classList.remove('hidden');
      empty.innerHTML = `${radarOrb()}
        <div class="eyebrow" style="justify-content:center"><span class="pulse-dot"></span>MENYIAPKAN RADAR</div>
        <h1>Memuat <span>data lokal…</span></h1>
        <p class="lead">Membaca katalog dan snapshot yang tersimpan di komputer ini.</p>`;
    }
    renderTopStatus();
  }

  function renderEmptyState() {
    const empty = $('#emptyState');
    if (!empty) return;
    empty.innerHTML = `${radarOrb()}
      <div class="eyebrow" style="justify-content:center"><span class="pulse-dot"></span>RADAR KOMISI XTRA · MULAI DARI NOL BIAYA</div>
      <h1>Temukan <span>1000 produk Komisi XTRA</span> yang siap naik lebih dulu.</h1>
      <p class="lead">XtraRadar belum punya data. Tarik kandidat langsung dari tab <strong>Komisi XTRA</strong> di dashboard Shopee Affiliate-mu (tetap memakai sesi login sendiri), lalu biarkan radar memilih 1000 produk dengan skor tren &amp; potensi terbaik.</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary btn-lg" data-goto="sinkron">Mulai Sinkron Data →</button>
        <button type="button" class="btn btn-ghost btn-lg" data-goto="sinkron" data-scroll="methodPanel">Lihat metode skor</button>
      </div>
      <div class="empty-steps">
        <div class="empty-step"><i>1</i><b>Buka dashboard Shopee Affiliate</b><span>Login seperti biasa, buka menu Penawaran Produk lalu tab Komisi XTRA. Tidak perlu langganan atau alat berbayar.</span></div>
        <div class="empty-step"><i>2</i><b>Jalankan skrip sinkron</b><span>Salin satu skrip dari tab “Sinkron &amp; Metode” ke Console browser. Skrip menarik hingga 10.000 kandidat dengan jeda aman ±3 detik (berhenti lebih awal bila lebih sedikit).</span></div>
        <div class="empty-step"><i>3</i><b>Lihat Radar 1000</b><span>Skor Radar, label tren, alasan, risiko, simulasi komisi, dan link afiliasi langsung tersusun di halaman ini.</span></div>
      </div>
      <p class="empty-foot">Semua data tersimpan lokal di komputer ini. Angka komisi selalu berupa estimasi, bukan jaminan pendapatan.</p>`;
  }

  function showLoadError(err) {
    state.loading = false;
    state.loadError = err;
    const empty = $('#emptyState');
    const main = $('#mainApp');
    if (main) main.classList.add('hidden');
    if (empty) {
      empty.classList.remove('hidden');
      empty.innerHTML = `${radarOrb()}
        <div class="eyebrow" style="justify-content:center"><span class="pulse-dot"></span>KONEKSI TERPUTUS</div>
        <h1>Gagal memuat <span>data radar.</span></h1>
        <p class="lead">${esc((err && err.message) || 'Terjadi kesalahan saat memuat data.')}</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary btn-lg" data-action="retry">Coba muat ulang</button>
          <button type="button" class="btn btn-ghost btn-lg" data-goto="sinkron">Buka Sinkron &amp; Metode</button>
        </div>
        <p class="empty-foot">Jika server lokal belum berjalan, jalankan <code>start.bat</code> atau <code>node server.js</code> di folder <code>xtra-radar</code>.</p>`;
    }
    renderTopStatus();
  }

  /* ----------------------------- hero & KPIs & banner ----------------------------- */
  function renderHero() {
    const meta = state.meta || {};
    const season = state.season || { label: 'Momen umum', focus: '' };
    const eb = $('#heroEyebrow');
    if (eb) eb.textContent = `RADAR KOMISI XTRA · ${String(season.label || 'Momen umum').toUpperCase()}`;
    const sub = $('#heroSub');
    if (sub) {
      sub.innerHTML = `Menganalisis <strong>${fmtInt(meta.analyzedCount)} kandidat eligible</strong> Komisi XTRA dari dashboard Shopee Affiliate-mu. Fokus saat ini: ${esc(season.focus || 'momen umum')}`;
    }
    const cap = $('#metaCaptured');
    if (cap) { cap.textContent = fmtDateTime(meta.capturedAt); cap.title = meta.capturedAt || ''; }
    const src = $('#metaSource');
    if (src) { src.textContent = meta.sourceLabel || '—'; src.title = meta.sourceLabel || ''; }
    const fv = $('#footerVersion');
    if (fv) fv.textContent = `skor v${meta.scoringVersion || '1.1'}`;
  }

  function renderKpis() {
    const el = $('#kpiGrid');
    if (!el) return;
    const st = state.stats || {};
    const meta = state.meta || {};
    el.innerHTML = `
      <div class="kpi">
        <div class="kpi-label"><span class="kpi-icon">◎</span>Produk di Radar</div>
        <div class="kpi-value">${fmtInt(st.trackedCount)}<small>/${fmtInt(meta.topN || 1000)}</small></div>
        <div class="kpi-sub">${fmtInt(meta.analyzedCount)} kandidat eligible dari ${fmtInt(meta.poolCount)} ditarik</div>
      </div>
      <div class="kpi accent-orange">
        <div class="kpi-label"><span class="kpi-icon">↗</span>Sedang Trending</div>
        <div class="kpi-value">${fmtInt(st.trendingCount)}</div>
        <div class="kpi-sub">${fmtInt(meta.actualMomentumCount)} pakai momentum aktual · ${fmtInt(meta.proxyMomentumCount)} proxy</div>
      </div>
      <div class="kpi accent-lime">
        <div class="kpi-label"><span class="kpi-icon">✦</span>Berpotensi Trending</div>
        <div class="kpi-value">${fmtInt(st.potentialCount)}</div>
        <div class="kpi-sub">Kandidat gelombang berikutnya · ${fmtInt(st.growingCount)} bertumbuh</div>
      </div>
      <div class="kpi">
        <div class="kpi-label"><span class="kpi-icon">Rp</span>Median Komisi/sale</div>
        <div class="kpi-value">${fmtRp(st.medianCommission)}</div>
        <div class="kpi-sub">Rentang ${fmtRp(st.minCommission)} – ${fmtRp(st.maxCommission)} · median ${fmtRate(st.medianRate)}%</div>
      </div>
      <div class="kpi accent-cyan">
        <div class="kpi-label"><span class="kpi-icon">Σ</span>Estimasi Komisi 30 Hari</div>
        <div class="kpi-value">${fmtCompactRp(st.totalEstCommission30d)}</div>
        <div class="kpi-sub">Σ potensi kotor Top 100 (terjual × estimasi) · bukan pendapatanmu</div>
      </div>`;
  }

  function renderBanner() {
    const el = $('#confidenceBanner');
    if (!el) return;
    const meta = state.meta || {};
    const n = Number(meta.snapshotCount) || 0;
    const actual = Number(meta.actualMomentumCount) || 0;
    const partial = !!(meta.sourceMeta && meta.sourceMeta.partial);
    el.classList.remove('hidden', 'ok');
    if (partial) {
      const sm = meta.sourceMeta || {};
      const fetched = Number.isFinite(Number(sm.pagesFetched)) ? sm.pagesFetched : '?';
      const expected = Number.isFinite(Number(sm.pagesExpected)) ? sm.pagesExpected : '?';
      el.innerHTML = `<span class="b-icon">!</span><div><b>Snapshot terakhir belum lengkap.</b> Baru ${esc(fetched)} dari ${esc(expected)} halaman yang berhasil ditarik, jadi sebagian kandidat Komisi XTRA mungkin belum masuk penilaian. Sinkronkan ulang saat koneksi stabil untuk menutup celahnya.</div><button type="button" class="b-action" data-goto="sinkron">Sinkron lagi</button>`;
      return;
    }
    if (n < 2) {
      el.innerHTML = `<span class="b-icon">≈</span><div><b>Mode proxy — baru ${n || 1} snapshot.</b> Skor momentum sementara memakai kecepatan jual dan porsi penjualan terkini. Sinkronkan ulang dashboard beberapa jam lagi agar XtraRadar bisa mengukur kenaikan <code>sold</code> aktual antar-snapshot.</div><button type="button" class="b-action" data-goto="sinkron">Cara sinkron ulang</button>`;
      return;
    }
    el.classList.add('ok');
    if (actual > 0) {
      el.innerHTML = `<span class="b-icon">✓</span><div><b>Momentum aktual aktif.</b> ${fmtInt(actual)} dari ${fmtInt(meta.trackedCount)} produk di radar punya minimal dua titik snapshot yang bisa dibandingkan; sisanya masih memakai proxy kecepatan jual.</div><button type="button" class="b-action" data-goto="sinkron">Kelola data</button>`;
    } else {
      el.innerHTML = `<span class="b-icon">✓</span><div><b>${fmtInt(n)} snapshot tersimpan.</b> Belum ada perubahan <code>sold</code> yang cukup untuk dibandingkan antar-snapshot, jadi momentum masih dihitung sebagai proxy. Beri jeda beberapa jam agar dashboard Shopee memperbarui angka penjualan, lalu sinkronkan lagi.</div><button type="button" class="b-action" data-goto="sinkron">Kelola data</button>`;
    }
  }

  /* ----------------------------- orchestrator ----------------------------- */
  function renderAll() {
    renderTopStatus();
    if (!hasData()) {
      renderEmptyState();
      setTab(state.activeTab === 'sinkron' || state.activeTab === 'konten' ? state.activeTab : 'radar');
      if (typeof XR.renderSyncStatus === 'function') XR.renderSyncStatus();
      if (typeof XR.renderOpenApiStatus === 'function') XR.renderOpenApiStatus();
      if (typeof XR.renderKonten === 'function') XR.renderKonten();
      return;
    }
    renderHero();
    renderKpis();
    renderBanner();
    if (typeof XR.populateCategoryFilter === 'function') XR.populateCategoryFilter();
    if (typeof XR.renderChips === 'function') XR.renderChips();
    if (typeof XR.applyFilters === 'function') XR.applyFilters();
    if (typeof XR.renderPeluang === 'function') XR.renderPeluang();
    if (typeof XR.renderWawasan === 'function') XR.renderWawasan();
    if (typeof XR.renderSyncStatus === 'function') XR.renderSyncStatus();
    if (typeof XR.renderOpenApiStatus === 'function') XR.renderOpenApiStatus();
    if (typeof XR.renderKonten === 'function') XR.renderKonten();
    setTab(state.activeTab);
  }

  window.XR = {
    TABS, LABEL_KEYS, SORT_LABELS, state,
    $, $$, esc, attr, clampNum, pct, safeUrl,
    fmtRp, fmtCompact, fmtCompactRp, fmtRate, fmtInt, fmtFixed,
    fmtDateTime, fmtDateShort, fmtDateOnly, labelKey, initials, imgHtml,
    toast, copyText, fetchJson, hasData, loadData, reloadData,
    renderTopStatus, setTab, initialTab, showLoading, showLoadError,
    renderAll, renderBanner
  };
})();
