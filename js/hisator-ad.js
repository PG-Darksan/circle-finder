/* ==========================================================================
   HisatorNotebook 広告 & 利用者 ID (UID) 広告非表示モジュール
   PG-Darksan 全アプリ共通の保存キー (trivia-lab.adfree-uid.v1) と
   確認 API (https://api.hisator-notebook.com/adfree) に対応。
   ========================================================================== */
(function (global) {
  'use strict';

  var ADFREE_ENDPOINT = 'https://api.hisator-notebook.com/adfree';
  var ADFREE_STORAGE_KEY = 'trivia-lab.adfree-uid.v1';
  var AD_SCHEDULE_KEY = 'circle-finder.ad-schedule.v1';
  var REVERIFY_INTERVAL_MS = 12 * 60 * 60 * 1000;
  var OFFLINE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;
  var AD_INTERVAL_MS = 30 * 60 * 1000;
  var REQUEST_TIMEOUT_MS = 12000;
  var UID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
  var VALID_PLANS = { free: true, pro: true, max: true };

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
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      global.localStorage.removeItem(key);
    } catch (e) {
      // ignore
    }
  }

  function readRecord() {
    var raw = safeGet(ADFREE_STORAGE_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.uid === 'string' && UID_PATTERN.test(parsed.uid)) {
        return parsed;
      }
    } catch (e) {
      // ignore invalid JSON
    }
    return null;
  }

  function getLicenseStatus() {
    var rec = readRecord();
    if (!rec) {
      return { isAdFree: false, plan: 'free', uid: null, verifiedAt: null, lapsed: false };
    }
    var verifiedAt = typeof rec.verifiedAt === 'number' ? rec.verifiedAt : 0;
    var withinGrace = verifiedAt > 0 && Date.now() - verifiedAt < OFFLINE_GRACE_MS;
    var isAdFree = !rec.lapsed && withinGrace && !!VALID_PLANS[rec.plan];
    return {
      isAdFree: isAdFree,
      plan: VALID_PLANS[rec.plan] ? rec.plan : 'free',
      uid: rec.uid,
      verifiedAt: verifiedAt || null,
      lapsed: !!rec.lapsed,
    };
  }

  function lookupUid(uid) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller
      ? global.setTimeout(function () {
          controller.abort();
        }, REQUEST_TIMEOUT_MS)
      : null;

    return global
      .fetch(ADFREE_ENDPOINT + '?uid=' + encodeURIComponent(uid), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      })
      .then(function (res) {
        if (res.status === 400) return { ok: false, reason: 'format' };
        if (res.status === 429) return { ok: false, reason: 'rate-limit' };
        if (!res.ok) return { ok: false, reason: 'network' };
        return res
          .json()
          .then(function (data) {
            if (!data || typeof data.adFree !== 'boolean') return { ok: false, reason: 'network' };
            return {
              ok: true,
              adFree: data.adFree === true,
              plan: VALID_PLANS[data.plan] ? data.plan : 'free',
            };
          })
          .catch(function () {
            return { ok: false, reason: 'network' };
          });
      })
      .catch(function () {
        return { ok: false, reason: 'network' };
      })
      .finally(function () {
        if (timer !== null) global.clearTimeout(timer);
      });
  }

  function applyVisibility() {
    var status = getLicenseStatus();
    var adEls = document.querySelectorAll('[data-hisator-ad]');
    for (var i = 0; i < adEls.length; i++) {
      adEls[i].classList.toggle('is-hidden', status.isAdFree);
    }
    var footerBtn = document.getElementById('footer-adfree-btn');
    if (footerBtn) {
      footerBtn.textContent = status.isAdFree
        ? '広告非表示設定（登録済：' + status.plan.toUpperCase() + '）'
        : 'HisatorNotebook 利用者 ID で広告を非表示';
    }
    return status;
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.add('is-hidden');
    var openAny = document.querySelector('.modal-backdrop:not(.is-hidden)');
    if (!openAny) document.body.style.overflow = '';
  }

  function renderAdFreeState(msg, isError) {
    var status = getLicenseStatus();
    var uidInput = document.getElementById('adfree-uid-input');
    var clearBtn = document.getElementById('adfree-clear-btn');
    var msgBox = document.getElementById('adfree-status-msg');

    if (uidInput && !uidInput.value && status.uid) {
      uidInput.value = status.uid;
    }
    if (clearBtn) {
      clearBtn.classList.toggle('is-hidden', !status.uid);
    }
    if (msgBox) {
      if (msg) {
        msgBox.textContent = msg;
        msgBox.className = 'status-msg ' + (isError ? 'status-msg--error' : 'status-msg--ok');
        msgBox.classList.remove('is-hidden');
      } else if (status.isAdFree) {
        msgBox.textContent =
          'HisatorNotebook (' + status.plan.toUpperCase() + ') を確認済みです。広告は非表示になっています。';
        msgBox.className = 'status-msg status-msg--ok';
        msgBox.classList.remove('is-hidden');
      } else {
        msgBox.classList.add('is-hidden');
      }
    }
  }

  function markAdShown() {
    safeSet(AD_SCHEDULE_KEY, JSON.stringify({ nextShowAt: Date.now() + AD_INTERVAL_MS }));
  }

  function initHisatorAd() {
    var status = applyVisibility();

    // Background re-verification if stored UID is older than 12 hours
    var rec = readRecord();
    if (rec && (!rec.checkedAt || Date.now() - rec.checkedAt >= REVERIFY_INTERVAL_MS)) {
      lookupUid(rec.uid).then(function (result) {
        var now = Date.now();
        if (result.ok) {
          safeSet(
            ADFREE_STORAGE_KEY,
            JSON.stringify(
              result.adFree
                ? { uid: rec.uid, plan: result.plan, verifiedAt: now, checkedAt: now, lapsed: false }
                : {
                    uid: rec.uid,
                    plan: null,
                    verifiedAt: rec.verifiedAt || 0,
                    checkedAt: now,
                    lapsed: true,
                  }
            )
          );
          applyVisibility();
        }
      });
    }

    // Header PR button opens HisatorNotebook modal
    var headerAdBtn = document.getElementById('header-ad-btn');
    if (headerAdBtn) {
      headerAdBtn.addEventListener('click', function () {
        markAdShown();
        openModal('hisator-ad-modal');
      });
    }

    // Close HisatorNotebook PR modal
    var adCloseBtns = document.querySelectorAll('[data-close-hisator-ad]');
    for (var i = 0; i < adCloseBtns.length; i++) {
      adCloseBtns[i].addEventListener('click', function () {
        closeModal('hisator-ad-modal');
      });
    }

    var adBackdrop = document.getElementById('hisator-ad-modal');
    if (adBackdrop) {
      adBackdrop.addEventListener('click', function (e) {
        if (e.target === adBackdrop) closeModal('hisator-ad-modal');
      });
    }

    // Open Ad-Free UID modal triggers
    var adFreeTriggers = document.querySelectorAll('[data-open-adfree]');
    for (var j = 0; j < adFreeTriggers.length; j++) {
      adFreeTriggers[j].addEventListener('click', function () {
        closeModal('hisator-ad-modal');
        renderAdFreeState(null, false);
        openModal('adfree-modal');
      });
    }

    var adFreeCloseBtns = document.querySelectorAll('[data-close-adfree]');
    for (var k = 0; k < adFreeCloseBtns.length; k++) {
      adFreeCloseBtns[k].addEventListener('click', function () {
        closeModal('adfree-modal');
      });
    }

    var adFreeBackdrop = document.getElementById('adfree-modal');
    if (adFreeBackdrop) {
      adFreeBackdrop.addEventListener('click', function (e) {
        if (e.target === adFreeBackdrop) closeModal('adfree-modal');
      });
    }

    // Ad-Free UID submit
    var adFreeForm = document.getElementById('adfree-form');
    if (adFreeForm) {
      adFreeForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = document.getElementById('adfree-uid-input');
        var submitBtn = document.getElementById('adfree-submit-btn');
        var uid = input ? input.value.trim() : '';

        if (!uid) {
          renderAdFreeState('利用者 ID (UID) を入力してください。', true);
          return;
        }
        if (!UID_PATTERN.test(uid)) {
          renderAdFreeState('UID の形式が正しくありません（英数字と . _ - のみ使用できます）。', true);
          return;
        }

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = '確認中...';
        }

        lookupUid(uid).then(function (result) {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = '確認して保存';
          }
          if (!result.ok) {
            var map = {
              format: 'UID の形式が正しくありません。',
              'rate-limit': '短時間に確認が集中しました。少し時間を置いて再度お試しください。',
              network: '確認サーバーに接続できませんでした。時間をおいて再試行してください。',
            };
            renderAdFreeState(map[result.reason] || map.network, true);
            return;
          }
          if (!result.adFree) {
            renderAdFreeState('この UID は HisatorNotebook のログイン済みアカウントとして確認できませんでした。', true);
            return;
          }
          var now = Date.now();
          safeSet(
            ADFREE_STORAGE_KEY,
            JSON.stringify({ uid: uid, plan: result.plan, verifiedAt: now, checkedAt: now, lapsed: false })
          );
          applyVisibility();
          renderAdFreeState(
            'HisatorNotebook (' + result.plan.toUpperCase() + ') を確認しました。広告は非表示になります。',
            false
          );
        });
      });
    }

    // Clear saved UID
    var clearBtn = document.getElementById('adfree-clear-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        safeRemove(ADFREE_STORAGE_KEY);
        var input = document.getElementById('adfree-uid-input');
        if (input) input.value = '';
        applyVisibility();
        renderAdFreeState('登録済みの UID を解除しました。', false);
      });
    }

    // ?previewAd=1 support (same convention as PG-Darksan/matching)
    try {
      var params = new URLSearchParams(global.location.search);
      if (params.get('previewAd') === '1' && !status.isAdFree) {
        openModal('hisator-ad-modal');
      }
    } catch (e) {
      // ignore
    }

    // Escape key closes ad modals
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeModal('hisator-ad-modal');
        closeModal('adfree-modal');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHisatorAd);
  } else {
    initHisatorAd();
  }
})(window);
