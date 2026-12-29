/* XtraRadar — Sinkron & Metode: snippet, status, impor JSON, Open API */
(() => {
  'use strict';

  const XR = window.XR;
  const {
    state, $, esc, attr, fmtInt, fmtFixed, fmtDateTime, toast, copyText, safeUrl
  } = XR;

  /* ----------------------------- snippet ----------------------------- */
  async function loadSnippet(force = false) {
    const code = $('#snippetCode');
    if (state.snippetState === 'loading') return;
    if (state.snippetState === 'ready' && state.snippet && !force) {
      if (code && code.textContent !== state.snippet) code.textContent = state.snippet;
      return;
    }
    state.snippetState = 'loading';
    if (code && !state.snippet) code.textContent = 'Memuat skrip…';
    try {
      const res = await fetch('/api/sync/snippet', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text || !text.trim()) throw new Error('Skrip kosong.');
      state.snippet = text;
      state.snippetState = 'ready';
      if (code) code.textContent = text;
    } catch (err) {
      state.snippetState = 'error';
      if (code) code.textContent = `Gagal memuat skrip collector: ${err.message || err}`;
    }
  }

  /* ----------------------------- status data ----------------------------- */
  function statusRow(label, value, cls = '') {
    return `<div class="status-row"><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b></div>`;
  }

  function renderSyncStatus() {
    const root = $('#syncStatusBody');
    if (!root) return;
    const meta = state.meta;
    const live = XR.hasData();

    if (!live) {
      root.innerHTML = [
        statusRow('Status', 'Belum ada snapshot', 'status-empty'),
        statusRow('Sumber data', '—'),
        statusRow('Produk di Radar', '0 / 1000'),
        statusRow('Snapshot tersimpan', '0')
      ].join('') + `<div class="hint-box" style="margin-top:12px">Belum ada data untuk ditampilkan. Jalankan <strong>Cara 1</strong> di samping, atau impor file JSON hasil ekspor. Data akan tersimpan di <code>data/store.json</code> di komputer ini.</div>`;
      return;
    }

    const sm = meta.sourceMeta || {};
    const rows = [
      statusRow('Status', 'Aktif — data langsung', 'status-ok'),
      statusRow('Sumber', meta.sourceLabel || '—'),
      statusRow('Snapshot terakhir', fmtDateTime(meta.capturedAt)),
      statusRow('Kandidat ditarik', `${fmtInt(meta.poolCount)} produk`),
      statusRow('Dianalisis', `${fmtInt(meta.analyzedCount)} eligible · ${fmtInt(meta.excludedCount)} dikecualikan`),
      statusRow('Ditampilkan di Radar', `${fmtInt(meta.trackedCount)} / ${fmtInt(meta.topN || 1000)} produk`),
      statusRow('Momentum aktual', `${fmtInt(meta.actualMomentumCount)} produk`, meta.actualMomentumCount > 0 ? 'status-ok' : 'status-warn'),
      statusRow('Momentum proxy', `${fmtInt(meta.proxyMomentumCount)} produk`),
      statusRow('Snapshot tersimpan', `${fmtInt(meta.snapshotCount)}${meta.historySpanDays > 0 ? ` · rentang ${fmtFixed(meta.historySpanDays, 1)} hari` : ''}`),
      statusRow('Cocok momen aktif', `${fmtInt(meta.seasonMatches)} produk${meta.season ? ' · ' + meta.season.label : ''}`)
    ];
    if (sm.partial) {
      rows.push(statusRow('Catatan snapshot', `Parsial: ${sm.pagesFetched ?? '?'} / ${sm.pagesExpected ?? '?'} halaman`, 'status-warn'));
    }

    const total = Number(meta.snapshotCount) || state.snapshots.length;
    const snaps = state.snapshots.slice(0, 6);
    let snapListHtml = '';
    if (snaps.length) {
      snapListHtml = `<div class="snap-list">${snaps.map((s, i) => {
        const num = Math.max(1, total - i);
        const partial = !!(s.meta && s.meta.partial);
        const link = safeUrl(s.source === 'dashboard-komisi-xtra' ? 'https://affiliate.shopee.co.id/offer/product_offer' : '');
        return `<div class="snap-item">
          <span class="snap-n">${num}</span>
          <span class="snap-main">
            <b>${esc(s.sourceLabel || s.source || 'Snapshot')} · ${fmtInt(s.productCount)} produk</b>
            <small>${esc(fmtDateTime(s.capturedAt))}${partial ? ' · snapshot parsial' : ''}</small>
          </span>
          ${partial ? '<span class="snap-warn">PARSIAL</span>' : ''}
          ${link ? `<a class="small-note" href="${attr(link)}" target="_blank" rel="noopener noreferrer" title="Buka dashboard Shopee Affiliate">Buka ↗</a>` : ''}
        </div>`;
      }).join('')}</div>`;
    }

    let guidance;
    if ((Number(meta.snapshotCount) || 0) < 2) {
      guidance = `<div class="hint-box" style="margin-top:12px"><strong>Langkah berikutnya:</strong> biarkan dashboard diperbarui beberapa jam (idealnya 4–24 jam), lalu jalankan lagi skrip collector yang sama. Setelah snapshot ke-2 masuk, produk yang bisa dibandingkan otomatis memakai momentum aktual.</div>`;
    } else if ((Number(meta.actualMomentumCount) || 0) === 0) {
      guidance = `<div class="hint-box" style="margin-top:12px"><strong>Sudah ${fmtInt(meta.snapshotCount)} snapshot</strong>, tetapi belum ada perubahan <code>sold</code> yang cukup untuk dihitung sebagai momentum aktual (butuh jeda minimal ±50 menit dan sedikitnya 3 produk yang angka terjualnya berubah). Biarkan dashboard Shopee diperbarui beberapa jam, lalu jalankan lagi skrip collector.</div>`;
    } else {
      guidance = `<div class="hint-box" style="margin-top:12px"><strong>Momentum aktual aktif</strong> untuk ${fmtInt(meta.actualMomentumCount)} produk. Sinkronkan secara berkala (mis. 1–2 kali sehari) agar tren penjualan makin representatif — jangan buru-buru agar tidak terkena batas trafik dashboard.</div>`;
    }

    root.innerHTML = rows.join('') + snapListHtml + guidance;
  }

  /* ----------------------------- Open API status ----------------------------- */
  function renderOpenApiStatus() {
    const root = $('#openApiStatus');
    const btn = $('#btnOpenApiSync');
    const testBtn = $('#btnOpenApiTest');
    if (!root) return;
    const api = state.officialApi || { configured: false };
    if (api.configured) {
      root.innerHTML = [
        statusRow('Kredensial', 'Terkonfigurasi', 'status-ok'),
        statusRow('App ID', api.appIdHint || 'tersembunyi'),
        statusRow('Endpoint', 'open-api.affiliate.shopee.co.id/graphql'),
        statusRow('Kuota', '2.000 request/jam (dokumentasi resmi)')
      ].join('') + `<div class="hint-box subtle" style="margin-top:10px">Alur yang disarankan: klik <strong>Tes Koneksi</strong> (1 produk, probing skema otomatis, tanpa perlu screenshot/manual), lalu <strong>Sinkron via Open API</strong>. Hasil sinkron disimpan sebagai snapshot terpisah. Ingat: <code>productOfferV2</code> tidak memberi label Komisi XTRA maupun angka penjualan 30 hari yang presisi.</div>`;
      if (btn) btn.disabled = false;
      if (testBtn) testBtn.disabled = false;
    } else {
      root.innerHTML = [
        statusRow('Kredensial', 'Belum diatur (opsional)', 'status-warn'),
        statusRow('Endpoint', 'open-api.affiliate.shopee.co.id/graphql'),
        statusRow('Status', 'Belum diverifikasi — tanpa kredensial', 'status-empty')
      ].join('') + `<div class="hint-box subtle" style="margin-top:10px"><strong>Cara mengaktifkan:</strong> salin App ID &amp; Secret dari menu <strong>Open API</strong> di dashboard Shopee Affiliate (cukup copy-paste, tanpa screenshot), buat file <code>.env</code> di folder <code>xtra-radar</code> berisi:<br><code>SHOPEE_APP_ID=...</code><br><code>SHOPEE_APP_SECRET=...</code><br>lalu jalankan ulang server. Tanpa kredensial, tombol sinkron dan tes dinonaktifkan.</div>`;
      if (btn) btn.disabled = true;
      if (testBtn) testBtn.disabled = true;
    }
  }

  /* ----------------------------- import file (JSON / CSV) ----------------------------- */
  async function handleImport(file) {
    const box = $('#importResult');
    const input = $('#importFileInput');
    if (!box) return;
    box.classList.remove('hidden', 'ok', 'err');
    const fail = (msg) => {
      box.classList.remove('ok');
      box.classList.add('err');
      box.textContent = msg;
    };
    if (file.size > 15 * 1024 * 1024) {
      fail('File terlalu besar (maks 15 MB).');
      if (input) input.value = '';
      return;
    }
    const isCsv = /\.csv$/i.test(file.name || '');
    try {
      box.textContent = `Membaca ${file.name}…`;
      const text = await file.text();
      let json;
      if (isCsv) {
        box.textContent = 'Mengurai CSV & mengirim ke server lokal…';
        json = await XR.fetchJson('/api/ingest/csv', {
          method: 'POST',
          headers: { 'Content-Type': 'text/csv; charset=utf-8' },
          body: text
        });
        const s = json.summary || {};
        const c = json.csv || {};
        await XR.loadData();
        const rowErr = Array.isArray(c.rowErrors) && c.rowErrors.length
          ? ` ${fmtInt(c.rowErrors.length)} baris dilewati (contoh: ${esc(c.rowErrors[0])})`
          : '';
        box.classList.remove('err');
        box.classList.add('ok');
        box.innerHTML = `<strong>Impor CSV berhasil:</strong> ${fmtInt(json.ingested)} produk dari ${fmtInt(c.totalRows)} baris data (delimiter "${esc(String(c.delimiter || '?'))}"). Radar menampilkan ${fmtInt(s.trackedCount)} produk · snapshot ke-${fmtInt(s.snapshotCount)}.${rowErr}`;
        toast('Impor CSV berhasil. Radar 1000 diperbarui.');
      } else {
        let payload;
        try {
          payload = JSON.parse(text);
        } catch (_) {
          throw new Error('File bukan JSON yang valid. Untuk data riset berkolom, gunakan ekstensi .csv — header dideteksi otomatis.');
        }
        const validShape = Array.isArray(payload) || (payload && typeof payload === 'object' && Array.isArray(payload.products));
        if (!validShape) {
          throw new Error('Format tidak dikenali. Butuh array produk atau objek { "products": [ ... ] } — sama seperti payload hasil collector.');
        }
        box.textContent = 'Mengirim data ke server lokal…';
        json = await XR.fetchJson('/api/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const s = json.summary || {};
        await XR.loadData();
        box.classList.remove('err');
        box.classList.add('ok');
        box.innerHTML = `<strong>Berhasil diimpor:</strong> ${fmtInt(json.ingested)} produk${json.alreadyExists ? ' (snapshot sudah ada, tidak digandakan)' : ''}. Radar menampilkan ${fmtInt(s.trackedCount)} produk · ${fmtInt(s.trendingCount)} trending · ${fmtInt(s.potentialCount)} berpotensi · snapshot ke-${fmtInt(s.snapshotCount)}.`;
        toast('Impor berhasil. Radar 1000 diperbarui.');
      }
      XR.setTab('radar');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      fail(`Gagal mengimpor: ${(err && err.message) || 'kesalahan tidak diketahui'}`);
    } finally {
      if (input) input.value = '';
    }
  }

  /* ----------------------------- events ----------------------------- */
  XR.loadSnippet = loadSnippet;
  XR.renderSyncStatus = renderSyncStatus;
  XR.renderOpenApiStatus = renderOpenApiStatus;

  XR.bindSync = function bindSync() {
    const copyBtn = $('#btnCopySnippet');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      if (state.snippetState !== 'ready' || !state.snippet) await loadSnippet();
      if (!state.snippet) {
        toast('Skrip collector belum termuat. Coba refresh tampilan.', { error: true });
        return;
      }
      const ok = await copyText(state.snippet);
      if (!ok) {
        toast('Gagal menyalin otomatis. Pilih teks di kotak skrip lalu salin manual.', { error: true });
        return;
      }
      const orig = copyBtn.textContent;
      copyBtn.textContent = 'Tersalin ✓';
      toast('Skrip collector disalin. Tempel di Console dashboard Shopee Affiliate.');
      setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = orig; }, 1800);
    });

    const reloadBtn = $('#btnReloadData');
    if (reloadBtn) reloadBtn.addEventListener('click', async () => {
      const orig = reloadBtn.textContent;
      reloadBtn.disabled = true;
      reloadBtn.textContent = 'Memuat…';
      try {
        await XR.loadData();
        toast('Tampilan diperbarui.');
      } catch (err) {
        toast((err && err.message) || 'Gagal memuat data.', { error: true });
      } finally {
        reloadBtn.disabled = false;
        reloadBtn.textContent = orig;
      }
    });

    const fileInput = $('#importFileInput');
    const importBtn = $('#btnImportFile');
    if (importBtn && fileInput) {
      importBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) await handleImport(file);
      });
    }

    const testBtn = $('#btnOpenApiTest');
    const testBox = $('#openApiTestResult');
    if (testBtn) testBtn.addEventListener('click', async () => {
      if (testBtn.disabled) return;
      const orig = testBtn.textContent;
      testBtn.disabled = true;
      testBtn.textContent = 'Menguji…';
      if (testBox) {
        testBox.classList.remove('hidden', 'ok', 'err');
        testBox.textContent = 'Menghubungi Open API (1 produk + probing skema otomatis)…';
      }
      try {
        const json = await XR.fetchJson('/api/sync/openapi/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        const t = json.test || {};
        if (testBox) {
          testBox.classList.add('ok');
          const dropped = Array.isArray(t.droppedFields) && t.droppedFields.length
            ? ` Field tidak didukung yang dihapus otomatis: ${esc(t.droppedFields.join(', '))}.`
            : '';
          testBox.innerHTML = `<strong>Koneksi OK.</strong> Endpoint <code>${esc(t.endpoint || '')}</code> · App ID ${esc(t.appIdHint || '')} · latensi ${fmtInt(t.latencyMs || 0)} ms · query <code>${esc(t.queryField || '')}</code> dengan ${fmtInt(t.fieldCount ?? t.fieldsUsed ?? 0)} field aktif.${dropped}` +
            (t.sample ? ` Contoh produk pertama: ${esc(t.sample.name)} — Rp${fmtInt(t.sample.price)} · komisi ${fmtFixed(t.sample.commissionRate, 2)}%.` : ' Belum ada produk dikembalikan (kuota/akun mungkin belum aktif).') +
            ' Lanjutkan dengan <strong>Sinkron via Open API</strong>.';
        }
        toast('Koneksi Open API OK.');
      } catch (err) {
        if (testBox) {
          testBox.classList.remove('hidden', 'ok');
          testBox.classList.add('err');
          const code = err.payload && err.payload.error ? ` [${err.payload.error}]` : '';
          testBox.textContent = `Tes koneksi gagal${code}: ${(err && err.message) || 'kesalahan tidak diketahui'}`;
        }
        toast('Tes koneksi Open API gagal. Lihat pesan diagnostik di panel.', { error: true });
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = orig;
        if (!(state.officialApi && state.officialApi.configured)) testBtn.disabled = true;
      }
    });

    const apiBtn = $('#btnOpenApiSync');
    const apiBox = $('#openApiResult');
    if (apiBtn) apiBtn.addEventListener('click', async () => {
      if (apiBtn.disabled) return;
      const orig = apiBtn.textContent;
      apiBtn.disabled = true;
      apiBtn.textContent = 'Menyinkronkan…';
      if (apiBox) {
        apiBox.classList.remove('hidden', 'ok', 'err');
        apiBox.textContent = 'Menghubungi Open API Shopee…';
      }
      try {
        const kwEl = $('#openApiKeyword');
        const catEl = $('#openApiCategoryId');
        const maxEl = $('#openApiMaxProducts');
        const body = { maxProducts: 10000 };
        if (maxEl && Number(maxEl.value) > 0) body.maxProducts = Math.min(10000, Math.round(Number(maxEl.value)));
        if (kwEl && kwEl.value.trim()) body.keyword = kwEl.value.trim();
        if (catEl && String(catEl.value).trim() !== '') body.categoryId = String(catEl.value).trim();
        const json = await XR.fetchJson('/api/sync/openapi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const s = json.summary || {};
        await XR.loadData();
        if (apiBox) {
          apiBox.classList.add('ok');
          const applied = json.applied || {};
          const filterBits = [];
          if (applied.keyword) filterBits.push(`keyword "${esc(applied.keyword)}" diterapkan`);
          else if (body.keyword) filterBits.push('keyword tidak didukung API — daftar default dipakai');
          if (applied.categoryId) filterBits.push(`kategori ${fmtInt(applied.categoryId)} diterapkan`);
          else if (body.categoryId) filterBits.push('ID kategori tidak didukung API — daftar default dipakai');
          if (Array.isArray(applied.unsupported) && applied.unsupported.length) {
            filterBits.push(`argumen ditolak API (dilepas otomatis): ${esc(applied.unsupported.join(', '))}`);
          }
          apiBox.innerHTML = `<strong>Sinkron Open API selesai:</strong> ${fmtInt(json.ingested)} produk diterima. Radar menampilkan ${fmtInt(s.trackedCount)} produk · snapshot ke-${fmtInt(s.snapshotCount)}.` +
            (json.queryField ? ` Query <code>${esc(json.queryField)}</code> · ${fmtInt(json.fieldsUsed)} field aktif diterima server.` : '') +
            (filterBits.length ? `<br><small>${filterBits.join(' · ')}.</small>` : '');
        }
        XR.setTab('radar');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('Sinkron Open API selesai. Data diperbarui.');
      } catch (err) {
        if (apiBox) {
          apiBox.classList.remove('hidden', 'ok');
          apiBox.classList.add('err');
          const code = err.payload && err.payload.error ? ` [${err.payload.error}]` : '';
          apiBox.textContent = `Gagal sinkron Open API${code}: ${(err && err.message) || 'kesalahan tidak diketahui'}`;
        }
        toast('Sinkron Open API gagal. Lihat pesan di panel Open API.', { error: true });
      } finally {
        apiBtn.disabled = false;
        apiBtn.textContent = orig;
        if (!(state.officialApi && state.officialApi.configured)) apiBtn.disabled = true;
      }
    });
  };
})();
