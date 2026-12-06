/* ==========================================================================
   大人のサークル帖 — 年齢・性別マッチング＆UIコントローラー
   ========================================================================== */
(function (global) {
  'use strict';

  var DATA = global.CIRCLE_CATALOG;
  if (!DATA) return;

  var STORAGE_FAVS_KEY = 'circle-finder.favorites.v1';
  var STORAGE_PROFILE_KEY = 'circle-finder.profile.v1';

  var QUICK_STYLES = [
    { id: 'workshop', label: '1回体験OK（単発）' },
    { id: 'circle', label: '定期サークル' },
    { id: 'beginner', label: '初心者大歓迎' },
    { id: 'solo', label: '一人参加向き' },
    { id: 'tebura', label: '手ぶらOK' },
    { id: 'online', label: 'オンライン可' },
    { id: 'budget', label: '無料〜2,000円' },
  ];

  var CATEGORY_LABEL_MAP = {};
  DATA.CATEGORIES.forEach(function (c) {
    CATEGORY_LABEL_MAP[c.id] = c.label;
  });

  var state = {
    age: null,
    gender: 'any', // 'any' | 'male' | 'female'
    area: 'all',
    category: 'all',
    styles: {}, // map of styleId -> true
    query: '',
    sortBy: 'recommended',
    showIneligible: false,
    onlyFavorites: false,
    favorites: loadFavorites(),
  };

  var toastTimer = null;

  function safeReadJSON(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function safeWriteJSON(key, val) {
    try {
      global.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      // ignore storage errors
    }
  }

  function loadFavorites() {
    var list = safeReadJSON(STORAGE_FAVS_KEY, []);
    var map = {};
    if (Array.isArray(list)) {
      list.forEach(function (id) {
        if (typeof id === 'string') map[id] = true;
      });
    }
    return map;
  }

  function saveFavorites() {
    safeWriteJSON(STORAGE_FAVS_KEY, Object.keys(state.favorites));
  }

  function saveProfile() {
    safeWriteJSON(STORAGE_PROFILE_KEY, {
      age: state.age,
      gender: state.gender,
      area: state.area,
    });
  }

  function restoreFromUrlOrStorage() {
    var params = new URLSearchParams(global.location.search);
    var hasUrlProfile = params.has('age') || params.has('gender') || params.has('area') || params.has('cat');

    if (hasUrlProfile) {
      var pAge = parseInt(params.get('age'), 10);
      if (Number.isFinite(pAge) && pAge >= 10 && pAge <= 110) {
        state.age = pAge;
      }
      var pGender = params.get('gender');
      if (pGender === 'male' || pGender === 'female' || pGender === 'any') {
        state.gender = pGender;
      }
      var pArea = params.get('area');
      if (pArea && DATA.AREAS.some(function (a) { return a.id === pArea; })) {
        state.area = pArea;
      }
      var pCat = params.get('cat');
      if (pCat && CATEGORY_LABEL_MAP[pCat]) {
        state.category = pCat;
      }
      var pQ = params.get('q');
      if (pQ) state.query = pQ;
      return;
    }

    var saved = safeReadJSON(STORAGE_PROFILE_KEY, null);
    if (saved && typeof saved === 'object') {
      if (typeof saved.age === 'number' && saved.age >= 10 && saved.age <= 110) {
        state.age = saved.age;
      }
      if (saved.gender === 'male' || saved.gender === 'female' || saved.gender === 'any') {
        state.gender = saved.gender;
      }
      if (saved.area && DATA.AREAS.some(function (a) { return a.id === saved.area; })) {
        state.area = saved.area;
      }
    }
  }

  function syncUrl() {
    try {
      var params = new URLSearchParams();
      if (state.age !== null) params.set('age', String(state.age));
      if (state.gender !== 'any') params.set('gender', state.gender);
      if (state.area !== 'all') params.set('area', state.area);
      if (state.category !== 'all') params.set('cat', state.category);
      if (state.query.trim()) params.set('q', state.query.trim());
      var qs = params.toString();
      var nextUrl = global.location.pathname + (qs ? '?' + qs : '') + global.location.hash;
      global.history.replaceState(null, '', nextUrl);
    } catch (e) {
      // ignore history errors
    }
  }

  function genderLabel(g) {
    if (g === 'male') return '男性';
    if (g === 'female') return '女性';
    return '指定なし';
  }

  function isProfileActive() {
    return state.age !== null || state.gender !== 'any';
  }

  function getActiveAgeRange(circle, gender) {
    if (circle.ageRange && Array.isArray(circle.ageRange.male) && Array.isArray(circle.ageRange.female)) {
      if (gender === 'male') return { min: circle.ageRange.male[0], max: circle.ageRange.male[1], split: true };
      if (gender === 'female') return { min: circle.ageRange.female[0], max: circle.ageRange.female[1], split: true };
      return {
        min: Math.min(circle.ageRange.male[0], circle.ageRange.female[0]),
        max: Math.max(circle.ageRange.male[1], circle.ageRange.female[1]),
        split: true,
      };
    }
    return { min: circle.ageRange.min, max: circle.ageRange.max, split: false };
  }

  function evaluateEligibility(circle, age, gender) {
    var range = getActiveAgeRange(circle, gender);
    var profileSet = age !== null || gender !== 'any';

    // When neither age nor gender is specified, show everything as previewable
    if (!profileSet) {
      return {
        eligible: true,
        neutral: true,
        badgeText: '対象：' + circle.ageLabel,
        reason: '年齢・性別を入力すると自動で参加可否を判定します',
        fitScore: 50,
        range: range,
      };
    }

    // Gender check
    if (circle.gender === 'female' && gender !== 'female') {
      return {
        eligible: false,
        neutral: false,
        badgeText: '対象外：女性限定',
        reason:
          gender === 'male'
            ? 'このイベントは女性限定です'
            : '女性限定イベントです（性別で「女性」を選ぶと参加対象になります）',
        fitScore: 0,
        range: range,
      };
    }
    if (circle.gender === 'male' && gender !== 'male') {
      return {
        eligible: false,
        neutral: false,
        badgeText: '対象外：男性限定',
        reason:
          gender === 'female'
            ? 'このイベントは男性限定です'
            : '男性限定イベントです（性別で「男性」を選ぶと参加対象になります）',
        fitScore: 0,
        range: range,
      };
    }

    // Age check (if entered)
    if (age !== null) {
      if (age < range.min) {
        return {
          eligible: false,
          neutral: false,
          badgeText: '対象外：' + range.min + '歳〜',
          reason:
            '対象年齢は ' +
            range.min +
            '〜' +
            range.max +
            '歳です（現在の入力：' +
            age +
            '歳）',
          fitScore: 0,
          range: range,
        };
      }
      if (age > range.max) {
        return {
          eligible: false,
          neutral: false,
          badgeText: '対象外：〜' + range.max + '歳',
          reason:
            '対象年齢は ' +
            range.min +
            '〜' +
            range.max +
            '歳です（現在の入力：' +
            age +
            '歳）',
          fitScore: 0,
          range: range,
        };
      }
    }

    // Eligible! Compute relevance score
    var score = 60;
    if (age !== null) {
      var span = Math.max(1, range.max - range.min);
      var mid = (range.min + range.max) / 2;
      var distRatio = Math.abs(age - mid) / (span / 2);
      // Narrower age-tailored groups that include the user get a natural fit bonus
      if (span <= 25) score += 22;
      else if (span <= 40) score += 14;
      else score += 8;
      score += Math.round((1 - Math.min(1, distRatio)) * 12);
    }
    if ((circle.gender === 'female' && gender === 'female') || (circle.gender === 'male' && gender === 'male')) {
      score += 10;
    }
    if (circle.category === 'craft') {
      // Subtle highlight for signature craft workshops (pottery / ikebana)
      score += 4;
    }

    var badgeText = '参加OK';
    if (age !== null && gender !== 'any') {
      if (circle.gender === 'female') badgeText = '参加OK · 女性限定';
      else if (circle.gender === 'male') badgeText = '参加OK · 男性限定';
      else badgeText = '参加OK（' + age + '歳・' + genderLabel(gender) + '）';
    } else if (age !== null) {
      badgeText = range.split ? '参加OK（目安・男女別枠）' : '参加OK（' + age + '歳）';
    } else {
      badgeText = '参加OK（' + genderLabel(gender) + '）';
    }

    var okReason =
      age !== null && gender !== 'any'
        ? 'あなたの条件（' + age + '歳・' + genderLabel(gender) + '）で参加できます（対象：' + circle.ageLabel + '）'
        : age !== null
          ? age + '歳で参加対象です（対象：' + circle.ageLabel + '）'
          : genderLabel(gender) + 'が参加可能なイベントです（対象：' + circle.ageLabel + '）';

    return {
      eligible: true,
      neutral: false,
      badgeText: badgeText,
      reason: okReason,
      fitScore: score,
      range: range,
    };
  }

  function matchesArea(circle, area) {
    if (area === 'all') return true;
    if (area === 'online') return circle.areas.indexOf('online') !== -1;
    return circle.areas.indexOf('all') !== -1 || circle.areas.indexOf(area) !== -1;
  }

  function matchesStyles(circle) {
    var activeKeys = Object.keys(state.styles).filter(function (k) {
      return state.styles[k];
    });
    if (activeKeys.length === 0) return true;

    return activeKeys.every(function (key) {
      if (key === 'workshop') return circle.style === 'workshop' || circle.tags.indexOf('1回体験OK') !== -1;
      if (key === 'circle') return circle.style === 'circle';
      if (key === 'beginner') return circle.beginnerLevel === 1;
      if (key === 'solo') return circle.soloRate >= 85;
      if (key === 'tebura') return circle.tags.indexOf('手ぶらOK') !== -1;
      if (key === 'online') return circle.areas.indexOf('online') !== -1 || circle.tags.indexOf('オンライン可') !== -1;
      if (key === 'budget') return circle.feeMin <= 2000;
      return true;
    });
  }

  function matchesQuery(circle, rawQuery) {
    var q = rawQuery.trim().toLowerCase();
    if (!q) return true;
    var hay = [
      circle.title,
      circle.summary,
      circle.details,
      circle.areaLabel,
      circle.ageLabel,
      circle.sourceName,
      CATEGORY_LABEL_MAP[circle.category] || '',
      circle.tags.join(' '),
    ]
      .join(' ')
      .toLowerCase();
    return q.split(/\s+/).every(function (token) {
      return hay.indexOf(token) !== -1;
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    if (toastTimer) global.clearTimeout(toastTimer);
    toastTimer = global.setTimeout(function () {
      el.classList.remove('is-visible');
    }, 2400);
  }

  function getEvaluatedItems() {
    return DATA.CIRCLES.map(function (circle, idx) {
      var evalRes = evaluateEligibility(circle, state.age, state.gender);
      return {
        circle: circle,
        eval: evalRes,
        index: idx,
      };
    });
  }

  function renderCategoryTabs(evaluatedAll) {
    var container = document.getElementById('category-tabs');
    if (!container) return;

    // Count eligible items per category respecting area, styles, query, favorites
    var baseFiltered = evaluatedAll.filter(function (entry) {
      if (!entry.eval.eligible && !state.showIneligible) return false;
      if (!matchesArea(entry.circle, state.area)) return false;
      if (!matchesStyles(entry.circle)) return false;
      if (!matchesQuery(entry.circle, state.query)) return false;
      if (state.onlyFavorites && !state.favorites[entry.circle.id]) return false;
      return true;
    });

    var counts = { all: baseFiltered.length };
    baseFiltered.forEach(function (entry) {
      var c = entry.circle.category;
      counts[c] = (counts[c] || 0) + 1;
    });

    container.innerHTML = DATA.CATEGORIES.map(function (cat) {
      var active = state.category === cat.id;
      var count = counts[cat.id] || 0;
      return (
        '<button type="button" class="cat-tab' +
        (active ? ' is-active' : '') +
        '" data-cat="' +
        escapeHtml(cat.id) +
        '" id="cat-tab-' +
        escapeHtml(cat.id) +
        '" aria-pressed="' +
        (active ? 'true' : 'false') +
        '">' +
        '<span>' +
        escapeHtml(cat.label) +
        '</span>' +
        '<span class="cat-tab-count tabular">' +
        count +
        '</span>' +
        '</button>'
      );
    }).join('');
  }

  function renderStyleChips() {
    var container = document.getElementById('style-chips');
    if (!container) return;

    container.innerHTML = QUICK_STYLES.map(function (st) {
      var active = !!state.styles[st.id];
      return (
        '<button type="button" class="filter-chip' +
        (active ? ' is-active' : '') +
        '" data-style="' +
        escapeHtml(st.id) +
        '" id="style-chip-' +
        escapeHtml(st.id) +
        '" aria-pressed="' +
        (active ? 'true' : 'false') +
        '">' +
        escapeHtml(st.label) +
        '</button>'
      );
    }).join('');
  }

  function renderMatchSummary(evaluatedAll) {
    var bar = document.getElementById('match-summary-bar');
    var numEl = document.getElementById('match-count-number');
    var textEl = document.getElementById('match-summary-text');
    var toggleWrap = document.getElementById('toggle-ineligible-wrap');
    if (!bar || !numEl || !textEl) return;

    var areaMatched = evaluatedAll.filter(function (entry) {
      return matchesArea(entry.circle, state.area);
    });
    var eligibleInArea = areaMatched.filter(function (entry) {
      return entry.eval.eligible;
    });
    var craftCount = eligibleInArea.filter(function (e) {
      return e.circle.category === 'craft';
    }).length;
    var workshopCount = eligibleInArea.filter(function (e) {
      return e.circle.style === 'workshop' || e.circle.tags.indexOf('1回体験OK') !== -1;
    }).length;

    var profileActive = isProfileActive();
    bar.classList.toggle('is-prompt', !profileActive);
    if (toggleWrap) toggleWrap.classList.toggle('is-hidden', !profileActive);

    numEl.textContent = eligibleInArea.length + ' 件';

    if (!profileActive) {
      textEl.innerHTML =
        '全 <strong>' +
        eligibleInArea.length +
        ' 件</strong> のサークル・体験を掲載中。上のフォームに<strong>年齢・性別</strong>を入れると、参加OKのものだけに自動で絞り込まれます。';
      return;
    }

    var whoParts = [];
    if (state.age !== null) whoParts.push(state.age + '歳');
    if (state.gender !== 'any') whoParts.push(genderLabel(state.gender));
    var who = whoParts.join('・');
    var extraHint =
      state.gender === 'any'
        ? '（性別を選ぶと男性限定・女性限定イベントも判定されます）'
        : '（陶芸・生け花など工芸 ' + craftCount + '件 ／ 1回体験OK ' + workshopCount + '件）';

    textEl.innerHTML =
      '<strong>' +
      escapeHtml(who) +
      '</strong> が参加できるサークル・イベントが見つかりました ' +
      '<span style="color:var(--ink-secondary);font-size:12.5px;">' +
      escapeHtml(extraHint) +
      '</span>';
  }

  function renderCards(evaluatedAll) {
    var grid = document.getElementById('cards-grid');
    var emptyEl = document.getElementById('empty-state');
    var countInfo = document.getElementById('visible-count-label');
    if (!grid) return;

    var list = evaluatedAll.filter(function (entry) {
      if (!entry.eval.eligible && !state.showIneligible) return false;
      if (!matchesArea(entry.circle, state.area)) return false;
      if (state.category !== 'all' && entry.circle.category !== state.category) return false;
      if (!matchesStyles(entry.circle)) return false;
      if (!matchesQuery(entry.circle, state.query)) return false;
      if (state.onlyFavorites && !state.favorites[entry.circle.id]) return false;
      return true;
    });

    // Sort
    list.sort(function (a, b) {
      // Always place eligible ahead of ineligible when showing both
      if (a.eval.eligible !== b.eval.eligible) return a.eval.eligible ? -1 : 1;

      if (state.sortBy === 'fee-asc') {
        if (a.circle.feeMin !== b.circle.feeMin) return a.circle.feeMin - b.circle.feeMin;
        return a.index - b.index;
      }
      if (state.sortBy === 'solo-desc') {
        if (a.circle.soloRate !== b.circle.soloRate) return b.circle.soloRate - a.circle.soloRate;
        return a.index - b.index;
      }
      if (state.sortBy === 'beginner') {
        if (a.circle.beginnerLevel !== b.circle.beginnerLevel) {
          return a.circle.beginnerLevel - b.circle.beginnerLevel;
        }
        return b.circle.soloRate - a.circle.soloRate;
      }
      // Recommended (age/gender fit score, then original curated order)
      if (a.eval.fitScore !== b.eval.fitScore) return b.eval.fitScore - a.eval.fitScore;
      return a.index - b.index;
    });

    if (countInfo) {
      countInfo.textContent = '表示中：' + list.length + ' 件';
    }

    if (list.length === 0) {
      grid.innerHTML = '';
      if (emptyEl) emptyEl.classList.remove('is-hidden');
      return;
    }

    if (emptyEl) emptyEl.classList.add('is-hidden');

    grid.innerHTML = list
      .map(function (entry) {
        var c = entry.circle;
        var ev = entry.eval;
        var isFav = !!state.favorites[c.id];
        var catName = CATEGORY_LABEL_MAP[c.category] || '';

        var eligClass = ev.neutral
          ? 'eligibility-badge--neutral'
          : ev.eligible
            ? 'eligibility-badge--ok'
            : 'eligibility-badge--no';
        var eligIcon = ev.neutral ? '' : ev.eligible ? '✓ ' : '✕ ';

        var genderTagHtml = '';
        if (c.gender === 'female') {
          genderTagHtml = '<span class="gender-badge gender-badge--female">女性限定</span>';
        } else if (c.gender === 'male') {
          genderTagHtml = '<span class="gender-badge gender-badge--male">男性限定</span>';
        } else if (c.ageRange && c.ageRange.male) {
          genderTagHtml = '<span class="gender-badge gender-badge--split">男女別年齢枠</span>';
        }

        var tagsHtml = c.tags
          .slice(0, 4)
          .map(function (t) {
            return '<span class="card-tag">#' + escapeHtml(t) + '</span>';
          })
          .join('');

        return (
          '<article class="circle-card' +
          (ev.eligible ? '' : ' is-ineligible') +
          '" data-id="' +
          escapeHtml(c.id) +
          '">' +
          '<div class="card-media">' +
          '<img src="' +
          escapeHtml(c.image) +
          '" alt="' +
          escapeHtml(c.title) +
          '" width="720" height="538" decoding="async">' +
          '<div class="card-media-overlay" aria-hidden="true"></div>' +
          '<span class="card-cat-badge">' +
          escapeHtml(catName) +
          '</span>' +
          '<span class="card-format-pill">' +
          escapeHtml(c.styleLabel) +
          '</span>' +
          '<button type="button" class="card-fav-btn' +
          (isFav ? ' is-saved' : '') +
          '" data-fav-id="' +
          escapeHtml(c.id) +
          '" aria-label="' +
          escapeHtml(c.title) +
          (isFav ? 'をお気に入りから外す' : 'をお気に入りに追加') +
          '" aria-pressed="' +
          (isFav ? 'true' : 'false') +
          '">' +
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="' +
          (isFav ? 'currentColor' : 'none') +
          '" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>' +
          '</button>' +
          '</div>' +
          '<div class="card-body">' +
          '<div class="card-status-row">' +
          '<span class="eligibility-badge ' +
          eligClass +
          '">' +
          eligIcon +
          escapeHtml(ev.badgeText) +
          '</span>' +
          genderTagHtml +
          '</div>' +
          '<h3 class="card-title">' +
          escapeHtml(c.title) +
          '</h3>' +
          '<p class="card-desc">' +
          escapeHtml(c.summary) +
          '</p>' +
          '<div class="card-meta-list">' +
          '<div class="card-meta-item"><span class="card-meta-key">参加条件</span><span class="card-meta-val tabular">' +
          escapeHtml(c.ageLabel) +
          '</span></div>' +
          '<div class="card-meta-item"><span class="card-meta-key">料金目安</span><span class="card-meta-val tabular">' +
          escapeHtml(c.feeLabel) +
          '</span></div>' +
          '<div class="card-meta-item"><span class="card-meta-key">エリア</span><span class="card-meta-val">' +
          escapeHtml(c.areaLabel) +
          '</span></div>' +
          '<div class="card-meta-item"><span class="card-meta-key">お一人参加</span><span class="card-meta-val">' +
          (c.soloRate >= 85 ? 'とても多い（目安）' : '多い（目安）') +
          '</span></div>' +
          '</div>' +
          '<div class="card-tags">' +
          tagsHtml +
          '</div>' +
          '<div class="card-actions">' +
          '<button type="button" class="btn btn-secondary" data-detail-id="' +
          escapeHtml(c.id) +
          '">詳細を見る</button>' +
          '<a href="' +
          escapeHtml(c.sourceUrl) +
          '" target="_blank" rel="noopener noreferrer" class="btn btn-primary">開催を探す ↗</a>' +
          '</div>' +
          '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  function renderFavBadge() {
    var count = Object.keys(state.favorites).length;
    var badge = document.getElementById('header-fav-count');
    var btn = document.getElementById('header-fav-btn');
    if (badge) badge.textContent = String(count);
    if (btn) {
      btn.classList.toggle('is-active', state.onlyFavorites);
      btn.setAttribute('aria-pressed', state.onlyFavorites ? 'true' : 'false');
    }
  }

  function syncControlsToState() {
    var ageInput = document.getElementById('age-input');
    if (ageInput) {
      var expected = state.age !== null ? String(state.age) : '';
      if (ageInput.value !== expected) ageInput.value = expected;
    }

    var ageChips = document.querySelectorAll('[data-quick-age]');
    for (var i = 0; i < ageChips.length; i++) {
      var chipAge = parseInt(ageChips[i].getAttribute('data-quick-age'), 10);
      var activeAge = state.age === chipAge;
      ageChips[i].classList.toggle('is-active', activeAge);
      ageChips[i].setAttribute('aria-pressed', activeAge ? 'true' : 'false');
    }

    var genderBtns = document.querySelectorAll('[data-gender]');
    for (var j = 0; j < genderBtns.length; j++) {
      var g = genderBtns[j].getAttribute('data-gender');
      var activeG = state.gender === g;
      genderBtns[j].classList.toggle('is-active', activeG);
      genderBtns[j].setAttribute('aria-pressed', activeG ? 'true' : 'false');
    }

    var areaSelect = document.getElementById('area-select');
    if (areaSelect) areaSelect.value = state.area;

    var searchInput = document.getElementById('search-input');
    if (searchInput && searchInput.value !== state.query) searchInput.value = state.query;

    var clearSearchBtn = document.getElementById('search-clear-btn');
    if (clearSearchBtn) clearSearchBtn.classList.toggle('is-hidden', !state.query);

    var sortSelect = document.getElementById('sort-select');
    if (sortSelect) sortSelect.value = state.sortBy;

    var toggleIneligible = document.getElementById('toggle-ineligible');
    if (toggleIneligible) toggleIneligible.checked = state.showIneligible;
  }

  function renderAll() {
    syncControlsToState();
    renderFavBadge();
    var evaluatedAll = getEvaluatedItems();
    renderMatchSummary(evaluatedAll);
    renderCategoryTabs(evaluatedAll);
    renderStyleChips();
    renderCards(evaluatedAll);
    saveProfile();
    syncUrl();
  }

  function renderPortals() {
    var container = document.getElementById('portals-grid');
    if (!container) return;

    container.innerHTML = DATA.PORTALS.map(function (p) {
      return (
        '<a href="' +
        escapeHtml(p.url) +
        '" target="_blank" rel="noopener noreferrer" class="portal-card">' +
        '<div class="portal-top">' +
        '<span class="portal-name">' +
        escapeHtml(p.name) +
        '</span>' +
        '<span class="portal-tag">' +
        escapeHtml(p.tag) +
        '</span>' +
        '</div>' +
        '<p class="portal-desc">' +
        escapeHtml(p.desc) +
        '</p>' +
        '<span class="portal-cta">' +
        escapeHtml(p.cta) +
        ' ↗</span>' +
        '</a>'
      );
    }).join('');
  }

  function openDetailModal(circleId) {
    var circle = DATA.CIRCLES.find(function (c) {
      return c.id === circleId;
    });
    if (!circle) return;

    var ev = evaluateEligibility(circle, state.age, state.gender);
    var isFav = !!state.favorites[circle.id];
    var modal = document.getElementById('detail-modal');
    var content = document.getElementById('detail-modal-content');
    if (!modal || !content) return;

    var eligBoxClass = ev.neutral
      ? 'modal-elig-box--neutral'
      : ev.eligible
        ? 'modal-elig-box--ok'
        : 'modal-elig-box--no';
    var eligIcon = ev.neutral ? 'ℹ' : ev.eligible ? '✓' : '✕';

    var flowHtml = circle.flow
      .map(function (step) {
        return '<li>' + escapeHtml(step) + '</li>';
      })
      .join('');

    content.innerHTML =
      '<div class="modal-hero">' +
      '<img src="' +
      escapeHtml(circle.image) +
      '" alt="' +
      escapeHtml(circle.title) +
      '" width="720" height="538">' +
      '<button type="button" class="modal-close-btn" id="detail-close-btn" aria-label="詳細を閉じる">×</button>' +
      '</div>' +
      '<div class="modal-body">' +
      '<div class="card-status-row">' +
      '<span class="card-tag">' +
      escapeHtml(CATEGORY_LABEL_MAP[circle.category] || '') +
      '</span>' +
      '<span class="card-tag">' +
      escapeHtml(circle.styleLabel) +
      '</span>' +
      '</div>' +
      '<h2 class="modal-title" id="detail-modal-title">' +
      escapeHtml(circle.title) +
      '</h2>' +
      '<div class="modal-elig-box ' +
      eligBoxClass +
      '">' +
      '<span>' +
      eligIcon +
      '</span><span>' +
      escapeHtml(ev.reason) +
      '</span>' +
      '</div>' +
      '<p class="modal-lead">' +
      escapeHtml(circle.details) +
      '</p>' +
      '<div class="detail-grid">' +
      '<div class="detail-cell"><span class="detail-cell-label">参加条件（年齢・性別）</span><span class="detail-cell-val tabular">' +
      escapeHtml(circle.ageLabel) +
      '</span></div>' +
      '<div class="detail-cell"><span class="detail-cell-label">料金目安</span><span class="detail-cell-val tabular">' +
      escapeHtml(circle.feeLabel) +
      '</span></div>' +
      '<div class="detail-cell"><span class="detail-cell-label">開催エリア</span><span class="detail-cell-val">' +
      escapeHtml(circle.areaLabel) +
      '</span></div>' +
      '<div class="detail-cell"><span class="detail-cell-label">開催スケジュール目安</span><span class="detail-cell-val">' +
      escapeHtml(circle.schedule) +
      '</span></div>' +
      '<div class="detail-cell"><span class="detail-cell-label">参加者の雰囲気</span><span class="detail-cell-val">' +
      escapeHtml(circle.atmosphere) +
      '</span></div>' +
      '<div class="detail-cell"><span class="detail-cell-label">持ち物・服装</span><span class="detail-cell-val">' +
      escapeHtml(circle.belongings) +
      '</span></div>' +
      '</div>' +
      '<div class="flow-box">' +
      '<h4>当日の流れ（目安）</h4>' +
      '<ol class="flow-list">' +
      flowHtml +
      '</ol>' +
      '</div>' +
      '<div class="modal-footer-actions">' +
      '<button type="button" class="btn btn-secondary" id="detail-fav-toggle" data-fav-id="' +
      escapeHtml(circle.id) +
      '">' +
      (isFav ? '★ お気に入り登録済' : '☆ お気に入りに保存') +
      '</button>' +
      '<a href="' +
      escapeHtml(circle.sourceUrl) +
      '" target="_blank" rel="noopener noreferrer" class="btn btn-primary">' +
      escapeHtml(circle.sourceName) +
      ' で最新日程を見る ↗</a>' +
      '</div>' +
      '</div>';

    modal.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';

    var closeBtn = document.getElementById('detail-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeDetailModal);

    var favBtn = document.getElementById('detail-fav-toggle');
    if (favBtn) {
      favBtn.addEventListener('click', function () {
        toggleFavorite(circle.id);
        var saved = !!state.favorites[circle.id];
        favBtn.textContent = saved ? '★ お気に入り登録済' : '☆ お気に入りに保存';
      });
    }
  }

  function closeDetailModal() {
    var modal = document.getElementById('detail-modal');
    if (!modal) return;
    modal.classList.add('is-hidden');
    var openAny = document.querySelector('.modal-backdrop:not(.is-hidden)');
    if (!openAny) document.body.style.overflow = '';
  }

  function toggleFavorite(circleId) {
    if (state.favorites[circleId]) {
      delete state.favorites[circleId];
      showToast('お気に入りから外しました');
    } else {
      state.favorites[circleId] = true;
      showToast('お気に入りに保存しました');
    }
    saveFavorites();
    renderAll();
  }

  function bindEvents() {
    // Age input
    var ageInput = document.getElementById('age-input');
    if (ageInput) {
      ageInput.addEventListener('input', function () {
        var raw = ageInput.value.trim();
        if (raw === '') {
          state.age = null;
        } else {
          var parsed = parseInt(raw, 10);
          if (Number.isFinite(parsed)) {
            state.age = Math.max(10, Math.min(110, parsed));
          }
        }
        renderAll();
      });
    }

    // Age stepper buttons
    var decBtn = document.getElementById('age-dec-btn');
    var incBtn = document.getElementById('age-inc-btn');
    if (decBtn) {
      decBtn.addEventListener('click', function () {
        state.age = state.age === null ? 28 : Math.max(18, state.age - 1);
        renderAll();
      });
    }
    if (incBtn) {
      incBtn.addEventListener('click', function () {
        state.age = state.age === null ? 28 : Math.min(99, state.age + 1);
        renderAll();
      });
    }

    // Quick age chips
    var ageChipWrap = document.getElementById('quick-age-chips');
    if (ageChipWrap) {
      ageChipWrap.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-quick-age]');
        if (!btn) return;
        var val = parseInt(btn.getAttribute('data-quick-age'), 10);
        state.age = state.age === val ? null : val;
        renderAll();
      });
    }

    // Gender segmented buttons
    var genderSegment = document.getElementById('gender-segment');
    if (genderSegment) {
      genderSegment.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-gender]');
        if (!btn) return;
        state.gender = btn.getAttribute('data-gender') || 'any';
        renderAll();
      });
    }

    // Area select
    var areaSelect = document.getElementById('area-select');
    if (areaSelect) {
      areaSelect.innerHTML = DATA.AREAS.map(function (a) {
        return '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.label) + '</option>';
      }).join('');
      areaSelect.addEventListener('change', function () {
        state.area = areaSelect.value;
        renderAll();
      });
    }

    // Profile reset
    var resetBtn = document.getElementById('profile-reset-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        state.age = null;
        state.gender = 'any';
        state.area = 'all';
        state.category = 'all';
        state.styles = {};
        state.query = '';
        state.showIneligible = false;
        state.onlyFavorites = false;
        renderAll();
        showToast('条件をリセットしました');
      });
    }

    // Toggle ineligible comparison
    var toggleIneligible = document.getElementById('toggle-ineligible');
    if (toggleIneligible) {
      toggleIneligible.addEventListener('change', function () {
        state.showIneligible = toggleIneligible.checked;
        renderAll();
      });
    }

    // Share current filter URL
    var shareBtn = document.getElementById('share-url-btn');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        var url = global.location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard
            .writeText(url)
            .then(function () {
              showToast('現在の検索条件URLをコピーしました');
            })
            .catch(function () {
              showToast('URLをアドレスバーからコピーできます');
            });
        } else {
          showToast('URLをアドレスバーからコピーできます');
        }
      });
    }

    // Category tabs
    var catTabs = document.getElementById('category-tabs');
    if (catTabs) {
      catTabs.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-cat]');
        if (!btn) return;
        state.category = btn.getAttribute('data-cat') || 'all';
        renderAll();
      });
    }

    // Quick style chips
    var styleWrap = document.getElementById('style-chips');
    if (styleWrap) {
      styleWrap.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-style]');
        if (!btn) return;
        var st = btn.getAttribute('data-style');
        if (!st) return;
        state.styles[st] = !state.styles[st];
        if (!state.styles[st]) delete state.styles[st];
        renderAll();
      });
    }

    // Keyword search
    var searchInput = document.getElementById('search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        state.query = searchInput.value;
        renderAll();
      });
    }

    var searchClearBtn = document.getElementById('search-clear-btn');
    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', function () {
        state.query = '';
        if (searchInput) searchInput.focus();
        renderAll();
      });
    }

    // Sort select
    var sortSelect = document.getElementById('sort-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', function () {
        state.sortBy = sortSelect.value;
        renderAll();
      });
    }

    // Header favorites toggle
    var headerFavBtn = document.getElementById('header-fav-btn');
    if (headerFavBtn) {
      headerFavBtn.addEventListener('click', function () {
        state.onlyFavorites = !state.onlyFavorites;
        renderAll();
        var catalog = document.getElementById('catalog');
        if (catalog && state.onlyFavorites) {
          catalog.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    // Card grid delegated clicks (detail & favorite)
    var grid = document.getElementById('cards-grid');
    if (grid) {
      grid.addEventListener('click', function (e) {
        var favBtn = e.target.closest('[data-fav-id]');
        if (favBtn) {
          e.preventDefault();
          toggleFavorite(favBtn.getAttribute('data-fav-id'));
          return;
        }
        var detailBtn = e.target.closest('[data-detail-id]');
        if (detailBtn) {
          e.preventDefault();
          openDetailModal(detailBtn.getAttribute('data-detail-id'));
        }
      });
    }

    // Empty state reset button
    var emptyResetBtn = document.getElementById('empty-reset-btn');
    if (emptyResetBtn) {
      emptyResetBtn.addEventListener('click', function () {
        state.category = 'all';
        state.styles = {};
        state.query = '';
        state.onlyFavorites = false;
        state.area = 'all';
        renderAll();
      });
    }

    // Detail modal backdrop + Escape close
    var detailModal = document.getElementById('detail-modal');
    if (detailModal) {
      detailModal.addEventListener('click', function (e) {
        if (e.target === detailModal) closeDetailModal();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDetailModal();
    });
  }

  function init() {
    restoreFromUrlOrStorage();
    bindEvents();
    renderPortals();
    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
