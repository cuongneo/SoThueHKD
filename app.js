/* TaxNeo v1.0.0 — Giao diện & Điều phối cục bộ 100% Local-First Offline PWA
 * Toàn bộ dữ liệu sao kê lưu trong IndexedDB (fallback localStorage).
 * KHÔNG gửi 1 byte dữ liệu tài chính nào lên máy chủ.
 */
(function () {
  'use strict';

  var Engine = window.TaxNeoEngine;
  var Parser = window.TaxNeoParser;
  var License = window.TaxNeoLicense;

  var STORAGE_KEY = 'taxneo_state_v1';
  var THEME_KEY = 'taxneo_theme_v1';
  var PRO_KEY = 'taxneo_pro_license_v1';
  var IDB_NAME = 'taxneo_db_v1';
  var IDB_STORE = 'statements';
  var FREE_ROW_LIMIT = 50;
  var PRO_PROFILE_LIMIT = 3;
  var PAGE_SIZE = 50;

  var state = {
    activeProfileId: 'hkd_default',
    profiles: [],
    proInfo: null, // { code, payload }
    txSource: 'Chưa nạp file',
    transactions: [], // của hộ đang chọn
    txTruncatedFrom: 0, // >0 nếu file vượt giới hạn bản miễn phí
    txPage: 1,
    activeTab: 'calc',
    txSearch: '',
    txQuarterFilter: 'all',
    txStatusFilter: 'all',
  };

  var _dbPromise = null;
  var _toastTimer = null;

  /* ---------- Tiện ích an toàn ---------- */
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 3200);
  }

  function isPro() {
    return Boolean(
      state.proInfo &&
        state.proInfo.payload &&
        (state.proInfo.payload.plan === 'PRO' || state.proInfo.payload.plan === 'AGENCY')
    );
  }

  function isAgency() {
    return Boolean(state.proInfo && state.proInfo.payload && state.proInfo.payload.plan === 'AGENCY');
  }

  function parseMoneyInput(val) {
    var n = Parser.parseVietnameseAmount(val);
    return isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  function formatInputMoney(num) {
    var n = Math.round(Number(num) || 0);
    if (n <= 0) return '';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  /* ---------- Hồ sơ mặc định & dữ liệu ---------- */
  function createDefaultProfile(id, name) {
    return {
      id: id || 'hkd_' + Date.now().toString(36),
      name: name || 'Hộ kinh doanh của tôi',
      taxCode: '',
      address: '',
      year: '2026',
      sectorId: 'phan_phoi',
      customVatRate: null,
      customTncnRate: null,
      threshold: Engine.DEFAULT_THRESHOLD,
      tncnBaseMode: 'excess',
      vatBaseMode: 'full',
      platformWithheld: false,
      revenueStore: 0,
      revenueBank: 0,
      revenueCash: 0,
      revenuePlatform: 0,
      validCost: 0,
      incomeTaxRate: Engine.DEFAULT_INCOME_TAX_RATE,
      txSource: 'Chưa nạp file',
      quarters: [
        { bankRevenue: 0, cashRevenue: 0, platformRevenue: 0, invoiceIssued: 0 },
        { bankRevenue: 0, cashRevenue: 0, platformRevenue: 0, invoiceIssued: 0 },
        { bankRevenue: 0, cashRevenue: 0, platformRevenue: 0, invoiceIssued: 0 },
        { bankRevenue: 0, cashRevenue: 0, platformRevenue: 0, invoiceIssued: 0 },
      ],
    };
  }

  function getActiveProfile() {
    for (var i = 0; i < state.profiles.length; i++) {
      if (state.profiles[i].id === state.activeProfileId) return state.profiles[i];
    }
    return state.profiles[0];
  }

  /* ---------- Lưu trữ cục bộ (localStorage + IndexedDB) ---------- */
  function saveStateMeta() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          activeProfileId: state.activeProfileId,
          profiles: state.profiles,
        })
      );
    } catch (err) {
      showToast('Bộ nhớ trình duyệt gần đầy, hãy sao lưu file .json.');
    }
  }

  function loadStateMeta() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          state.profiles = parsed.profiles;
          state.activeProfileId = parsed.activeProfileId || parsed.profiles[0].id;
          return;
        }
      }
    } catch (err) {
      // ignore corrupted storage
    }
    var def = createDefaultProfile('hkd_default', 'Cửa hàng của tôi');
    state.profiles = [def];
    state.activeProfileId = def.id;
  }

  function openDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) {
        reject(new Error('No IndexedDB'));
        return;
      }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IDB error')); };
    });
    return _dbPromise;
  }

  function saveTransactions(profileId, txList, sourceLabel) {
    var profile = getActiveProfile();
    if (profile && profile.id === profileId) {
      profile.txSource = sourceLabel || state.txSource;
      saveStateMeta();
    }
    var payload = { source: sourceLabel || state.txSource, rows: txList };
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(payload, profileId);
          tx.oncomplete = resolve;
          tx.onerror = function () { reject(tx.error); };
        });
      })
      .catch(function () {
        try {
          localStorage.setItem('taxneo_tx_' + profileId, JSON.stringify(payload));
        } catch (err) {
          showToast('Trình duyệt hạn chế bộ nhớ cục bộ; dữ liệu chỉ giữ trong phiên này.');
        }
      });
  }

  function loadTransactions(profileId) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve) {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).get(profileId);
          req.onsuccess = function () {
            resolve(req.result || { source: 'Chưa nạp file', rows: [] });
          };
          req.onerror = function () {
            resolve({ source: 'Chưa nạp file', rows: [] });
          };
        });
      })
      .catch(function () {
        try {
          var raw = localStorage.getItem('taxneo_tx_' + profileId);
          return raw ? JSON.parse(raw) : { source: 'Chưa nạp file', rows: [] };
        } catch (err) {
          return { source: 'Chưa nạp file', rows: [] };
        }
      });
  }

  function deleteTransactions(profileId) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve) {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(profileId);
          tx.oncomplete = resolve;
          tx.onerror = resolve;
        });
      })
      .catch(function () {
        try {
          localStorage.removeItem('taxneo_tx_' + profileId);
        } catch (err) {
          // ignore
        }
      });
  }

  /* ---------- Giao diện Sáng / Tối ---------- */
  function applyTheme(theme) {
    var t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    var btn = $('btnThemeToggle');
    if (btn) btn.textContent = t === 'dark' ? '☀️' : '🌙';
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch (err) {
      // ignore
    }
  }

  /* ---------- Điều hướng Tab & Modal ---------- */
  function switchTab(tabId) {
    state.activeTab = tabId;
    var btns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < btns.length; i++) {
      var active = btns[i].getAttribute('data-tab') === tabId;
      btns[i].classList.toggle('active', active);
      btns[i].setAttribute('aria-selected', active ? 'true' : 'false');
    }
    var panels = document.querySelectorAll('.tab-panel');
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle('active', panels[j].id === 'tab-' + tabId);
    }
  }

  function buildProOrderMessage(name, tier) {
    var cleanName = String(name || '').trim() || (tier === 'AGENCY' ? 'Kế toán dịch vụ của tôi' : 'Hộ kinh doanh của tôi');
    if (tier === 'AGENCY') {
      return 'Đăng ký TaxNeo Đại Lý / Kế Toán Pro Trọn Đời (990.000đ — Không giới hạn HKD) — Đơn vị/Kế toán: ' + cleanName;
    }
    return 'Đăng ký TaxNeo Hộ KD Pro Trọn Đời (199.000đ) — Tên HKD: ' + cleanName;
  }

  function getSelectedOrderTier() {
    var sel = $('proOrderTierSelect');
    return sel && sel.value === 'AGENCY' ? 'AGENCY' : 'PRO';
  }

  function updateProOrderPreview() {
    var nameInput = $('proOrderBizName');
    var msgBox = $('proOrderMessage');
    if (msgBox) {
      msgBox.value = buildProOrderMessage(nameInput ? nameInput.value : '', getSelectedOrderTier());
    }
  }

  function syncProOrderForm(presetTier) {
    var tierSel = $('proOrderTierSelect');
    if (tierSel && (presetTier === 'PRO' || presetTier === 'AGENCY')) {
      tierSel.value = presetTier;
    }
    var nameInput = $('proOrderBizName');
    var p = getActiveProfile();
    if (nameInput) {
      nameInput.value = p && p.name ? p.name : '';
    }
    var copyFb = $('proOrderCopyFeedback');
    if (copyFb) {
      copyFb.textContent = '';
      copyFb.className = 'field-hint pro-copy-feedback';
    }
    updateProOrderPreview();
  }

  function copyProOrderMessage() {
    var msgBox = $('proOrderMessage');
    var copyFb = $('proOrderCopyFeedback');
    var nameInput = $('proOrderBizName');
    var text = buildProOrderMessage(nameInput ? nameInput.value : (msgBox ? msgBox.value : ''), getSelectedOrderTier());
    if (msgBox) msgBox.value = text;

    function markCopied() {
      if (copyFb) {
        copyFb.textContent = 'Đã sao chép! Hãy dán gửi qua Messenger bên dưới';
        copyFb.className = 'field-hint pro-copy-feedback is-ok';
      }
      showToast('Đã sao chép! Hãy dán gửi qua Messenger bên dưới.');
    }

    function fallbackCopy() {
      try {
        if (msgBox) {
          msgBox.focus();
          msgBox.select();
          msgBox.setSelectionRange(0, msgBox.value.length);
          var ok = document.execCommand && document.execCommand('copy');
          if (ok) {
            markCopied();
            return;
          }
        }
      } catch (err) {
        // ignore fallback errors
      }
      if (copyFb) {
        copyFb.textContent = 'Không tự sao chép được — hãy bấm giữ ô nội dung phía trên để copy.';
        copyFb.className = 'field-hint pro-copy-feedback is-warn';
      }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function openModal(id, presetTier) {
    if (id === 'proModal') syncProOrderForm(presetTier);
    var m = $(id);
    if (m) m.classList.add('open');
  }

  function closeModal(id) {
    var m = $(id);
    if (m) m.classList.remove('open');
  }

  /* ---------- Bản quyền Pro Offline ---------- */
  function updateProUi() {
    var btn = $('btnOpenPro');
    var activeBox = $('proActiveBox');
    var activeInfo = $('proActiveInfo');
    var freeNotice = $('freeLimitNotice');

    if (isPro()) {
      if (btn) {
        btn.className = 'badge-pro-active';
        btn.textContent = isAgency() ? '🏆 ĐẠI LÝ PRO' : '👑 PRO Đã kích hoạt';
      }
      if (activeBox) activeBox.hidden = false;
      if (activeInfo) {
        var p = state.proInfo.payload;
        var tierLabel = p.plan === 'AGENCY' ? 'Gói Đại Lý / Kế Toán (Không giới hạn HKD)' : 'Gói Hộ KD Pro (Tối đa 3 cửa hàng)';
        activeInfo.textContent = tierLabel + ' · Chủ sở hữu: ' + (p.name || 'Khách hàng Pro') + ' · Mã đơn: ' + (p.tid || '—') + ' · Thời hạn: ' + (p.exp === 'LIFETIME' ? 'Trọn đời' : p.exp);
      }
      if (freeNotice) {
        freeNotice.className = 'pill ok';
        freeNotice.textContent = 'Bản Pro: Không giới hạn dòng sao kê';
      }
      state.txTruncatedFrom = 0;
      $('statementLimitBanner').hidden = true;
    } else {
      if (btn) {
        btn.className = 'btn btn-gold btn-sm';
        btn.textContent = '⭐ Pro 199k';
      }
      if (activeBox) activeBox.hidden = true;
      if (freeNotice) {
        freeNotice.className = 'pill info';
        freeNotice.textContent = 'Bản Miễn phí: đọc tối đa 50 dòng/lần';
      }
    }
  }

  function loadStoredLicense() {
    try {
      var code = localStorage.getItem(PRO_KEY);
      if (!code || !License) return Promise.resolve();
      return License.verifyLicense(code).then(function (res) {
        if (res.ok) {
          state.proInfo = { code: res.code, payload: res.payload };
        } else {
          state.proInfo = null;
          localStorage.removeItem(PRO_KEY);
        }
        updateProUi();
      });
    } catch (err) {
      return Promise.resolve();
    }
  }

  /* ---------- Render dropdown ngành & hộ KD ---------- */
  function initSectorSelect() {
    var sel = $('sectorSelect');
    if (!sel) return;
    sel.innerHTML = Engine.BUSINESS_SECTORS.map(function (s) {
      return '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(s.code + '. ' + s.name + ' (GTGT ' + s.vatRate + '% + TNCN ' + s.tncnRate + '%)') + '</option>';
    }).join('');
  }

  function renderProfileSelect() {
    var sel = $('profileSelect');
    if (!sel) return;
    sel.innerHTML = state.profiles
      .map(function (p) {
        var selected = p.id === state.activeProfileId ? ' selected' : '';
        return '<option value="' + escapeHtml(p.id) + '"' + selected + '>' + escapeHtml(p.name) + '</option>';
      })
      .join('');
  }

  function syncInputsFromProfile() {
    var p = getActiveProfile();
    if (!p) return;
    $('sectorSelect').value = p.sectorId || 'phan_phoi';
    var sec = Engine.getSector(p.sectorId);
    $('sectorHint').textContent = 'Ví dụ: ' + sec.examples + ' ' + sec.note;
    $('inputVatRate').value = p.customVatRate !== null && p.customVatRate !== undefined ? p.customVatRate : sec.vatRate;
    $('inputTncnRate').value = p.customTncnRate !== null && p.customTncnRate !== undefined ? p.customTncnRate : sec.tncnRate;
    $('thresholdSelect').value = String(p.threshold || Engine.DEFAULT_THRESHOLD);
    $('tncnBaseMode').value = p.tncnBaseMode || 'excess';
    $('vatBaseMode').value = p.vatBaseMode || 'full';
    $('chkPlatformWithheld').checked = Boolean(p.platformWithheld);

    $('revStore').value = formatInputMoney(p.revenueStore);
    $('revBank').value = formatInputMoney(p.revenueBank);
    $('revCash').value = formatInputMoney(p.revenueCash);
    $('revPlatform').value = formatInputMoney(p.revenuePlatform);

    $('inputValidCost').value = formatInputMoney(p.validCost);
    $('incomeTaxRate').value = String(p.incomeTaxRate || Engine.DEFAULT_INCOME_TAX_RATE);
    if ($('quickYearSelect')) $('quickYearSelect').value = p.year === '2027' ? '2027' : '2026';

    renderQuarterTable();
    recalculateAll();
  }

  /* ---------- Tính toán & cập nhật toàn bộ KPI + Tab 1 + Tab 2 + Tab 4 ---------- */
  function getTaxInputFromProfile(p) {
    return {
      sectorId: p.sectorId,
      customVatRate: p.customVatRate,
      customTncnRate: p.customTncnRate,
      threshold: p.threshold,
      tncnBaseMode: p.tncnBaseMode,
      vatBaseMode: p.vatBaseMode,
      platformWithheld: p.platformWithheld,
      revenueStore: p.revenueStore,
      revenueBank: p.revenueBank,
      revenueCash: p.revenueCash,
      revenuePlatform: p.revenuePlatform,
      validCost: p.validCost,
      incomeTaxRate: p.incomeTaxRate,
    };
  }

  function recalculateAll() {
    var p = getActiveProfile();
    if (!p) return;
    var input = getTaxInputFromProfile(p);
    var tax = Engine.calculateAnnualTax(input);
    var cmp = Engine.compareTncn2027(input);

    // KPI 1: Doanh thu & thanh tiến độ
    $('kpiTotalRevenue').textContent = Engine.formatVnd(tax.totalRevenue);
    var bar = $('kpiThresholdBar');
    var barWidth = Math.min(100, tax.progressPct);
    bar.style.width = barWidth + '%';
    bar.className = 'progress-fill' + (tax.totalRevenue > tax.threshold ? ' danger' : tax.progressPct >= 85 ? ' warn' : '');
    $('kpiThresholdMeta').textContent =
      tax.progressPct.toFixed(1).replace('.', ',') + '% so với ngưỡng ' + Engine.formatCompactVnd(tax.threshold) + '/năm';

    // KPI 2: Thuế còn nộp
    $('kpiTotalTax').textContent = Engine.formatVnd(tax.totalPayableTax);
    $('kpiTaxMeta').textContent = tax.isExempt
      ? 'Miễn thuế GTGT & TNCN · Lưu sổ ' + tax.ledgerForm
      : 'GTGT ' + Engine.formatCompactVnd(tax.payableVat) + ' + TNCN ' + Engine.formatCompactVnd(tax.payableTncn) + ' · Sổ ' + tax.ledgerForm;

    // Tab 1 Status & Chi tiết
    var sBox = $('taxStatusBox');
    sBox.className = 'status-box ' + (tax.statusCode === 'exempt' ? 'ok' : tax.statusCode === 'near' ? 'warn' : 'danger');
    $('taxStatusTitle').textContent = tax.statusTitle;
    $('taxStatusAdvice').textContent = tax.statusAdvice;

    $('resTotalRev').textContent = Engine.formatVnd(tax.totalRevenue);
    $('resExcessRev').textContent = Engine.formatVnd(tax.excessRevenue);
    $('resLedgerForm').textContent = tax.ledgerForm;
    $('resGrossVat').textContent = Engine.formatVnd(tax.grossVat) + ' (' + tax.vatRate + '%)';
    $('resGrossTncn').textContent = Engine.formatVnd(tax.grossTncn) + ' (' + tax.tncnRate + '%)';
    $('rowPlatformWithheld').hidden = !(tax.platformWithheld && tax.totalPlatformWithheld > 0);
    $('resWithheld').textContent = '− ' + Engine.formatVnd(tax.totalPlatformWithheld);
    $('resPayable').textContent = Engine.formatVnd(tax.totalPayableTax);
    $('resEffectiveRate').textContent = tax.effectiveRate.toFixed(2).replace('.', ',') + '%';

    // Tab 2 So sánh 2027
    $('cmpMethod1Amt').textContent = Engine.formatVnd(cmp.method1Tncn);
    $('cmpMethod1Detail').textContent = 'Tổng GTGT + TNCN: ' + Engine.formatVnd(cmp.totalMethod1WithVat) + ' · Không cần giải trình hóa đơn đầu vào.';
    $('cmpMethod2Amt').textContent = Engine.formatVnd(cmp.method2Tncn);
    $('cmpMethod2Detail').textContent =
      'Lợi nhuận chịu thuế: ' + Engine.formatVnd(cmp.profit) + ' × ' + cmp.incomeTaxRate + '% (Tổng kèm GTGT: ' + Engine.formatVnd(cmp.totalMethod2WithVat) + ')';

    var c1 = $('cardMethod1');
    var c2 = $('cardMethod2');
    c1.classList.toggle('winner', cmp.recommended === 'revenue');
    c2.classList.toggle('winner', cmp.recommended === 'income');
    $('tagMethod1').textContent = cmp.recommended === 'revenue' ? '✓ Nên chọn · Cách 1' : 'Cách 1 · Đơn giản';
    $('tagMethod2').textContent = cmp.recommended === 'income' ? '✓ Nên chọn · Cách 2' : 'Cách 2 · Trừ chi phí';

    var adviceBox = $('compareAdviceBox');
    adviceBox.className = 'status-box ' + (cmp.recommended === 'income' ? 'ok' : cmp.recommended === 'revenue' ? 'info' : 'warn');
    $('compareAdviceTitle').textContent =
      cmp.recommended === 'income'
        ? 'Khuyên dùng: Cách 2 (Lợi nhuận thực tế)'
        : cmp.recommended === 'revenue'
        ? 'Khuyên dùng: Cách 1 (% Doanh thu)'
        : cmp.recommended === 'exempt'
        ? 'Đang thuộc ngưỡng miễn thuế (0 ₫)'
        : 'Hai cách tính tương đương nhau';
    $('compareAdviceText').textContent = cmp.summary + (cmp.aboveBracket ? ' (Lưu ý: Doanh thu vượt 10 tỷ/năm — nên tham vấn trực tiếp cơ quan Thuế về chế độ kế toán đầy đủ.)' : '');

    var maxBar = Math.max(cmp.method1Tncn, cmp.method2Tncn, 1);
    $('barLabel1').textContent = Engine.formatVnd(cmp.method1Tncn);
    $('barLabel2').textContent = Engine.formatVnd(cmp.method2Tncn);
    $('barFill1').style.width = (cmp.method1Tncn / maxBar) * 100 + '%';
    $('barFill2').style.width = (cmp.method2Tncn / maxBar) * 100 + '%';

    $('cmpDiff').textContent = Engine.formatVnd(Math.abs(cmp.savingWithMethod2));
    $('cmpDiffSub').textContent =
      cmp.savingWithMethod2 > 0
        ? 'Cách 2 tiết kiệm hơn mỗi năm'
        : cmp.savingWithMethod2 < 0
        ? 'Cách 1 tiết kiệm hơn mỗi năm'
        : 'Hai cách bằng nhau';
    $('cmpBreakeven').textContent = Engine.formatVnd(cmp.breakevenCost);
    $('cmpNeedMore').textContent = Engine.formatVnd(cmp.additionalCostNeeded);
    $('cmpNeedMoreSub').textContent =
      cmp.additionalCostNeeded > 0
        ? 'Cần thêm hóa đơn hợp lệ để Cách 2 rẻ hơn Cách 1'
        : cmp.annual.isExempt
        ? 'Chưa phát sinh thuế TNCN'
        : 'Đã đủ hóa đơn đầu vào để hưởng lợi ở Cách 2';

    updateQuarterEvaluations(tax);
    return { tax: tax, cmp: cmp };
  }

  /* ---------- Bảng đối chiếu 4 Quý ---------- */
  function renderQuarterTable() {
    var p = getActiveProfile();
    if (!p) return;
    var tbody = $('quarterTableBody');
    var rowsHtml = '';
    for (var i = 0; i < 4; i++) {
      var q = p.quarters[i] || { bankRevenue: 0, cashRevenue: 0, platformRevenue: 0, invoiceIssued: 0 };
      rowsHtml +=
        '<tr data-q="' + i + '">' +
        '<td><strong>Quý ' + (i + 1) + '</strong></td>' +
        '<td class="num-col"><input type="text" inputmode="numeric" class="q-input" data-q="' + i + '" data-field="bankRevenue" value="' + escapeHtml(formatInputMoney(q.bankRevenue)) + '" placeholder="0"></td>' +
        '<td class="num-col"><input type="text" inputmode="numeric" class="q-input" data-q="' + i + '" data-field="cashRevenue" value="' + escapeHtml(formatInputMoney(q.cashRevenue)) + '" placeholder="0"></td>' +
        '<td class="num-col"><input type="text" inputmode="numeric" class="q-input" data-q="' + i + '" data-field="platformRevenue" value="' + escapeHtml(formatInputMoney(q.platformRevenue)) + '" placeholder="0"></td>' +
        '<td class="num-col"><strong id="qActual_' + i + '">0 ₫</strong></td>' +
        '<td class="num-col"><input type="text" inputmode="numeric" class="q-input" data-q="' + i + '" data-field="invoiceIssued" value="' + escapeHtml(formatInputMoney(q.invoiceIssued)) + '" placeholder="0"></td>' +
        '<td class="num-col"><strong id="qDiff_' + i + '">0 ₫</strong></td>' +
        '<td><span id="qBadge_' + i + '" class="light-badge empty"><span class="light-dot"></span>Chưa có số liệu</span></td>' +
        '</tr>';
    }
    tbody.innerHTML = rowsHtml;

    var inputs = tbody.querySelectorAll('.q-input');
    for (var j = 0; j < inputs.length; j++) {
      inputs[j].addEventListener('input', onQuarterInput);
      inputs[j].addEventListener('blur', onQuarterBlur);
    }
  }

  function onQuarterInput(e) {
    var p = getActiveProfile();
    var idx = Number(e.target.getAttribute('data-q'));
    var field = e.target.getAttribute('data-field');
    if (!p || !p.quarters[idx]) return;
    p.quarters[idx][field] = parseMoneyInput(e.target.value);
    saveStateMeta();
    var tax = Engine.calculateAnnualTax(getTaxInputFromProfile(p));
    updateQuarterEvaluations(tax);
  }

  function onQuarterBlur(e) {
    var p = getActiveProfile();
    var idx = Number(e.target.getAttribute('data-q'));
    var field = e.target.getAttribute('data-field');
    if (p && p.quarters[idx]) {
      e.target.value = formatInputMoney(p.quarters[idx][field]);
    }
  }

  function updateQuarterEvaluations(tax) {
    var p = getActiveProfile();
    if (!p) return;
    var sumActual = 0;
    var sumInvoice = 0;
    var annualFromQuarters = 0;
    for (var a = 0; a < 4; a++) {
      var qa = p.quarters[a] || {};
      annualFromQuarters += (qa.bankRevenue || 0) + (qa.cashRevenue || 0) + (qa.platformRevenue || 0);
    }
    var refAnnual = Math.max(tax.totalRevenue, annualFromQuarters);
    var hasDanger = false;
    var hasWarn = false;

    for (var i = 0; i < 4; i++) {
      var rec = Engine.reconcileQuarter({
        bankRevenue: (p.quarters[i] && p.quarters[i].bankRevenue) || 0,
        cashRevenue: (p.quarters[i] && p.quarters[i].cashRevenue) || 0,
        platformRevenue: (p.quarters[i] && p.quarters[i].platformRevenue) || 0,
        invoiceIssued: (p.quarters[i] && p.quarters[i].invoiceIssued) || 0,
        threshold: tax.threshold,
        annualTotal: refAnnual,
      });
      sumActual += rec.actualTotal;
      sumInvoice += rec.invoiceIssued;
      if (rec.level === 'danger') hasDanger = true;
      if (rec.level === 'warn') hasWarn = true;

      var actEl = $('qActual_' + i);
      var diffEl = $('qDiff_' + i);
      var badgeEl = $('qBadge_' + i);
      if (actEl) actEl.textContent = Engine.formatVnd(rec.actualTotal);
      if (diffEl) {
        diffEl.textContent = (rec.diff > 0 ? '+' : '') + Engine.formatVnd(rec.diff);
        diffEl.style.color = rec.level === 'danger' ? 'var(--red)' : rec.level === 'warn' ? 'var(--amber)' : '';
      }
      if (badgeEl) {
        badgeEl.className = 'light-badge ' + rec.level;
        badgeEl.title = rec.message;
        badgeEl.innerHTML = '<span class="light-dot"></span>' + escapeHtml(rec.badge);
      }
    }

    var totalDiff = sumActual - sumInvoice;
    var box = $('reconcileSummaryBox');
    var titleEl = $('reconcileSummaryTitle');
    var textEl = $('reconcileSummaryText');
    var kpiDiffVal = $('kpiDiffValue');
    var kpiDiffMeta = $('kpiDiffMeta');

    kpiDiffVal.textContent = (totalDiff > 0 ? '+' : '') + Engine.formatVnd(totalDiff);
    if (sumActual === 0 && sumInvoice === 0) {
      box.className = 'status-box info';
      titleEl.textContent = 'Chưa có số liệu đối chiếu hóa đơn theo quý';
      textEl.textContent = 'Nhập tiền thực thu & HĐĐT đã xuất của từng quý, hoặc bấm "Đưa tổng thực thu sang Đối chiếu Quý" từ Tab 3.';
      kpiDiffMeta.textContent = 'Chưa có số liệu đối chiếu hóa đơn theo quý';
      kpiDiffVal.style.color = '';
    } else if (hasDanger) {
      box.className = 'status-box danger';
      titleEl.textContent = '🔴 Cảnh báo đỏ: Vượt ngưỡng hoặc lệch lớn hóa đơn điện tử';
      textEl.textContent = 'Tổng thực thu 4 quý: ' + Engine.formatVnd(sumActual) + ' · HĐĐT đã xuất: ' + Engine.formatVnd(sumInvoice) + ' · Chênh lệch: ' + Engine.formatVnd(totalDiff) + '. Cần rà soát bổ sung HĐĐT ngay.';
      kpiDiffMeta.textContent = '🔴 Cần rà soát ngay — Tổng thực thu ' + Engine.formatCompactVnd(sumActual);
      kpiDiffVal.style.color = 'var(--red)';
    } else if (hasWarn) {
      box.className = 'status-box warn';
      titleEl.textContent = '🟡 Lưu ý: Có quý chưa khớp hóa đơn điện tử';
      textEl.textContent = 'Tổng thực thu 4 quý: ' + Engine.formatVnd(sumActual) + ' · HĐĐT đã xuất: ' + Engine.formatVnd(sumInvoice) + ' · Chênh lệch: ' + Engine.formatVnd(totalDiff) + '. Kiểm tra các quý báo vàng.';
      kpiDiffMeta.textContent = '🟡 Có quý lệch — Kiểm tra Tab Đối chiếu';
      kpiDiffVal.style.color = 'var(--amber)';
    } else {
      box.className = 'status-box ok';
      titleEl.textContent = '🟢 Khớp số liệu: Hóa đơn đã xuất khớp tiền thực thu';
      textEl.textContent = 'Tổng thực thu 4 quý: ' + Engine.formatVnd(sumActual) + ' · HĐĐT đã xuất: ' + Engine.formatVnd(sumInvoice) + '. Đủ cơ sở lưu sổ ' + tax.ledgerForm + '.';
      kpiDiffMeta.textContent = '🟢 Khớp hoàn toàn — Đủ lưu sổ ' + tax.ledgerForm;
      kpiDiffVal.style.color = 'var(--green)';
    }
  }

  /* ---------- Bảng sao kê giao dịch ---------- */
  function getFilteredTransactions() {
    var q = state.txQuarterFilter;
    var st = state.txStatusFilter;
    var kw = Parser.removeDiacritics(state.txSearch || '').trim();
    return state.transactions.filter(function (row) {
      if (q !== 'all' && String(row.quarter) !== q) return false;
      if (st === 'included' && row.excluded) return false;
      if (st === 'excluded' && !row.excluded) return false;
      if (kw) {
        var hay = Parser.removeDiacritics((row.description || '') + ' ' + (row.ref || '') + ' ' + (row.source || ''));
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });
  }

  function renderTransactionsTable() {
    $('txSourceLabel').textContent = state.txSource || 'Chưa nạp file';
    var includedSum = 0;
    var excludedSum = 0;
    var includedCnt = 0;
    var excludedCnt = 0;
    for (var i = 0; i < state.transactions.length; i++) {
      if (state.transactions[i].excluded) {
        excludedCnt++;
        excludedSum += state.transactions[i].amount;
      } else {
        includedCnt++;
        includedSum += state.transactions[i].amount;
      }
    }

    $('txIncludedBadge').textContent = 'Tính DT: ' + Engine.formatVnd(includedSum);
    $('txExcludedBadge').textContent = 'Loại trừ: ' + Engine.formatVnd(excludedSum);
    $('txSummaryText').textContent =
      state.transactions.length > 0
        ? state.transactions.length + ' dòng tiền vào (' + includedCnt + ' tính doanh thu, ' + excludedCnt + ' gợi ý loại trừ).'
        : 'Chưa có giao dịch nào.';

    var banner = $('statementLimitBanner');
    if (state.txTruncatedFrom > 0 && !isPro()) {
      banner.hidden = false;
      $('statementLimitText').textContent =
        'File có ' + state.txTruncatedFrom + ' giao dịch tiền vào. Bản Miễn phí giữ 50 dòng đầu. Nâng cấp Pro Trọn Đời (199.000đ mua đứt 1 lần) để đọc không giới hạn toàn bộ file.';
    } else {
      banner.hidden = true;
    }

    var tbody = $('txTableBody');
    var filtered = getFilteredTransactions();
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 22px;">Không có giao dịch phù hợp bộ lọc.</td></tr>';
      $('txPagination').hidden = true;
      return;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.txPage > totalPages) state.txPage = totalPages;
    var start = (state.txPage - 1) * PAGE_SIZE;
    var slice = filtered.slice(start, start + PAGE_SIZE);

    tbody.innerHTML = slice
      .map(function (row) {
        var qNum = Number(row.quarter);
        var qLabel = qNum >= 1 && qNum <= 4 ? 'Q' + qNum : '—';
        var exclPill = row.excluded
          ? '<span class="pill warn">' + escapeHtml(row.excludeReason || 'Loại trừ tay') + '</span>'
          : row.isPlatform
          ? '<span class="pill info">Sàn TMĐT</span>'
          : '<span class="pill ok">Doanh thu</span>';
        return (
          '<tr class="' + (row.excluded ? 'excluded-row' : '') + '">' +
          '<td><input type="checkbox" class="tx-toggle" data-id="' + escapeHtml(row.id) + '" ' + (row.excluded ? '' : 'checked') + ' aria-label="Tính vào doanh thu" style="width:19px;height:19px;accent-color:var(--primary);"></td>' +
          '<td style="white-space:nowrap;">' + escapeHtml(row.dateDisplay || '—') + '</td>' +
          '<td>' + escapeHtml(qLabel) + '</td>' +
          '<td><strong>' + escapeHtml(row.description) + '</strong>' + (row.ref ? '<div class="field-hint">' + escapeHtml(row.ref) + '</div>' : '') + '</td>' +
          '<td>' + exclPill + '</td>' +
          '<td class="num-col"><strong>' + Engine.formatVnd(row.amount) + '</strong></td>' +
          '</tr>'
        );
      })
      .join('');

    var toggles = tbody.querySelectorAll('.tx-toggle');
    for (var j = 0; j < toggles.length; j++) {
      toggles[j].addEventListener('change', function (e) {
        var id = e.target.getAttribute('data-id');
        var checked = e.target.checked;
        for (var k = 0; k < state.transactions.length; k++) {
          if (state.transactions[k].id === id) {
            state.transactions[k].excluded = !checked;
            if (!checked && !state.transactions[k].excludeReason) {
              state.transactions[k].excludeReason = 'Loại trừ tay';
            }
            break;
          }
        }
        saveTransactions(state.activeProfileId, state.transactions, state.txSource);
        renderTransactionsTable();
      });
    }

    var pag = $('txPagination');
    if (totalPages > 1) {
      pag.hidden = false;
      $('txPageInfo').textContent = 'Trang ' + state.txPage + '/' + totalPages + ' (' + filtered.length + ' dòng)';
      $('btnPrevPage').disabled = state.txPage <= 1;
      $('btnNextPage').disabled = state.txPage >= totalPages;
    } else {
      pag.hidden = true;
    }
  }

  function applyParsedStatement(res) {
    if (!res.ok) {
      showToast(res.error || 'Không đọc được sao kê.');
      return;
    }
    var rows = res.rows;
    if (!isPro() && rows.length > FREE_ROW_LIMIT) {
      state.txTruncatedFrom = rows.length;
      rows = rows.slice(0, FREE_ROW_LIMIT);
    } else {
      state.txTruncatedFrom = 0;
    }
    state.txSource = res.source;
    state.transactions = rows;
    state.txPage = 1;
    saveTransactions(state.activeProfileId, rows, res.source);
    renderTransactionsTable();
    var p = getActiveProfile();
    var yearsFound = {};
    for (var yi = 0; yi < rows.length; yi++) {
      if (rows[yi].dateIso && rows[yi].dateIso.length >= 4) {
        var yr = rows[yi].dateIso.slice(0, 4);
        if (yr === '2026' || yr === '2027') yearsFound[yr] = true;
      }
    }
    var yKeys = Object.keys(yearsFound);
    var yearHint = '';
    if (p && yKeys.length === 1 && yKeys[0] !== (p.year || '2026')) {
      yearHint = ' Gợi ý: đổi Kỳ sổ sang ' + yKeys[0] + ' ở Tab 4 khi xuất sổ.';
    }
    showToast(
      'Đã đọc ' + rows.length + ' dòng tiền vào từ ' + res.source + (res.skippedOutgoing > 0 ? ' (bỏ qua ' + res.skippedOutgoing + ' khoản chi ra).' : '.') + yearHint
    );
  }

  function syncTxToQuarters() {
    var p = getActiveProfile();
    if (!p || state.transactions.length === 0) {
      showToast('Chưa có giao dịch sao kê để đồng bộ.');
      return;
    }
    var bankQ = [0, 0, 0, 0];
    var platQ = [0, 0, 0, 0];
    for (var i = 0; i < state.transactions.length; i++) {
      var r = state.transactions[i];
      if (r.excluded) continue;
      var qIdx = r.quarter >= 1 && r.quarter <= 4 ? r.quarter - 1 : 0;
      if (r.isPlatform) platQ[qIdx] += r.amount;
      else bankQ[qIdx] += r.amount;
    }
    var sumBank = 0;
    var sumPlat = 0;
    for (var j = 0; j < 4; j++) {
      p.quarters[j].bankRevenue = bankQ[j];
      p.quarters[j].platformRevenue = platQ[j];
      sumBank += bankQ[j];
      sumPlat += platQ[j];
    }
    p.revenueBank = sumBank;
    p.revenuePlatform = sumPlat;
    saveStateMeta();
    syncInputsFromProfile();
    switchTab('reconcile');
    showToast('Đã đồng bộ tổng thực thu từ sao kê sang 4 Quý và Tab 1.');
  }

  function syncQuartersToCalc() {
    var p = getActiveProfile();
    if (!p) return;
    var b = 0;
    var c = 0;
    var pl = 0;
    for (var i = 0; i < 4; i++) {
      b += p.quarters[i].bankRevenue || 0;
      c += p.quarters[i].cashRevenue || 0;
      pl += p.quarters[i].platformRevenue || 0;
    }
    p.revenueBank = b;
    p.revenueCash = c;
    p.revenuePlatform = pl;
    p.revenueStore = 0;
    saveStateMeta();
    syncInputsFromProfile();
    switchTab('calc');
    showToast('Đã cộng dồn tổng 4 Quý lên Tab Tính Thuế.');
  }

  /* ---------- Xuất CSV UTF-8 BOM, In PDF A4, Sao lưu / Khôi phục JSON ---------- */
  function downloadTextFile(content, filename, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportLedgerCsv() {
    var p = getActiveProfile();
    var tax = Engine.calculateAnnualTax(getTaxInputFromProfile(p));
    var csv = Engine.buildLedgerCsv({
      profile: p,
      taxSummary: tax,
      entries: state.transactions,
      quarters: p.quarters,
    });
    var safeName = (p.name || 'HKD').replace(/[^a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF_-]+/g, '_');
    downloadTextFile(csv, 'So_' + tax.ledgerForm + '_' + safeName + '_' + (p.year || '2026') + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất Sổ ' + tax.ledgerForm + ' chuẩn Excel UTF-8 BOM!');
  }

  function buildPrintHtml() {
    var p = getActiveProfile();
    var tax = Engine.calculateAnnualTax(getTaxInputFromProfile(p));
    var included = state.transactions.filter(function (e) { return !e.excluded && e.amount > 0; });
    var bodyRows = '';

    if (included.length > 0) {
      var printSlice = isPro() ? included : included.slice(0, FREE_ROW_LIMIT);
      for (var i = 0; i < printSlice.length; i++) {
        var r = printSlice[i];
        bodyRows +=
          '<tr>' +
          '<td style="text-align:center;">' + (i + 1) + '</td>' +
          '<td style="text-align:center;">' + escapeHtml(r.dateDisplay || '') + '</td>' +
          '<td>' + escapeHtml(r.ref || r.source || 'Sao kê') + '</td>' +
          '<td>' + escapeHtml(r.description) + '</td>' +
          '<td style="text-align:right;">' + Engine.formatVnd(r.amount) + '</td>' +
          '</tr>';
      }
      bodyRows +=
        '<tr><td colspan="4" style="text-align:right;"><strong>TỔNG CỘNG DOANH THU</strong></td>' +
        '<td style="text-align:right;"><strong>' + Engine.formatVnd(printSlice.reduce(function (s, x) { return s + Math.round(Number(x.amount) || 0); }, 0)) + '</strong></td></tr>';
    } else {
      for (var q = 0; q < 4; q++) {
        var rec = Engine.reconcileQuarter({
          bankRevenue: p.quarters[q].bankRevenue,
          cashRevenue: p.quarters[q].cashRevenue,
          platformRevenue: p.quarters[q].platformRevenue,
          invoiceIssued: p.quarters[q].invoiceIssued,
          threshold: tax.threshold,
          annualTotal: tax.totalRevenue,
        });
        bodyRows +=
          '<tr>' +
          '<td style="text-align:center;">Q' + (q + 1) + '</td>' +
          '<td style="text-align:center;">Năm ' + escapeHtml(p.year || '2026') + '</td>' +
          '<td>Tổng hợp quý</td>' +
          '<td>CK: ' + Engine.formatVnd(rec.bankRevenue) + ' | Tiền mặt: ' + Engine.formatVnd(rec.cashRevenue) + ' | Sàn: ' + Engine.formatVnd(rec.platformRevenue) + ' (HĐĐT: ' + Engine.formatVnd(rec.invoiceIssued) + ')</td>' +
          '<td style="text-align:right;">' + Engine.formatVnd(rec.actualTotal) + '</td>' +
          '</tr>';
      }
      bodyRows +=
        '<tr><td colspan="4" style="text-align:right;"><strong>TỔNG CỘNG DOANH THU NĂM</strong></td>' +
        '<td style="text-align:right;"><strong>' + Engine.formatVnd(tax.totalRevenue) + '</strong></td></tr>';
    }

    var today = new Date();
    var dateStr = 'Ngày ' + today.getDate() + ' tháng ' + (today.getMonth() + 1) + ' năm ' + today.getFullYear();

    $('printLedger').innerHTML =
      '<div class="print-head">' +
      '<div>' +
      '<div><strong>HỘ KINH DOANH: ' + escapeHtml((p.name || 'HỘ KINH DOANH').toUpperCase()) + '</strong></div>' +
      '<div>Địa chỉ: ' + escapeHtml(p.address || '................................................') + '</div>' +
      '<div>Mã số thuế: ' + escapeHtml(p.taxCode || '........................') + '</div>' +
      '</div>' +
      '<div class="print-head-right">' +
      '<div><strong>Mẫu số ' + escapeHtml(tax.ledgerForm) + '</strong></div>' +
      '<div><em>(Tham khảo Thông tư 152/2025/TT-BTC)</em></div>' +
      '</div>' +
      '</div>' +
      '<div class="print-title">Sổ Chi Tiết Doanh Thu Bán Hàng Hóa, Dịch Vụ</div>' +
      '<div class="print-sub">Kỳ kế toán: Năm ' + escapeHtml(p.year || '2026') + ' · Nhóm ngành: ' + escapeHtml(tax.sector.name) + '</div>' +
      '<div style="margin-bottom:8px;font-size:10pt;">Ngưỡng miễn thuế áp dụng: <strong>' + Engine.formatVnd(tax.threshold) + '</strong> · Thuế GTGT dự kiến: <strong>' + Engine.formatVnd(tax.payableVat) + '</strong> · Thuế TNCN dự kiến: <strong>' + Engine.formatVnd(tax.payableTncn) + '</strong></div>' +
      '<table class="print-table">' +
      '<thead><tr><th style="width:48px;">STT</th><th style="width:88px;">Ngày tháng</th><th style="width:120px;">Chứng từ / Nguồn</th><th>Diễn giải</th><th style="width:130px;">Số tiền (VNĐ)</th></tr></thead>' +
      '<tbody>' + bodyRows + '</tbody>' +
      '</table>' +
      '<div class="print-sign">' +
      '<div class="print-sign-box">' +
      '<div><em>' + dateStr + '</em></div>' +
      '<div><strong>ĐẠI DIỆN HỘ KINH DOANH</strong></div>' +
      '<div><em>(Ký, ghi rõ họ tên)</em></div>' +
      '<div class="print-sign-space"></div>' +
      '<div><strong>........................................</strong></div>' +
      '</div>' +
      '</div>' +
      '<div class="print-note">Lưu ý: Công cụ TaxNeo hỗ trợ ghi chép sổ doanh thu, đối chiếu sao kê cục bộ và ước tính thuế tham khảo theo quy định hiện hành 2026–2027; không thay thế phần mềm phát hành hóa đơn điện tử hay tư vấn thuế chính thức từ cơ quan Thuế. Lưu trữ sổ tối thiểu 05 năm.</div>';
  }

  function backupJson() {
    if (!isPro()) {
      openModal('proModal');
      showToast('Tính năng sao lưu/khôi phục file .json thuộc bản Pro (199k trọn đời).');
      return;
    }
    var payload = {
      app: 'TaxNeo',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      activeProfileId: state.activeProfileId,
      profiles: state.profiles,
      activeTransactions: {
        profileId: state.activeProfileId,
        source: state.txSource,
        rows: state.transactions,
      },
    };
    downloadTextFile(JSON.stringify(payload, null, 2), 'TaxNeo-Backup-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json');
    showToast('Đã xuất file sao lưu cục bộ (.json).');
  }

  function sanitizeProfile(raw, idx) {
    var base = createDefaultProfile(
      raw && raw.id ? String(raw.id).slice(0, 64) : 'hkd_' + Date.now().toString(36) + '_' + idx,
      raw && raw.name ? String(raw.name).slice(0, 140) : 'Hộ kinh doanh #' + (idx + 1)
    );
    if (!raw || typeof raw !== 'object') return base;
    base.taxCode = raw.taxCode ? String(raw.taxCode).slice(0, 40) : '';
    base.address = raw.address ? String(raw.address).slice(0, 240) : '';
    base.year = raw.year === '2027' ? '2027' : '2026';
    base.sectorId = Engine.getSector(raw.sectorId).id;
    base.customVatRate = raw.customVatRate === null || raw.customVatRate === undefined || raw.customVatRate === '' ? null : Math.max(0, Math.min(100, Number(raw.customVatRate) || 0));
    base.customTncnRate = raw.customTncnRate === null || raw.customTncnRate === undefined || raw.customTncnRate === '' ? null : Math.max(0, Math.min(100, Number(raw.customTncnRate) || 0));
    base.threshold = isFinite(Number(raw.threshold)) && Number(raw.threshold) >= 0 ? Math.round(Number(raw.threshold)) : Engine.DEFAULT_THRESHOLD;
    base.tncnBaseMode = raw.tncnBaseMode === 'full' ? 'full' : 'excess';
    base.vatBaseMode = raw.vatBaseMode === 'excess' ? 'excess' : 'full';
    base.platformWithheld = Boolean(raw.platformWithheld);
    base.revenueStore = Math.max(0, Math.round(Number(raw.revenueStore) || 0));
    base.revenueBank = Math.max(0, Math.round(Number(raw.revenueBank) || 0));
    base.revenueCash = Math.max(0, Math.round(Number(raw.revenueCash) || 0));
    base.revenuePlatform = Math.max(0, Math.round(Number(raw.revenuePlatform) || 0));
    base.validCost = Math.max(0, Math.round(Number(raw.validCost) || 0));
    base.incomeTaxRate = isFinite(Number(raw.incomeTaxRate)) ? Math.max(1, Math.min(50, Number(raw.incomeTaxRate))) : Engine.DEFAULT_INCOME_TAX_RATE;
    base.txSource = raw.txSource ? String(raw.txSource).slice(0, 80) : 'Chưa nạp file';
    if (Array.isArray(raw.quarters)) {
      for (var q = 0; q < 4; q++) {
        var qr = raw.quarters[q] || {};
        base.quarters[q] = {
          bankRevenue: Math.max(0, Math.round(Number(qr.bankRevenue) || 0)),
          cashRevenue: Math.max(0, Math.round(Number(qr.cashRevenue) || 0)),
          platformRevenue: Math.max(0, Math.round(Number(qr.platformRevenue) || 0)),
          invoiceIssued: Math.max(0, Math.round(Number(qr.invoiceIssued) || 0)),
        };
      }
    }
    return base;
  }

  function sanitizeTransaction(raw, idx) {
    if (!raw || typeof raw !== 'object') return null;
    var amt = Math.round(Number(raw.amount) || 0);
    if (!isFinite(amt) || amt <= 0) return null;
    var qn = Math.floor(Number(raw.quarter) || 0);
    if (qn < 1 || qn > 4) qn = 0;
    return {
      id: raw.id ? String(raw.id).slice(0, 64) : 'tx_imp_' + idx,
      dateIso: raw.dateIso ? String(raw.dateIso).slice(0, 20) : '',
      dateDisplay: raw.dateDisplay ? String(raw.dateDisplay).slice(0, 30) : '',
      quarter: qn,
      amount: amt,
      description: raw.description ? String(raw.description).slice(0, 500) : '(Không có nội dung)',
      ref: raw.ref ? String(raw.ref).slice(0, 80) : '',
      source: raw.source ? String(raw.source).slice(0, 60) : 'Bản sao lưu',
      isPlatform: Boolean(raw.isPlatform),
      excluded: Boolean(raw.excluded),
      excludeReason: raw.excludeReason ? String(raw.excludeReason).slice(0, 80) : '',
      excludeCategory: raw.excludeCategory ? String(raw.excludeCategory).slice(0, 40) : null,
    };
  }

  function restoreJsonFile(file) {
    if (!isPro()) {
      openModal('proModal');
      showToast('Tính năng khôi phục .json thuộc bản Pro (199k trọn đời).');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result || ''));
        if (!data || data.app !== 'TaxNeo' || !Array.isArray(data.profiles) || data.profiles.length === 0) {
          showToast('File sao lưu không đúng định dạng TaxNeo.');
          return;
        }
        var maxProfiles = isAgency() ? 300 : PRO_PROFILE_LIMIT;
        var cleanedProfiles = data.profiles.slice(0, maxProfiles).map(sanitizeProfile);
        state.profiles = cleanedProfiles;
        var wantedId = data.activeProfileId ? String(data.activeProfileId) : '';
        state.activeProfileId = cleanedProfiles.some(function (p) { return p.id === wantedId; }) ? wantedId : cleanedProfiles[0].id;
        state.txTruncatedFrom = 0;
        saveStateMeta();
        renderProfileSelect();
        syncInputsFromProfile();
        if (data.activeTransactions && Array.isArray(data.activeTransactions.rows)) {
          state.txSource = data.activeTransactions.source ? String(data.activeTransactions.source).slice(0, 80) : 'Bản sao lưu';
          state.transactions = data.activeTransactions.rows.map(sanitizeTransaction).filter(Boolean);
          saveTransactions(state.activeProfileId, state.transactions, state.txSource);
          renderTransactionsTable();
        }
        showToast('Đã khôi phục dữ liệu từ file sao lưu!');
      } catch (err) {
        showToast('Không đọc được file sao lưu JSON.');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ---------- Dữ liệu mẫu 1 chạm ---------- */
  var SAMPLE_PHO_CSV = [
    'VIETCOMBANK - SAO KE TAI KHOAN DOANH NGHIEP',
    'So tai khoan: 001100XXXX889',
    'Ngay GD,So tien ghi co,So tien ghi no,Noi dung,Ma GD',
    '12/01/2026,18500000,,Khach thanh toan QR ban an Q1,VCB1001',
    '15/01/2026,15000000,,Chuyen khoan noi bo nap von dau nam,VCB1002',
    '03/02/2026,42300000,,Tong hop QR thang 2 quan pho,VCB1003',
    '18/02/2026,550000,,Hoan tien huy don thit bo NCC,VCB1004',
    '25/03/2026,95200000,,Khach chuyen khoan an tai quan Q1,VCB1005',
    '10/04/2026,112000000,,Doanh thu QR Q2 dot 1,VCB1006',
    '19/05/2026,12000000,,Lai tien gui thanh toan VCB,VCB1007',
    '22/06/2026,98000000,,Doanh thu QR Q2 dot 2,VCB1008',
    '14/07/2026,134000000,,Doanh thu QR Q3 dot 1,VCB1009',
    '29/09/2026,92000000,,Doanh thu QR Q3 dot 2,VCB1010',
    '15/10/2026,118000000,,Doanh thu QR Q4 dot 1,VCB1011',
    '20/12/2026,105000000,,Doanh thu QR Q4 dot 2,VCB1012',
  ].join('\n');

  var SAMPLE_SHOP_CSV = [
    'Shopee Seller Center - Bao cao thanh toan',
    'Ngay hoan thanh;So tien thanh toan;Noi dung;Ma don hang',
    '10/01/2026;82.500.000;Shopee quyet toan don thang 1;SP0126',
    '14/02/2026;94.000.000;Shopee quyet toan don thang 2;SP0226',
    '18/03/2026;8.500.000;Hoan tien don huy khach tra hang;SP0299',
    '05/04/2026;112.000.000;TikTok Shop thanh toan ky 1 Q2;TT0426',
    '15/06/2026;105.000.000;Shopee quyet toan don Q2;SP0626',
    '20/07/2026;20.000.000;Nap tien bo sung von nhap hang;CK0726',
    '22/08/2026;121.000.000;Shopee quyet toan don Q3;SP0826',
    '18/11/2026;138.000.000;TikTok Shop & Shopee dot cuoi nam;SP1126',
  ].join('\n');

  function loadDemoPho() {
    var p = getActiveProfile();
    p.name = 'Quán Phở Bắc (Mẫu)';
    p.sectorId = 'san_xuat';
    p.customVatRate = null;
    p.customTncnRate = null;
    p.threshold = 1000000000;
    p.tncnBaseMode = 'excess';
    p.vatBaseMode = 'full';
    p.platformWithheld = false;
    p.revenueStore = 0;
    p.revenueBank = 815000000;
    p.revenueCash = 635000000;
    p.revenuePlatform = 0;
    p.validCost = 1260000000; // Chi phí đầu vào cao -> thấy ngay Cách 2 lợi hơn!
    p.incomeTaxRate = 15;
    p.quarters = [
      { bankRevenue: 156000000, cashRevenue: 164000000, platformRevenue: 0, invoiceIssued: 320000000 },
      { bankRevenue: 210000000, cashRevenue: 170000000, platformRevenue: 0, invoiceIssued: 260000000 }, // Lệch lớn 120tr -> Đỏ!
      { bankRevenue: 226000000, cashRevenue: 154000000, platformRevenue: 0, invoiceIssued: 365000000 }, // Thiếu 15tr -> Vàng!
      { bankRevenue: 223000000, cashRevenue: 147000000, platformRevenue: 0, invoiceIssued: 370000000 }, // Khớp -> Xanh!
    ];
    saveStateMeta();
    renderProfileSelect();
    syncInputsFromProfile();
    applyParsedStatement(Parser.parseStatement(SAMPLE_PHO_CSV));
    showToast('Đã nạp mẫu Quán Phở 1,45 tỷ (vượt 1 tỷ, lệch HĐ Q2, có lợi Cách 2 năm 2027)!');
  }

  function loadDemoShop() {
    var p = getActiveProfile();
    p.name = 'Shop Thời Trang Online (Mẫu)';
    p.sectorId = 'phan_phoi';
    p.customVatRate = null;
    p.customTncnRate = null;
    p.threshold = 1000000000;
    p.tncnBaseMode = 'excess';
    p.vatBaseMode = 'full';
    p.platformWithheld = true;
    p.revenueStore = 0;
    p.revenueBank = 207500000;
    p.revenueCash = 0;
    p.revenuePlatform = 652500000;
    p.validCost = 620000000;
    p.incomeTaxRate = 15;
    p.quarters = [
      { bankRevenue: 45000000, cashRevenue: 0, platformRevenue: 176500000, invoiceIssued: 221500000 },
      { bankRevenue: 52000000, cashRevenue: 0, platformRevenue: 217000000, invoiceIssued: 269000000 },
      { bankRevenue: 48500000, cashRevenue: 0, platformRevenue: 121000000, invoiceIssued: 169500000 },
      { bankRevenue: 62000000, cashRevenue: 0, platformRevenue: 138000000, invoiceIssued: 200000000 },
    ];
    saveStateMeta();
    renderProfileSelect();
    syncInputsFromProfile();
    applyParsedStatement(Parser.parseStatement(SAMPLE_SHOP_CSV));
    showToast('Đã nạp mẫu Shop Online 860 triệu (gần ngưỡng 1 tỷ, tự lọc hoàn tiền/nạp vốn)!');
  }

  /* ---------- Gắn sự kiện ---------- */
  function bindEvents() {
    // Tabs
    var tabBtns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function (e) {
        switchTab(e.currentTarget.getAttribute('data-tab'));
      });
    }
    var gotoBtns = document.querySelectorAll('[data-goto]');
    for (var j = 0; j < gotoBtns.length; j++) {
      gotoBtns[j].addEventListener('click', function (e) {
        switchTab(e.currentTarget.getAttribute('data-goto'));
      });
    }

    // Close modals
    var closeBtns = document.querySelectorAll('[data-close-modal]');
    for (var k = 0; k < closeBtns.length; k++) {
      closeBtns[k].addEventListener('click', function (e) {
        closeModal(e.currentTarget.getAttribute('data-close-modal'));
      });
    }
    var backdrops = document.querySelectorAll('.modal-backdrop');
    for (var m = 0; m < backdrops.length; m++) {
      backdrops[m].addEventListener('click', function (e) {
        if (e.target === e.currentTarget) e.currentTarget.classList.remove('open');
      });
    }

    // Theme
    $('btnThemeToggle').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    // Demos
    $('btnDemoPho').addEventListener('click', loadDemoPho);
    $('btnDemoShop').addEventListener('click', loadDemoShop);

    // Profile switching
    $('profileSelect').addEventListener('change', function (e) {
      state.activeProfileId = e.target.value;
      state.txTruncatedFrom = 0;
      saveStateMeta();
      syncInputsFromProfile();
      loadTransactions(state.activeProfileId).then(function (data) {
        state.txSource = data.source || 'Chưa nạp file';
        state.transactions = Array.isArray(data.rows) ? data.rows : [];
        state.txPage = 1;
        renderTransactionsTable();
      });
    });

    $('btnManageProfile').addEventListener('click', function () {
      var p = getActiveProfile();
      $('profName').value = p.name || '';
      $('profTaxCode').value = p.taxCode || '';
      $('profYear').value = p.year || '2026';
      $('profAddress').value = p.address || '';
      $('btnDeleteProfile').disabled = state.profiles.length <= 1;
      openModal('profileModal');
    });

    $('btnSaveProfile').addEventListener('click', function () {
      var p = getActiveProfile();
      p.name = $('profName').value.trim() || 'Hộ kinh doanh của tôi';
      p.taxCode = $('profTaxCode').value.trim();
      p.year = $('profYear').value === '2027' ? '2027' : '2026';
      p.address = $('profAddress').value.trim();
      if ($('quickYearSelect')) $('quickYearSelect').value = p.year;
      saveStateMeta();
      renderProfileSelect();
      closeModal('profileModal');
      showToast('Đã lưu thông tin hộ kinh doanh (kỳ sổ ' + p.year + ').');
    });

    $('btnAddNewProfile').addEventListener('click', function () {
      if (!isPro()) {
        closeModal('profileModal');
        openModal('proModal', 'PRO');
        showToast('Quản lý nhiều cửa hàng / HKD trên cùng 1 máy thuộc gói Pro (199k) hoặc Đại Lý (990k).');
        return;
      }
      if (!isAgency() && state.profiles.length >= PRO_PROFILE_LIMIT) {
        closeModal('profileModal');
        openModal('proModal', 'AGENCY');
        showToast('Gói Hộ KD Pro (199k) hỗ trợ tối đa 3 cửa hàng. Kế toán dịch vụ chọn gói Đại Lý (990k) để quản lý không giới hạn HKD!');
        return;
      }
      var np = createDefaultProfile(
        'hkd_' + Date.now().toString(36),
        $('profName').value.trim() && $('profName').value.trim() !== getActiveProfile().name
          ? $('profName').value.trim()
          : 'Cửa hàng #' + (state.profiles.length + 1)
      );
      np.taxCode = $('profTaxCode').value.trim();
      np.year = $('profYear').value;
      np.address = $('profAddress').value.trim();
      state.profiles.push(np);
      state.activeProfileId = np.id;
      state.transactions = [];
      state.txSource = 'Chưa nạp file';
      saveStateMeta();
      renderProfileSelect();
      syncInputsFromProfile();
      renderTransactionsTable();
      closeModal('profileModal');
      showToast('Đã thêm hộ kinh doanh mới: ' + np.name);
    });

    $('btnDeleteProfile').addEventListener('click', function () {
      if (state.profiles.length <= 1) return;
      var delId = state.activeProfileId;
      state.profiles = state.profiles.filter(function (x) { return x.id !== delId; });
      state.activeProfileId = state.profiles[0].id;
      deleteTransactions(delId);
      saveStateMeta();
      renderProfileSelect();
      syncInputsFromProfile();
      loadTransactions(state.activeProfileId).then(function (data) {
        state.txSource = data.source || 'Chưa nạp file';
        state.transactions = Array.isArray(data.rows) ? data.rows : [];
        renderTransactionsTable();
      });
      closeModal('profileModal');
      showToast('Đã xóa hộ kinh doanh khỏi trình duyệt.');
    });

    // Tab 1 controls
    $('sectorSelect').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.sectorId = e.target.value;
      p.customVatRate = null;
      p.customTncnRate = null;
      var sec = Engine.getSector(p.sectorId);
      $('sectorHint').textContent = 'Ví dụ: ' + sec.examples + ' ' + sec.note;
      $('inputVatRate').value = sec.vatRate;
      $('inputTncnRate').value = sec.tncnRate;
      saveStateMeta();
      recalculateAll();
    });

    $('inputVatRate').addEventListener('input', function (e) {
      var p = getActiveProfile();
      p.customVatRate = e.target.value === '' ? null : Number(e.target.value);
      saveStateMeta();
      recalculateAll();
    });
    $('inputTncnRate').addEventListener('input', function (e) {
      var p = getActiveProfile();
      p.customTncnRate = e.target.value === '' ? null : Number(e.target.value);
      saveStateMeta();
      recalculateAll();
    });
    $('thresholdSelect').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.threshold = Number(e.target.value);
      saveStateMeta();
      recalculateAll();
    });
    $('tncnBaseMode').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.tncnBaseMode = e.target.value;
      saveStateMeta();
      recalculateAll();
    });
    $('vatBaseMode').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.vatBaseMode = e.target.value;
      saveStateMeta();
      recalculateAll();
    });
    $('chkPlatformWithheld').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.platformWithheld = e.target.checked;
      saveStateMeta();
      recalculateAll();
    });
    $('incomeTaxRate').addEventListener('change', function (e) {
      var p = getActiveProfile();
      p.incomeTaxRate = Number(e.target.value);
      saveStateMeta();
      recalculateAll();
    });

    var moneyMap = {
      revStore: 'revenueStore',
      revBank: 'revenueBank',
      revCash: 'revenueCash',
      revPlatform: 'revenuePlatform',
      inputValidCost: 'validCost',
    };
    Object.keys(moneyMap).forEach(function (elId) {
      var field = moneyMap[elId];
      $(elId).addEventListener('input', function (e) {
        var p = getActiveProfile();
        p[field] = parseMoneyInput(e.target.value);
        saveStateMeta();
        recalculateAll();
      });
      $(elId).addEventListener('blur', function (e) {
        var p = getActiveProfile();
        e.target.value = formatInputMoney(p[field]);
      });
    });

    // Tab 3 statement upload & paste
    var dz = $('dropzone');
    var fileInput = $('fileStatementInput');
    dz.addEventListener('click', function () { fileInput.click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dz.addEventListener('dragover', function (e) {
      e.preventDefault();
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragleave', function () { dz.classList.remove('dragover'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        readStatementFile(e.dataTransfer.files[0]);
      }
    });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        readStatementFile(e.target.files[0]);
        e.target.value = '';
      }
    });

    $('btnParsePaste').addEventListener('click', function () {
      var text = $('pasteStatement').value;
      applyParsedStatement(Parser.parseStatement(text));
    });
    $('btnLoadSampleCsv').addEventListener('click', function () {
      $('pasteStatement').value = SAMPLE_PHO_CSV;
      applyParsedStatement(Parser.parseStatement(SAMPLE_PHO_CSV));
    });
    $('btnSyncToQuarters').addEventListener('click', syncTxToQuarters);
    $('btnClearTx').addEventListener('click', function () {
      state.transactions = [];
      state.txSource = 'Chưa nạp file';
      state.txTruncatedFrom = 0;
      var p = getActiveProfile();
      if (p) {
        p.txSource = 'Chưa nạp file';
        saveStateMeta();
      }
      deleteTransactions(state.activeProfileId);
      renderTransactionsTable();
      showToast('Đã xóa sạch danh sách sao kê khỏi máy.');
    });
    $('txSearch').addEventListener('input', function (e) {
      state.txSearch = e.target.value;
      state.txPage = 1;
      renderTransactionsTable();
    });
    $('txQuarterFilter').addEventListener('change', function (e) {
      state.txQuarterFilter = e.target.value;
      state.txPage = 1;
      renderTransactionsTable();
    });
    $('txStatusFilter').addEventListener('change', function (e) {
      state.txStatusFilter = e.target.value;
      state.txPage = 1;
      renderTransactionsTable();
    });
    $('btnPrevPage').addEventListener('click', function () {
      if (state.txPage > 1) {
        state.txPage--;
        renderTransactionsTable();
      }
    });
    $('btnNextPage').addEventListener('click', function () {
      state.txPage++;
      renderTransactionsTable();
    });

    // Tab 4 actions
    if ($('quickYearSelect')) {
      $('quickYearSelect').addEventListener('change', function (e) {
        var p = getActiveProfile();
        p.year = e.target.value === '2027' ? '2027' : '2026';
        if ($('profYear')) $('profYear').value = p.year;
        saveStateMeta();
        showToast('Đã chuyển kỳ xuất sổ sang năm ' + p.year + '.');
      });
    }
    $('btnSyncQuartersToCalc').addEventListener('click', syncQuartersToCalc);
    $('btnExportCsv').addEventListener('click', exportLedgerCsv);
    $('btnPrintPdf').addEventListener('click', function () {
      buildPrintHtml();
      window.print();
    });
    $('btnBackupJson').addEventListener('click', backupJson);
    $('btnRestoreJson').addEventListener('click', function () {
      if (!isPro()) {
        openModal('proModal');
        showToast('Tính năng khôi phục file .json thuộc bản Pro (199k trọn đời).');
        return;
      }
      $('fileRestoreInput').click();
    });
    $('fileRestoreInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        restoreJsonFile(e.target.files[0]);
        e.target.value = '';
      }
    });

    // Pro Modal (CSP-safe data-open-pro triggers)
    $('btnOpenPro').addEventListener('click', function () { openModal('proModal'); });
    $('btnUpgradeFromLimit').addEventListener('click', function () { openModal('proModal', 'PRO'); });
    var openProBtns = document.querySelectorAll('[data-open-pro]');
    for (var op = 0; op < openProBtns.length; op++) {
      openProBtns[op].addEventListener('click', function (e) {
        var tier = e.currentTarget.getAttribute('data-open-pro') || '';
        openModal('proModal', tier === 'AGENCY' ? 'AGENCY' : 'PRO');
      });
    }
    if ($('proOrderTierSelect')) {
      $('proOrderTierSelect').addEventListener('change', function () {
        updateProOrderPreview();
        var copyFb = $('proOrderCopyFeedback');
        if (copyFb) {
          copyFb.textContent = '';
          copyFb.className = 'field-hint pro-copy-feedback';
        }
      });
    }
    if ($('proOrderBizName')) {
      $('proOrderBizName').addEventListener('input', function () {
        updateProOrderPreview();
        var copyFb = $('proOrderCopyFeedback');
        if (copyFb) {
          copyFb.textContent = '';
          copyFb.className = 'field-hint pro-copy-feedback';
        }
      });
    }
    if ($('btnCopyOrderMsg')) {
      $('btnCopyOrderMsg').addEventListener('click', copyProOrderMessage);
    }
    $('btnActivatePro').addEventListener('click', function () {
      var code = $('proKeyInput').value.trim();
      var fb = $('proKeyFeedback');
      fb.textContent = 'Đang xác thực chữ ký số offline...';
      License.verifyLicense(code).then(function (res) {
        if (!res.ok) {
          fb.textContent = '❌ ' + res.error;
          fb.style.color = 'var(--red)';
          return;
        }
        try {
          localStorage.setItem(PRO_KEY, res.code);
        } catch (err) {
          // ignore
        }
        state.proInfo = { code: res.code, payload: res.payload };
        fb.textContent = '✓ Kích hoạt Pro thành công! Chào mừng ' + (res.payload.name || 'bạn') + '.';
        fb.style.color = 'var(--green)';
        updateProUi();
        renderTransactionsTable();
        showToast('Đã kích hoạt TaxNeo Pro Trọn Đời!');
      });
    });
    $('btnRemovePro').addEventListener('click', function () {
      try {
        localStorage.removeItem(PRO_KEY);
      } catch (err) {
        // ignore
      }
      state.proInfo = null;
      updateProUi();
      showToast('Đã gỡ mã Pro khỏi trình duyệt này.');
    });
  }

  function decodeCsvBuffer(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      try {
        return new TextDecoder('utf-16be').decode(bytes);
      } catch (err) {
        // fallback below
      }
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (errUtf8) {
      var legacyEncodings = ['windows-1258', 'windows-1252'];
      for (var i = 0; i < legacyEncodings.length; i++) {
        try {
          return new TextDecoder(legacyEncodings[i]).decode(bytes);
        } catch (errLegacy) {
          // try next
        }
      }
      return new TextDecoder('utf-8').decode(bytes);
    }
  }

  function readStatementFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var text = reader.result instanceof ArrayBuffer
        ? decodeCsvBuffer(reader.result)
        : String(reader.result || '');
      applyParsedStatement(Parser.parseStatement(text));
    };
    reader.onerror = function () {
      showToast('Không thể đọc file sao kê.');
    };
    reader.readAsArrayBuffer(file);
  }

  /* ---------- Đăng ký Service Worker PWA ---------- */
  function registerPwa() {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker
        .register('/sw.js')
        .then(function () {
          var s = $('pwaStatus');
          if (s) s.textContent = '✓ Đã sẵn sàng dùng Offline · Cài ra MH chính được';
        })
        .catch(function () {});
    }
  }

  /* ---------- Khởi chạy ---------- */
  function init() {
    var savedTheme = 'light';
    try {
      savedTheme = localStorage.getItem(THEME_KEY) || 'light';
    } catch (err) {
      // ignore
    }
    applyTheme(savedTheme);
    initSectorSelect();
    loadStateMeta();
    renderProfileSelect();
    syncInputsFromProfile();
    bindEvents();
    loadStoredLicense();
    loadTransactions(state.activeProfileId).then(function (data) {
      state.txSource = data.source || 'Chưa nạp file';
      state.transactions = Array.isArray(data.rows) ? data.rows : [];
      renderTransactionsTable();
    });
    registerPwa();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
