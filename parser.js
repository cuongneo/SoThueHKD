/* TaxNeo v1.0.0 — Bộ đọc sao kê ngân hàng Việt Nam & báo cáo sàn TMĐT (CSV / TSV / Dán bảng Excel)
 * Hoạt động 100% cục bộ trên trình duyệt, không gửi dữ liệu ra ngoài.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TaxNeoParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function stripBom(text) {
    return String(text || '').replace(/^\uFEFF/, '');
  }

  function removeDiacritics(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  /**
   * Tự phát hiện ký tự phân cách (, ; \t) dựa trên tần suất ở các dòng dữ liệu đầu
   */
  function detectDelimiter(text) {
    var lines = stripBom(text).split(/\r?\n/).filter(function (l) { return l.trim().length > 0; }).slice(0, 25);
    var candidates = ['\t', ';', ','];
    var best = ',';
    var bestScore = -1;
    for (var c = 0; c < candidates.length; c++) {
      var ch = candidates[c];
      var counts = [];
      for (var i = 0; i < lines.length; i++) {
        var inQuote = false;
        var cnt = 0;
        for (var j = 0; j < lines[i].length; j++) {
          var k = lines[i][j];
          if (k === '"') inQuote = !inQuote;
          else if (k === ch && !inQuote) cnt++;
        }
        if (cnt > 0) counts.push(cnt);
      }
      if (counts.length === 0) continue;
      // Ưu tiên ký tự xuất hiện ổn định trên nhiều dòng và tạo >= 2 cột
      var freq = {};
      var modeCount = 0;
      for (var m = 0; m < counts.length; m++) {
        var key = counts[m];
        freq[key] = (freq[key] || 0) + 1;
        if (freq[key] > modeCount) modeCount = freq[key];
      }
      var score = modeCount * (ch === '\t' ? 1.15 : ch === ';' ? 1.05 : 1.0);
      if (counts.length >= 2 && score > bestScore) {
        bestScore = score;
        best = ch;
      }
    }
    return best;
  }

  /**
   * Parser RFC-4180 hỗ trợ ngoặc kép, dấu phân cách nằm trong ô, xuống dòng trong ô
   */
  function splitCsvRows(text, delimiter) {
    var input = stripBom(text);
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;

    for (var i = 0; i < input.length; i++) {
      var ch = input[i];
      var next = input[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell.trim() === '') {
          inQuotes = true;
          cell = '';
        } else if (ch === delimiter) {
          row.push(cell.trim());
          cell = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(cell.trim());
          if (row.some(function (c) { return c.length > 0; })) rows.push(row);
          row = [];
          cell = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(cell.trim());
          if (row.some(function (c) { return c.length > 0; })) rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }
    row.push(cell.trim());
    if (row.some(function (c) { return c.length > 0; })) rows.push(row);
    return rows;
  }

  /**
   * Đọc số tiền nhiều định dạng Việt Nam & Quốc tế:
   *  "1.250.000" -> 1250000
   *  "1,250,000" -> 1250000
   *  "1.250.000,50" -> 1250000.5
   *  "1,250,000.50" -> 1250000.5
   *  "+500.000 đ" -> 500000
   *  "-120,000 VND" -> -120000
   *  "(50.000)" -> -50000
   */
  function parseVietnameseAmount(raw) {
    if (raw === null || raw === undefined) return NaN;
    if (typeof raw === 'number') return isFinite(raw) ? raw : NaN;
    var s = String(raw).trim();
    if (!s || s === '-' || s === '—' || s === 'N/A') return NaN;

    var negative = false;
    if (/^\(.*\)$/.test(s)) {
      negative = true;
      s = s.slice(1, -1).trim();
    }
    // Nhận diện chỉ báo Ghi nợ (DR / DEBIT) ở cuối chuỗi
    if (/\b(?:DR|DEBIT)\s*$/i.test(s)) {
      negative = true;
      s = s.replace(/\b(?:DR|DEBIT)\s*$/i, '').trim();
    } else if (/\b(?:CR|CREDIT)\s*$/i.test(s)) {
      s = s.replace(/\b(?:CR|CREDIT)\s*$/i, '').trim();
    }
    // Dấu trừ đứng đầu hoặc cuối (chuẩn SAP/một số ngân hàng)
    if (/^[-−]/.test(s)) {
      negative = true;
      s = s.replace(/^[-−]+/, '').trim();
    } else if (/[-−]$/.test(s)) {
      negative = true;
      s = s.replace(/[-−]+$/, '').trim();
    }
    if (/^\+/.test(s)) {
      s = s.replace(/^\+/, '').trim();
    }

    // Xóa đơn vị tiền tệ & khoảng trắng — từ chối chuỗi văn bản chứa từ ngữ lạ (tránh nhầm "Don hang #12345")
    s = s.replace(/(vn[dđ]|đồng|usd|₫|đ)/gi, '').replace(/[\s\u00A0]/g, '');
    if (!s || !/\d/.test(s)) return NaN;
    if (/[^0-9.,]/.test(s)) return NaN;

    var lastDot = s.lastIndexOf('.');
    var lastComma = s.lastIndexOf(',');
    var normalized = s;

    if (lastDot !== -1 && lastComma !== -1) {
      // Cả hai dấu cùng xuất hiện: dấu xuất hiện sau cùng là thập phân
      if (lastComma > lastDot) {
        normalized = s.replace(/\./g, '').replace(',', '.');
      } else {
        normalized = s.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      var commaCount = (s.match(/,/g) || []).length;
      if (commaCount > 1) {
        normalized = s.replace(/,/g, '');
      } else {
        var fracC = s.slice(lastComma + 1);
        normalized = fracC.length === 3 && s.slice(0, lastComma).length >= 1
          ? s.replace(',', '')
          : s.replace(',', '.');
      }
    } else if (lastDot !== -1) {
      var dotCount = (s.match(/\./g) || []).length;
      if (dotCount > 1) {
        normalized = s.replace(/\./g, '');
      } else {
        var fracD = s.slice(lastDot + 1);
        normalized = fracD.length === 3 && s.slice(0, lastDot).length >= 1
          ? s.replace('.', '')
          : s;
      }
    }

    var val = Number(normalized);
    if (!isFinite(val)) return NaN;
    return negative ? -Math.abs(val) : val;
  }

  function isValidCalendarDate(y, mo, d) {
    if (y < 1990 || y > 2099 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }

  /**
   * Nhận diện ngày tháng VN (dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd, dd/mm/yy)
   */
  function parseVietnameseDate(raw) {
    var s = String(raw || '').trim();
    if (!s) return { iso: '', display: '', quarter: 0 };

    // yyyy-mm-dd hoặc yyyy/mm/dd
    var mIso = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (mIso) {
      var y1 = Number(mIso[1]);
      var mo1 = Number(mIso[2]);
      var d1 = Number(mIso[3]);
      if (isValidCalendarDate(y1, mo1, d1)) {
        var padM1 = String(mo1).padStart(2, '0');
        var padD1 = String(d1).padStart(2, '0');
        return {
          iso: y1 + '-' + padM1 + '-' + padD1,
          display: padD1 + '/' + padM1 + '/' + y1,
          quarter: Math.ceil(mo1 / 3),
        };
      }
    }

    // dd/mm/yyyy hoặc dd-mm-yyyy hoặc dd/mm/yy
    var mVn = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (mVn) {
      var d2 = Number(mVn[1]);
      var mo2 = Number(mVn[2]);
      var y2 = Number(mVn[3]);
      if (y2 < 100) y2 += 2000;
      if (isValidCalendarDate(y2, mo2, d2)) {
        var padM2 = String(mo2).padStart(2, '0');
        var padD2 = String(d2).padStart(2, '0');
        return {
          iso: y2 + '-' + padM2 + '-' + padD2,
          display: padD2 + '/' + padM2 + '/' + y2,
          quarter: Math.ceil(mo2 / 3),
        };
      }
    }

    return { iso: '', display: s, quarter: 0 };
  }

  /**
   * Nhận diện tên ngân hàng / sàn TMĐT từ tiêu đề file, dòng mở đầu hoặc header cột
   */
  function detectSource(preambleText, headers) {
    var hay = removeDiacritics((preambleText || '').slice(0, 800) + ' ' + (headers || []).join(' '));
    if (/vietcombank|\bvcb\b|digibank/.test(hay)) return 'Vietcombank';
    if (/techcombank|\btcb\b/.test(hay)) return 'Techcombank';
    if (/mb\s*bank|\bmbbank\b|quan doi/.test(hay)) return 'MB Bank';
    if (/\bacb\b|a chau/.test(hay)) return 'ACB';
    if (/vietinbank|\bctg\b|cong thuong/.test(hay)) return 'VietinBank';
    if (/\bbidv\b|dau tu va phat trien/.test(hay)) return 'BIDV';
    if (/agribank/.test(hay)) return 'Agribank';
    if (/vpbank|\bvpb\b/.test(hay)) return 'VPBank';
    if (/tpbank|\btpb\b/.test(hay)) return 'TPBank';
    if (/sacombank|\bstb\b/.test(hay)) return 'Sacombank';
    if (/\bshb\b/.test(hay)) return 'SHB';
    if (/tiktok\s*shop|tiktok/.test(hay)) return 'TikTok Shop';
    if (/shopee|spx|seller center/.test(hay)) return 'Shopee';
    if (/lazada/.test(hay)) return 'Lazada';
    return 'Bảng kê chung';
  }

  var EXCLUSION_RULES = [
    {
      category: 'internal',
      label: 'Chuyển khoản nội bộ',
      regex: /(chuyen\s*khoan\s*noi\s*bo|ck\s*noi\s*bo|noi\s*bo|chuyen\s*tien\s*giua|chuyen\s*sang\s*tk|tu\s*tai\s*khoan|internal\s*transfer|tu\s*ck|tai\s*khoan\s*chinh\s*chu)/,
    },
    {
      category: 'capital',
      label: 'Nạp tiền vốn',
      regex: /(nap\s*tien|nap\s*von|nop\s*tien\s*mat|bo\s*sung\s*von|gop\s*von|chuyen\s*von|quy\s*tien\s*mat|nop\s*tien\s*vao\s*tk)/,
    },
    {
      category: 'refund',
      label: 'Hoàn tiền / Hủy đơn',
      regex: /(hoan\s*tien|refund|huy\s*don|tra\s*hang|hoan\s*phi|hoan\s*tra|bo\s*thuong|chargeback|reversal|boi\s*hoan)/,
    },
    {
      category: 'loan',
      label: 'Vay / Trả nợ',
      regex: /(giai\s*ngan|vay\s*von|cho\s*vay|tra\s*no|cho\s*muon|tra\s*tien\s*muon|vay\s*nong|thu\s*hoi\s*no|ung\s*von)/,
    },
    {
      category: 'interest',
      label: 'Lãi ngân hàng / Tiết kiệm',
      regex: /(lai\s*tien\s*gui|lai\s*nhap\s*goc|tien\s*lai\s*tk|tat\s*toan\s*tiet\s*kiem|rut\s*tiet\s*kiem|so\s*tiet\s*kiem|cashback\s*ngan\s*hang|interest)/,
    },
    {
      category: 'personal',
      label: 'Chuyển cá nhân / Lương',
      regex: /(tien\s*luong|tam\s*ung|gui\s*gia\s*dinh|tien\s*sinh\s*hoat|chuyen\s*cho\s*vo|chuyen\s*cho\s*chong|bieu\s*tang|mung\s*cuoi|li\s*xi)/,
    },
  ];

  function detectExclusion(description) {
    var norm = removeDiacritics(description);
    for (var i = 0; i < EXCLUSION_RULES.length; i++) {
      if (EXCLUSION_RULES[i].regex.test(norm)) {
        return {
          excluded: true,
          category: EXCLUSION_RULES[i].category,
          reason: EXCLUSION_RULES[i].label,
        };
      }
    }
    return { excluded: false, category: null, reason: '' };
  }

  function isPlatformText(description, sourceName) {
    var norm = removeDiacritics((description || '') + ' ' + (sourceName || ''));
    return /(shopee|tiktok\s*shop|tiktokshop|lazada|tiki|spx|giao\s*hang\s*nhanh|ghn|ghtk)/.test(norm);
  }

  var HEADER_PATTERNS = {
    date: /(ngay\s*gd|ngay\s*giao\s*dich|ngay\s*hach\s*toan|ngay\s*tao|ngay\s*hoan\s*thanh|posting\s*date|transaction\s*date|trans\s*date|date|ngay)/,
    credit: /(ghi\s*co|so\s*tien\s*co|tien\s*vao|credit|deposit|so\s*tien\s*nhan|so\s*tien\s*thanh\s*toan|doanh\s*thu|thanh\s*tien|tien\s*hang|amount\s*in)/,
    debit: /(ghi\s*no|so\s*tien\s*no|tien\s*ra|debit|withdrawal|chi\s*phi|amount\s*out)/,
    amount: /^(so\s*tien|amount|gia\s*tri|value|tien|money|so\s*tien\s*\(vnd\)|phat\s*sinh)$|(so\s*tien|amount|vnd)/,
    desc: /(noi\s*dung|dien\s*giai|mo\s*ta|description|remark|memo|detail|chi\s*tiet|san\s*pham|ghi\s*chu)/,
    ref: /(ma\s*gd|ma\s*don|so\s*ct|so\s*chung\s*tu|reference|ref|trace|doc\s*no|ma\s*tham\s*chieu)/,
  };

  var NON_AMOUNT_HEADER_EXCLUDE = /(so\s*du|balance|bang\s*chu|in\s*words|ty\s*gia|exchange\s*rate|phi\s*giao\s*dich|bank\s*fee|ma\s*gd|so\s*ct|so\s*chung\s*tu)/;

  function matchHeaderColumns(cells) {
    var map = { date: -1, credit: -1, debit: -1, amount: -1, desc: -1, ref: -1 };
    var score = 0;

    for (var i = 0; i < cells.length; i++) {
      var h = removeDiacritics(cells[i]).trim();
      if (!h) continue;
      var isNonAmount = NON_AMOUNT_HEADER_EXCLUDE.test(h);

      if (map.date === -1 && HEADER_PATTERNS.date.test(h)) {
        map.date = i;
        score += 2;
      } else if (map.credit === -1 && !isNonAmount && HEADER_PATTERNS.credit.test(h)) {
        map.credit = i;
        score += 3;
      } else if (map.debit === -1 && !isNonAmount && HEADER_PATTERNS.debit.test(h)) {
        map.debit = i;
        score += 1;
      } else if (map.desc === -1 && HEADER_PATTERNS.desc.test(h)) {
        map.desc = i;
        score += 2;
      } else if (map.ref === -1 && HEADER_PATTERNS.ref.test(h)) {
        map.ref = i;
        score += 1;
      }
    }
    // Nếu chưa tìm thấy cột credit riêng thì tìm cột amount chung (loại bỏ cột Số dư / Bằng chữ / Tỷ giá / Phí)
    if (map.credit === -1) {
      for (var j = 0; j < cells.length; j++) {
        if (j === map.date || j === map.debit || j === map.desc || j === map.ref) continue;
        var ha = removeDiacritics(cells[j]).trim();
        if (!ha || NON_AMOUNT_HEADER_EXCLUDE.test(ha)) continue;
        if (HEADER_PATTERNS.amount.test(ha)) {
          map.amount = j;
          score += 2;
          break;
        }
      }
    }

    return { map: map, score: score };
  }

  /**
   * Tìm dòng tiêu đề thật sự trong file sao kê (bỏ qua 5-15 dòng giới thiệu ngân hàng VN)
   */
  function findHeaderRow(rows) {
    var limit = Math.min(rows.length, 30);
    var bestIdx = -1;
    var bestMatch = { map: { date: -1, credit: -1, debit: -1, amount: -1, desc: -1, ref: -1 }, score: 0 };
    for (var i = 0; i < limit; i++) {
      if (rows[i].length < 2) continue;
      var m = matchHeaderColumns(rows[i]);
      var hasMoney = m.map.credit !== -1 || m.map.amount !== -1;
      if (hasMoney && m.score > bestMatch.score) {
        bestMatch = m;
        bestIdx = i;
      }
    }
    return { index: bestIdx, map: bestMatch.map, score: bestMatch.score };
  }

  /**
   * Parse toàn bộ văn bản CSV / TSV / dán từ Excel thành danh sách giao dịch TIỀN VÀO
   */
  function parseStatement(rawText, options) {
    var opts = options || {};
    var text = stripBom(rawText);
    if (!text.trim()) {
      return {
        ok: false,
        error: 'Nội dung trống. Hãy tải file CSV/TSV hoặc dán bảng từ Excel.',
        source: 'Bảng kê chung',
        rows: [],
        skippedOutgoing: 0,
        totalRawRows: 0,
      };
    }

    var delimiter = opts.delimiter || detectDelimiter(text);
    var allRows = splitCsvRows(text, delimiter);
    if (allRows.length === 0) {
      return {
        ok: false,
        error: 'Không đọc được dòng dữ liệu nào.',
        source: 'Bảng kê chung',
        rows: [],
        skippedOutgoing: 0,
        totalRawRows: 0,
      };
    }

    var headerInfo = findHeaderRow(allRows);
    var headers = headerInfo.index >= 0 ? allRows[headerInfo.index] : [];
    var dataRows = headerInfo.index >= 0 ? allRows.slice(headerInfo.index + 1) : allRows;
    var colMap = headerInfo.map;

    // Fallback cho dán trực tiếp 3 cột không có dòng tiêu đề: Ngày | Số tiền | Nội dung hoặc Ngày | Nội dung | Số tiền
    if (headerInfo.index === -1) {
      var sample = dataRows[0] || [];
      colMap = { date: 0, credit: -1, debit: -1, amount: -1, desc: -1, ref: -1 };
      for (var c = 0; c < sample.length; c++) {
        var dCheck = parseVietnameseDate(sample[c]);
        if (dCheck.iso && colMap.date === 0 && c > 0) colMap.date = c;
        var aCheck = parseVietnameseAmount(sample[c]);
        if (isFinite(aCheck) && Math.abs(aCheck) >= 100 && colMap.amount === -1 && c !== colMap.date) {
          colMap.amount = c;
        }
      }
      for (var c2 = 0; c2 < sample.length; c2++) {
        if (c2 !== colMap.date && c2 !== colMap.amount) {
          colMap.desc = c2;
          break;
        }
      }
      if (colMap.amount === -1) {
        return {
          ok: false,
          error: 'Không nhận diện được cột Số tiền/Ghi có. Hãy đảm bảo file có cột Ngày, Số tiền (hoặc Ghi có) và Nội dung.',
          source: detectSource('', headers),
          rows: [],
          skippedOutgoing: 0,
          totalRawRows: dataRows.length,
        };
      }
    }

    var preambleText = headerInfo.index > 0
      ? allRows.slice(0, headerInfo.index).map(function (r) { return r.join(' '); }).join(' ')
      : '';
    var detectedSource = opts.sourceName || detectSource(preambleText, headers);
    var results = [];
    var skippedOutgoing = 0;
    var skippedInvalid = 0;

    for (var i = 0; i < dataRows.length; i++) {
      var r = dataRows[i];
      if (!r || r.length < 2) continue;

      var rawDesc = colMap.desc >= 0 ? (r[colMap.desc] || '') : '';
      var rawRef = colMap.ref >= 0 ? (r[colMap.ref] || '') : '';
      var rawDate = colMap.date >= 0 ? (r[colMap.date] || '') : '';

      // Bỏ qua dòng tổng cộng cuối bảng sao kê
      var normRowJoin = removeDiacritics(rawDate + ' ' + rawDesc);
      if (/^(tong\s*cong|total|so\s*du\s*cuoi|closing\s*balance|so\s*du\s*dau|opening\s*balance)/.test(normRowJoin.trim())) {
        continue;
      }

      var amount = NaN;
      if (colMap.credit >= 0) {
        var cred = parseVietnameseAmount(r[colMap.credit]);
        var deb = colMap.debit >= 0 ? parseVietnameseAmount(r[colMap.debit]) : NaN;
        if (isFinite(cred) && cred > 0) {
          amount = cred;
        } else if (isFinite(deb) && deb !== 0) {
          skippedOutgoing++;
          continue;
        } else {
          skippedInvalid++;
          continue;
        }
      } else if (colMap.amount >= 0) {
        var val = parseVietnameseAmount(r[colMap.amount]);
        if (!isFinite(val) || val === 0) {
          skippedInvalid++;
          continue;
        }
        if (val < 0) {
          skippedOutgoing++;
          continue;
        }
        amount = val;
      }

      if (!isFinite(amount) || amount <= 0) {
        skippedInvalid++;
        continue;
      }

      var dateObj = parseVietnameseDate(rawDate);
      var excl = detectExclusion(rawDesc + ' ' + rawRef);
      var isPlat = isPlatformText(rawDesc, detectedSource);

      results.push({
        id: 'tx_' + Date.now().toString(36) + '_' + i,
        dateIso: dateObj.iso,
        dateDisplay: dateObj.display || rawDate,
        quarter: dateObj.quarter || 0,
        amount: Math.round(amount),
        description: rawDesc || rawRef || '(Không có nội dung)',
        ref: rawRef,
        source: detectedSource,
        isPlatform: isPlat,
        excluded: excl.excluded,
        excludeReason: excl.reason,
        excludeCategory: excl.category,
      });
    }

    var includedTotal = 0;
    var excludedTotal = 0;
    var excludedCount = 0;
    for (var k = 0; k < results.length; k++) {
      if (results[k].excluded) {
        excludedCount++;
        excludedTotal += results[k].amount;
      } else {
        includedTotal += results[k].amount;
      }
    }

    return {
      ok: true,
      delimiter: delimiter,
      source: detectedSource,
      headerRowIndex: headerInfo.index,
      columnMap: colMap,
      rows: results,
      totalIncomingCount: results.length,
      excludedCount: excludedCount,
      includedCount: results.length - excludedCount,
      includedTotal: includedTotal,
      excludedTotal: excludedTotal,
      skippedOutgoing: skippedOutgoing,
      skippedInvalid: skippedInvalid,
      totalRawRows: dataRows.length,
    };
  }

  return {
    removeDiacritics: removeDiacritics,
    detectDelimiter: detectDelimiter,
    splitCsvRows: splitCsvRows,
    parseVietnameseAmount: parseVietnameseAmount,
    parseVietnameseDate: parseVietnameseDate,
    detectSource: detectSource,
    detectExclusion: detectExclusion,
    parseStatement: parseStatement,
  };
});
