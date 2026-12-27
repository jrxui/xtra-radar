/* XtraRadar — boot & global event delegation */
(() => {
  'use strict';

  const XR = window.XR;
  const { state, $, $$ } = XR;

  function scrollTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function scrollToEl(el) {
    if (!el) return;
    const y = el.getBoundingClientRect().top + window.scrollY - 86;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  }

  function bindGlobal() {
    $$('.navbtn').forEach((btn) => btn.addEventListener('click', () => {
      XR.setTab(btn.dataset.tab || 'radar');
      scrollTop();
    }));

    $$('[data-tab-link]').forEach((link) => link.addEventListener('click', (e) => {
      e.preventDefault();
      XR.setTab(link.dataset.tabLink || 'radar');
      scrollTop();
    }));

    const openSync = $('#btnOpenSync');
    if (openSync) openSync.addEventListener('click', () => {
      XR.setTab('sinkron');
      scrollTop();
    });

    document.addEventListener('click', (e) => {
      const openEl = e.target.closest('[data-open-id]');
      if (openEl) {
        e.preventDefault();
        XR.openDrawer(openEl.dataset.openId);
        return;
      }

      const gotoEl = e.target.closest('[data-goto]');
      if (gotoEl) {
        e.preventDefault();
        const target = gotoEl.dataset.goto || 'sinkron';
        XR.setTab(target);
        const scrollTarget = gotoEl.dataset.scroll;
        if (scrollTarget) {
          setTimeout(() => scrollToEl(document.getElementById(scrollTarget)), 60);
        } else {
          scrollTop();
        }
        return;
      }

      const retryEl = e.target.closest('[data-action="retry"]');
      if (retryEl) {
        e.preventDefault();
        XR.showLoading();
        XR.loadData().catch((err) => XR.showLoadError(err));
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
      const drawerOpen = $('#drawer') && $('#drawer').classList.contains('open');
      if (drawerOpen) return;
      if (state.activeTab !== 'radar') XR.setTab('radar');
      const search = $('#searchInput');
      if (search) {
        e.preventDefault();
        search.focus();
        search.select();
      }
    });
  }

  async function boot() {
    state.activeTab = XR.initialTab();
    XR.bindRadar();
    XR.bindDrawer();
    XR.bindSync();
    if (typeof XR.bindContent === 'function') XR.bindContent();
    bindGlobal();
    XR.showLoading();
    XR.loadSnippet();
    if (typeof XR.loadReviews === 'function') XR.loadReviews({ quiet: true });
    try {
      await XR.loadData();
    } catch (err) {
      XR.showLoadError(err);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
