/* ==========================================================================
   来客数カウンター (Abacus Counting API)
   PG-Darksan サイト群 (matching / sns-signup-hub / Trivia) と同じ仕様:
   1ブラウザにつき1日1回 /hit/ でカウントし、同日2回目以降は /get/ で取得。
   ========================================================================== */
(function (global) {
  'use strict';

  var VISITOR_API = 'https://abacus.jasoncameron.dev';
  var VISITOR_COUNTER = 'circle-finder-hisator-notebook/visitors';
  var VISITOR_DAY_KEY = 'circle-finder.visitor-day.v1';
  var VISITOR_CACHE_KEY = 'circle-finder.visitor-last.v1';
  var REQUEST_TIMEOUT_MS = 8000;

  function getLocalDayKey() {
    var now = new Date();
    return now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
  }

  function safeGet(key) {
    try {
      return global.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function safeSet(key, val) {
    try {
      global.localStorage.setItem(key, val);
    } catch (e) {
      // ignore storage errors
    }
  }

  function fetchCount(action) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller
      ? global.setTimeout(function () {
          controller.abort();
        }, REQUEST_TIMEOUT_MS)
      : null;

    var url = VISITOR_API + '/' + action + '/' + VISITOR_COUNTER;
    return global
      .fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller ? controller.signal : undefined,
      })
      .then(function (res) {
        if (res.status === 404 && action === 'get') {
          return { notFound: true };
        }
        if (!res.ok) return null;
        return res.json().catch(function () {
          return null;
        });
      })
      .finally(function () {
        if (timer !== null) global.clearTimeout(timer);
      });
  }

  function renderCount(count) {
    var formatted = Number(count).toLocaleString('ja-JP');
    var headerPill = document.getElementById('header-visitor-pill');
    var headerNum = document.getElementById('header-visitor-count');
    var footerNum = document.getElementById('footer-visitor-count');
    var footerCard = document.getElementById('footer-visitor-card');

    if (headerNum) headerNum.textContent = formatted;
    if (headerPill) {
      headerPill.classList.remove('is-hidden');
      headerPill.setAttribute('aria-label', '累計来客数 ' + formatted + '人');
    }
    if (footerNum) footerNum.textContent = formatted;
    if (footerCard) {
      footerCard.classList.remove('is-hidden');
      footerCard.setAttribute('aria-label', '累計来客数 ' + formatted + '人');
    }
  }

  function initVisitorCounter() {
    if (typeof global.fetch !== 'function') return;

    // Show cached value immediately while live fetch runs so UI never feels empty
    var cached = Number(safeGet(VISITOR_CACHE_KEY));
    if (Number.isFinite(cached) && cached > 0) {
      renderCount(cached);
    }

    if (!/^https?:$/.test(global.location.protocol)) {
      // Local file:// preview fallback
      renderCount(cached > 0 ? cached : 1);
      return;
    }

    var today = getLocalDayKey();
    var alreadyCounted = safeGet(VISITOR_DAY_KEY) === today;
    var firstAction = alreadyCounted ? 'get' : 'hit';

    fetchCount(firstAction)
      .then(function (data) {
        if (data && data.notFound) {
          return fetchCount('hit');
        }
        return data;
      })
      .then(function (data) {
        if (!data) return;
        var raw = data.value !== undefined ? data.value : data.count;
        var parsed = Number(raw);
        if (raw === undefined || raw === null || !Number.isFinite(parsed) || parsed < 0) return;
        var finalCount = Math.floor(parsed);
        if (!alreadyCounted) safeSet(VISITOR_DAY_KEY, today);
        safeSet(VISITOR_CACHE_KEY, String(finalCount));
        renderCount(finalCount);
      })
      .catch(function () {
        // Keep cached value if present; otherwise hide quietly
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initVisitorCounter);
  } else {
    initVisitorCounter();
  }
})(window);
