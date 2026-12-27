/* XtraRadar — Konten: gambar katalog (ZIP), impor ulasan, unduh video ulasan, generator caption */
(() => {
  'use strict';

  const XR = window.XR;
  const { state, $, esc, attr, fmtInt, fmtFixed, fmtDateTime, toast, copyText, safeUrl } = XR;

  state.reviews = [];
  state.reviewsTotals = null;
  state.captionResults = [];

  function stampName(prefix) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${prefix}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.zip`;
  }

  async function downloadZip(url, body, fallbackName) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body || {})
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        msg = j.message || j.error || msg;
      } catch (_) { /* respons bukan JSON */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/i);
    const name = m ? m[1] : fallbackName;
    const a = document.createElement('a');
    const objUrl = URL.createObjectURL(blob);
    a.href = objUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(objUrl); a.remove(); }, 2000);
    return { name, bytes: blob.size };
  }

  function setBox(box, cls, text) {
    if (!box) return;
    box.classList.remove('hidden', 'ok', 'err');
    if (cls) box.classList.add(cls);
    box.textContent = text;
  }

  /* ------------------------- skrip capture halaman produk ------------------------- */
  let productSnippetState = 'idle';
  let productSnippet = '';

  async function loadProductSnippet(force = false) {
    const code = $('#productSnippetCode');
    if (productSnippetState === 'loading') return;
    if (productSnippetState === 'ready' && productSnippet && !force) {
      if (code && code.textContent !== productSnippet) code.textContent = productSnippet;
      return;
    }
    productSnippetState = 'loading';
    if (code && !productSnippet) code.textContent = 'Memuat skrip…';
    try {
      const res = await fetch('/api/sync/snippet-product', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text || !text.trim()) throw new Error('Skrip kosong.');
      productSnippet = text;
      productSnippetState = 'ready';
      if (code) code.textContent = text;
    } catch (err) {
      productSnippetState = 'error';
      if (code) code.textContent = `Gagal memuat skrip capture: ${(err && err.message) || err}`;
    }
  }

  /* ------------------------- unduhan ZIP generik ------------------------- */
  async function handleZipDownload(btn, box, url, body, prefix, loadingText, okText) {
    if (!btn || btn.disabled) return;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Mengunduh…';
    setBox(box, null, loadingText || 'Mengunduh & mengemas ZIP… jangan tutup halaman ini.');
    try {
      const { name, bytes } = await downloadZip(url, body, stampName(prefix));
      setBox(box, 'ok', okText
        ? okText.replace('{name}', name).replace('{mb}', (bytes / 1024 / 1024).toFixed(2))
        : `Selesai: ${name} (${(bytes / 1024 / 1024).toFixed(2)} MB), termasuk MANIFEST.txt berisi status tiap file.`);
      toast('Unduhan selesai.');
    } catch (err) {
      setBox(box, 'err', `Gagal: ${(err && err.message) || err}`);
      toast('Unduhan gagal.', { error: true });
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  /* ------------------------- gambar katalog ------------------------- */
  function handleDownloadImages(btn, box) {
    return handleZipDownload(
      btn, box, '/api/images/download', {}, 'xtra-radar-gambar',
      'Mengunduh gambar dari CDN & mengemas ZIP (100 produk, ±1–2 menit). Jangan tutup halaman ini.',
      'Selesai: {name} ({mb} MB), termasuk MANIFEST.txt berisi status tiap gambar.'
    );
  }

  function handleDownloadImagesUrls(btn, box, ta) {
    const lines = String(ta && ta.value ? ta.value : '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^https?:\/\//i.test(s));
    if (!lines.length) {
      toast('Isi minimal satu URL gambar (diawali http:// atau https://).', { error: true });
      return;
    }
    if (lines.length > 50) {
      toast('Maksimal 50 URL per unduhan — bagi menjadi beberapa batch.', { error: true });
      return;
    }
    return handleZipDownload(
      btn, box, '/api/images/download', { urls: lines }, 'xtra-radar-gambar-url',
      `Mengunduh ${lines.length} gambar dari URL & mengemas ZIP…`,
      'Selesai: {name} ({mb} MB) dari ' + lines.length + ' URL. Status per gambar ada di MANIFEST.txt.'
    );
  }

  /* ------------------------- data ulasan ------------------------- */
  async function loadReviews({ quiet = false } = {}) {
    try {
      const json = await XR.fetchJson('/api/reviews');
      state.reviews = Array.isArray(json.items) ? json.items : [];
      state.reviewsTotals = json.totals || null;
    } catch (err) {
      state.reviews = [];
      state.reviewsTotals = null;
      if (!quiet) toast((err && err.message) || 'Gagal memuat data ulasan.', { error: true });
    }
    XR.renderKonten();
  }

  function renderKonten() {
    const wrap = $('#reviewsTableWrap');
    const empty = $('#reviewsEmpty');
    const countEl = $('#kontenReviewCount');
    if (!wrap) return;
    const items = state.reviews || [];
    if (countEl) {
      const t = state.reviewsTotals || {};
      countEl.textContent = items.length
        ? `${fmtInt(t.reviews ?? 0)} ulasan · ${fmtInt(t.videos ?? 0)} video · ${items.length} produk (tersimpan di data/reviews.json)`
        : 'Belum ada ulasan diimpor.';
    }
    if (!items.length) {
      wrap.classList.add('hidden');
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');
    wrap.classList.remove('hidden');
    const body = $('#reviewsBody');
    if (!body) return;
    body.innerHTML = items.map((p) => `<tr>
      <td class="col-product"><b>${esc(p.name)}</b>${safeUrl(p.link) ? ` <a class="small-note" href="${attr(safeUrl(p.link))}" target="_blank" rel="noopener noreferrer">link ↗</a>` : ''}<br><small class="small-note">${esc(p.key)}</small></td>
      <td>${fmtInt(p.reviewCount)}</td>
      <td>${p.avgRating != null ? fmtFixed(p.avgRating, 1) : '—'}</td>
      <td>${p.videoCount ? fmtInt(p.videoCount) : '—'}</td>
      <td><small class="small-note">${esc(p.updatedAt ? fmtDateTime(p.updatedAt) : '—')}</small></td>
      <td>
        <div class="btn-row" style="margin-top:0">
          <button type="button" class="btn btn-ghost btn-sm" data-caption-key="${attr(p.key)}">Caption</button>
          ${p.videoCount ? `<button type="button" class="btn btn-ghost btn-sm" data-video-key="${attr(p.key)}" title="Unduh video ulasan produk ini (ZIP + ULASAN.txt)">Video ⬇</button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-del-key="${attr(p.key)}" title="Hapus kumpulan ulasan produk ini">✕</button>
        </div>
      </td>
    </tr>`).join('');
  }

  /* ------------------------- impor ulasan ------------------------- */
  async function handleReviewsFile(file) {
    const box = $('#reviewsImportResult');
    setBox(box, null, `Membaca ${file.name}…`);
    try {
      const isCsv = /\.csv$/i.test(file.name || '');
      const text = await file.text();
      let json;
      if (isCsv) {
        json = await XR.fetchJson('/api/reviews/import-csv', {
          method: 'POST',
          headers: { 'Content-Type': 'text/csv; charset=utf-8' },
          body: text
        });
      } else {
        const payload = JSON.parse(text);
        json = await XR.fetchJson('/api/reviews/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
      await loadReviews({ quiet: true });
      const capped = json.capped ? ' Beberapa produk menyentuh batas 500 ulasan — sisanya dilewati.' : '';
      setBox(box, 'ok', `Impor selesai: ${fmtInt(json.imported)} ulasan baru · ${fmtInt(json.duplicates)} duplikat · ${fmtInt(json.skipped)} baris dilewati.${capped}`);
      toast('Ulasan terimpor.');
    } catch (err) {
      setBox(box, 'err', `Gagal impor: ${(err && err.message) || err}`);
      toast('Impor ulasan gagal.', { error: true });
    }
  }

  async function handleReviewsPaste() {
    const box = $('#reviewsImportResult');
    const ta = $('#reviewsPaste');
    const raw = ta ? ta.value.trim() : '';
    if (!raw) {
      toast('Tulis/tempel JSON ulasan dulu.', { error: true });
      return;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      setBox(box, 'err', `JSON tidak valid: ${(err && err.message) || err}`);
      return;
    }
    try {
      const json = await XR.fetchJson('/api/reviews/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      await loadReviews({ quiet: true });
      if (ta) ta.value = '';
      setBox(box, 'ok', `Impor selesai: ${fmtInt(json.imported)} ulasan baru · ${fmtInt(json.duplicates)} duplikat · ${fmtInt(json.skipped)} dilewati.`);
      toast('Ulasan terimpor.');
    } catch (err) {
      setBox(box, 'err', `Gagal impor: ${(err && err.message) || err}`);
    }
  }

  /* ------------------------- video ulasan ------------------------- */
  async function handleVideoDownload(btn, key) {
    if (!btn || btn.disabled) return;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Mengunduh…';
    const box = $('#contentVideosResult');
    setBox(box, null, 'Mengunduh video & mengemas ZIP bersama ULASAN.txt + manifest.json… video besar bisa memakan waktu; jangan tutup halaman.');
    try {
      const { name, bytes } = await downloadZip('/api/reviews/videos', key ? { key, maxVideos: 30 } : { maxVideos: 30 }, stampName('xtra-radar-ulasan'));
      setBox(box, 'ok', `Selesai: ${name} (${(bytes / 1024 / 1024).toFixed(1)} MB). Isi ZIP: video-video ulasan, ULASAN.txt (teks per video), manifest.json.`);
      toast('Unduhan video ulasan selesai.');
    } catch (err) {
      setBox(box, 'err', `Gagal: ${(err && err.message) || err}`);
      toast('Unduh video gagal.', { error: true });
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  async function handleDelete(key) {
    if (!key) return;
    if (!window.confirm(`Hapus kumpulan ulasan produk ini?\n\n${key}\n\nTindakan tidak bisa dibatalkan.`)) return;
    try {
      await XR.fetchJson('/api/reviews/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      await loadReviews({ quiet: true });
      toast('Ulasan produk dihapus.');
    } catch (err) {
      toast((err && err.message) || 'Gagal menghapus.', { error: true });
    }
  }

  /* ------------------------- caption ------------------------- */
  async function makeCaptions(keys) {
    const box = $('#captionsOutput');
    if (!box) return;
    box.innerHTML = '<p class="small-note">Menganalisis ulasan & menyusun caption…</p>';
    try {
      const json = await XR.fetchJson('/api/reviews/captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(keys && keys.length ? { keys } : {})
      });
      renderCaptions(json.results || []);
      toast('Caption siap — klik Salin per gaya.');
    } catch (err) {
      box.innerHTML = `<div class="import-result err" style="display:block">Gagal membuat caption: ${esc((err && err.message) || err)}</div>`;
    }
  }

  function renderCaptions(results) {
    const box = $('#captionsOutput');
    if (!box) return;
    state.captionResults = results;
    if (!results.length) {
      box.innerHTML = '<p class="small-note">Tidak ada hasil. Impor ulasan dulu, lalu klik "Caption".</p>';
      return;
    }
    box.innerHTML = results.map((res, ri) => {
      const c = res.caption || {};
      const themes = Array.isArray(c.themes) && c.themes.length
        ? `<div class="chip-row" style="margin:8px 0 0">${c.themes.slice(0, 4).map((t) => `<span class="chip">${esc(t.label)} · ${t.count}×</span>`).join('')}</div>`
        : '';
      const note = c.basedOnReviews
        ? `${fmtInt(c.reviewCount)} ulasan dianalisis · rata-rata ${c.avgRating != null ? fmtFixed(c.avgRating, 1) : '—'}${c.caution ? ` · ada catatan negatif: "${esc(c.caution)}"` : ''}`
        : 'Belum ada ulasan untuk produk ini — caption generik dari data katalog. Impor ulasannya agar caption lebih kaya.';
      const variants = (c.variants || []).map((v, vi) => `
        <div class="caption-variant">
          <div class="caption-variant-head"><b>${esc(v.label)}</b>
            <button type="button" class="btn btn-ghost btn-sm" data-copy-caption="${ri}:${vi}">Salin</button>
          </div>
          <pre class="caption-text">${esc(v.text)}</pre>
        </div>`).join('');
      const hash = c.hashtags
        ? `<div class="caption-variant">
            <div class="caption-variant-head"><b>Hashtag</b>
              <button type="button" class="btn btn-ghost btn-sm" data-copy-hashtag="${ri}">Salin</button>
            </div>
            <p class="small-note" style="margin:0">${esc(c.hashtags)}</p>
          </div>`
        : '';
      return `<div class="caption-card">
        <h3>${esc(res.productName)}</h3>
        <p class="small-note" style="margin:2px 0 0">${esc(note)}</p>
        ${themes}
        ${variants}
        ${hash}
      </div>`;
    }).join('');
  }

  /* ------------------------- binding ------------------------- */
  XR.renderKonten = renderKonten;
  XR.loadReviews = loadReviews;
  XR.makeCaptions = makeCaptions;

  XR.bindContent = function bindContent() {
    const imgBtn = $('#btnDownloadImages');
    if (imgBtn) imgBtn.addEventListener('click', () => handleDownloadImages(imgBtn, $('#contentImagesResult')));
    const imgBtnRadar = $('#btnDownloadImagesRadar');
    if (imgBtnRadar) imgBtnRadar.addEventListener('click', () => handleDownloadImages(imgBtnRadar, $('#contentImagesResult')));

    const urlsBtn = $('#btnDownloadImagesUrls');
    const urlsTa = $('#imageUrlsPaste');
    if (urlsBtn && urlsTa) urlsBtn.addEventListener('click', () => handleDownloadImagesUrls(urlsBtn, $('#contentImagesResult'), urlsTa));

    loadProductSnippet();
    const copyPS = $('#btnCopyProductSnippet');
    if (copyPS) copyPS.addEventListener('click', async () => {
      if (productSnippetState !== 'ready' || !productSnippet) await loadProductSnippet(true);
      if (!productSnippet) {
        toast('Skrip capture belum termuat. Coba muat ulang tampilan.', { error: true });
        return;
      }
      const ok = await copyText(productSnippet);
      if (!ok) {
        toast('Gagal menyalin otomatis. Pilih teks di kotak skrip lalu salin manual.', { error: true });
        return;
      }
      const orig = copyPS.textContent;
      copyPS.textContent = 'Tersalin ✓';
      toast('Skrip capture disalin. Jalankan di Console halaman produk Shopee.');
      setTimeout(() => { if (copyPS.isConnected) copyPS.textContent = orig; }, 1800);
    });

    const fileInput = $('#reviewsFileInput');
    const fileBtn = $('#btnReviewsFile');
    if (fileBtn && fileInput) {
      fileBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) handleReviewsFile(f);
        fileInput.value = '';
      });
    }
    const pasteBtn = $('#btnReviewsPaste');
    if (pasteBtn) pasteBtn.addEventListener('click', handleReviewsPaste);

    const refreshBtn = $('#btnRefreshReviews');
    if (refreshBtn) refreshBtn.addEventListener('click', () => loadReviews());

    const vidBtn = $('#btnDownloadVideos');
    if (vidBtn) vidBtn.addEventListener('click', () => handleVideoDownload(vidBtn, null));

    const capAllBtn = $('#btnCaptionAll');
    if (capAllBtn) capAllBtn.addEventListener('click', () => makeCaptions(null));

    const clearBtn = $('#btnClearReviews');
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      if (!window.confirm('Hapus SEMUA ulasan yang diimpor? File data/reviews.json akan dikosongkan.')) return;
      try {
        await XR.fetchJson('/api/reviews/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ all: true })
        });
        await loadReviews({ quiet: true });
        toast('Semua ulasan dihapus.');
      } catch (err) {
        toast((err && err.message) || 'Gagal menghapus.', { error: true });
      }
    });

    // Delegasi: tombol per-baris tabel ulasan + salin caption/hashtag
    document.addEventListener('click', async (e) => {
      const capCopy = e.target.closest('[data-copy-caption]');
      if (capCopy) {
        const parts = String(capCopy.dataset.copyCaption || '').split(':').map(Number);
        const v = state.captionResults[parts[0]] && state.captionResults[parts[0]].caption
          && state.captionResults[parts[0]].caption.variants[parts[1]];
        if (v && await copyText(v.text)) toast('Caption disalin ke clipboard.');
        else toast('Gagal menyalin.', { error: true });
        return;
      }
      const hashCopy = e.target.closest('[data-copy-hashtag]');
      if (hashCopy) {
        const ri = Number(hashCopy.dataset.copyHashtag);
        const h = state.captionResults[ri] && state.captionResults[ri].caption && state.captionResults[ri].caption.hashtags;
        if (h && await copyText(h)) toast('Hashtag disalin.');
        return;
      }
      const capKey = e.target.closest('[data-caption-key]');
      if (capKey) { makeCaptions([capKey.dataset.captionKey]); return; }

      const vidKey = e.target.closest('[data-video-key]');
      if (vidKey) { handleVideoDownload(vidKey, vidKey.dataset.videoKey); return; }

      const delKey = e.target.closest('[data-del-key]');
      if (delKey) { handleDelete(delKey.dataset.delKey); }
    });
  };
})();