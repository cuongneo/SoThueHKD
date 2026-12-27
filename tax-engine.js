/* TaxNeo v1.0.0 — Công cụ tính thuế Hộ kinh doanh Việt Nam 2026–2027 (Pure JS)
 * Dùng chung trên trình duyệt và kiểm thử Node.js.
 * KHÔNG phụ thuộc DOM hay mạng ngoài.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TaxNeoEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  var DEFAULT_THRESHOLD = 1000000000; // 1.000.000.000 ₫ / năm
  var DEFAULT_INCOME_TAX_RATE = 15; // 15% trên Thu nhập chịu thuế (tham khảo 2027)
  var HIGH_REVENUE_CAP = 10000000000; // 10 tỷ đồng / năm

  // 5 nhóm ngành nghề theo Thông tư 40/2021/TT-BTC & quy định GTGT/TNCN 2026–2027
  var BUSINESS_SECTORS = [
    {
      id: 'phan_phoi',
      code: '01',
      name: 'Phân phối, cung cấp hàng hóa',
      examples: 'Bán buôn, bán lẻ, tạp hóa, shop thời trang, nhà thuốc, bán hàng online...',
      vatRate: 1.0,
      tncnRate: 0.5,
      note: 'Tỷ lệ phổ biến nhất cho tiểu thương & shop TMĐT nhập hàng về bán lại.',
    },
    {
      id: 'dich_vu',
      code: '02',
      name: 'Dịch vụ, xây dựng không bao thầu NVL',
      examples: 'Spa, cắt tóc, tư vấn, sửa chữa, homestay, thiết kế, giảng dạy...',
      vatRate: 5.0,
      tncnRate: 2.0,
      note: 'Áp dụng cho ngành nghề bán công sức/dịch vụ là chính, không kèm bán hàng hóa lớn.',
    },
    {
      id: 'san_xuat',
      code: '03',
      name: 'Sản xuất, vận tải, dịch vụ gắn hàng hóa, ăn uống',
      examples: 'Quán phở, quán ăn, nhà hàng, cà phê, tiệm bánh, xưởng gia công, vận chuyển...',
      vatRate: 3.0,
      tncnRate: 1.5,
      note: 'Bao gồm ngành ăn uống chế biến tại chỗ (quán phở, cơm, trà sữa) & vận tải.',
    },
    {
      id: 'cho_thue',
      code: '04',
      name: 'Cho thuê tài sản',
      examples: 'Cho thuê nhà ở, phòng trọ, mặt bằng kinh doanh, xe máy, ô tô...',
      vatRate: 5.0,
      tncnRate: 5.0,
      note: 'Tổng tỷ lệ tham khảo 10% (GTGT 5% + TNCN 5%) khi vượt ngưỡng chịu thuế.',
    },
    {
      id: 'khac',
      code: '05',
      name: 'Hoạt động kinh doanh khác',
      examples: 'Đại lý xổ số, bảo hiểm, tiếp thị liên kết, dịch vụ đặc thù khác...',
      vatRate: 2.0,
      tncnRate: 1.0,
      note: 'Một số nhóm đặc thù có TNCN 0,5% — bạn có thể tự sửa % GTGT/TNCN ngay bên dưới.',
    },
  ];

  var SECTOR_MAP = {};
  for (var i = 0; i < BUSINESS_SECTORS.length; i++) {
    SECTOR_MAP[BUSINESS_SECTORS[i].id] = BUSINESS_SECTORS[i];
  }

  function toNum(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return 0;
    return n;
  }

  function getSector(sectorId) {
    return SECTOR_MAP[sectorId] || BUSINESS_SECTORS[0];
  }

  function roundVnd(v) {
    return Math.round(toNum(v));
  }

  /**
   * Nhân tiền VND với tỷ lệ % rồi làm tròn half-up chính xác tuyệt đối (tránh sai số IEEE-754)
   */
  function mulPercentRoundVnd(baseVnd, ratePct) {
    var baseInt = Math.round(toNum(baseVnd));
    var r = Number(ratePct);
    if (!isFinite(r) || r <= 0 || baseInt <= 0) return 0;
    if (typeof BigInt === 'function') {
      // Scale ratePct by 10,000 (supports up to 4 decimal places like 1.2550%) -> divide by 1,000,000
      var scaledRate = BigInt(Math.round(r * 10000));
      var prod = BigInt(baseInt) * scaledRate;
      return Number((prod + BigInt(500000)) / BigInt(1000000));
    }
    return Math.round((baseInt * Math.round(r * 10000)) / 1000000);
  }

  function formatVnd(amount) {
    var n = Math.round(Number(amount) || 0);
    var sign = n < 0 ? '-' : '';
    var absStr = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + absStr + ' ₫';
  }

  function formatCompactVnd(amount) {
    var n = Number(amount) || 0;
    var sign = n < 0 ? '-' : '';
    var abs = Math.abs(n);
    if (abs >= 1000000000) {
      return sign + (abs / 1000000000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',') + ' tỷ';
    }
    if (abs >= 1000000) {
      return sign + (abs / 1000000).toFixed(1).replace(/\.0$/, '').replace('.', ',') + ' tr';
    }
    return formatVnd(n);
  }

  /**
   * Tính thuế GTGT & TNCN theo phương pháp tỷ lệ % trên doanh thu (2026–2027)
   * @param {object} input
   *   - revenueStore {number}: Doanh thu tại cửa hàng / tiền mặt
   *   - revenueBank {number}: Doanh thu chuyển khoản ngân hàng
   *   - revenueCash {number}: Doanh thu tiền mặt ghi sổ (tùy chọn tách riêng)
   *   - revenuePlatform {number}: Doanh thu sàn TMĐT (Shopee / TikTok Shop)
   *   - sectorId {string}: id trong BUSINESS_SECTORS
   *   - customVatRate {number|null}: tỷ lệ GTGT sửa tay (%)
   *   - customTncnRate {number|null}: tỷ lệ TNCN sửa tay (%)
   *   - threshold {number}: ngưỡng miễn thuế năm (mặc định 1 tỷ)
   *   - platformWithheld {boolean}: sàn TMĐT đã khấu trừ thuế tại nguồn
   *   - tncnBaseMode {'excess'|'full'}: tính TNCN trên phần vượt ngưỡng hay toàn bộ
   *   - vatBaseMode {'full'|'excess'}: tính GTGT trên toàn bộ doanh thu hay phần vượt ngưỡng
   */
  function calculateAnnualTax(input) {
    var opts = input || {};
    var sector = getSector(opts.sectorId);
    var vatRate = opts.customVatRate !== null && opts.customVatRate !== undefined && opts.customVatRate !== ''
      ? Math.max(0, Math.min(100, Number(opts.customVatRate)))
      : sector.vatRate;
    var tncnRate = opts.customTncnRate !== null && opts.customTncnRate !== undefined && opts.customTncnRate !== ''
      ? Math.max(0, Math.min(100, Number(opts.customTncnRate)))
      : sector.tncnRate;
    if (!isFinite(vatRate)) vatRate = sector.vatRate;
    if (!isFinite(tncnRate)) tncnRate = sector.tncnRate;

    var threshold = opts.threshold !== undefined && opts.threshold !== null && opts.threshold !== ''
      ? Math.max(0, Number(opts.threshold))
      : DEFAULT_THRESHOLD;
    if (!isFinite(threshold)) threshold = DEFAULT_THRESHOLD;

    var revStore = roundVnd(opts.revenueStore);
    var revBank = roundVnd(opts.revenueBank);
    var revCash = roundVnd(opts.revenueCash);
    var revPlatform = roundVnd(opts.revenuePlatform);
    var totalRevenue = revStore + revBank + revCash + revPlatform;

    var isExempt = totalRevenue <= threshold;
    var needsEInvoice = totalRevenue > threshold;
    var ledgerForm = isExempt ? 'S1a-HKD' : 'S2a-HKD';
    var progressPct = threshold > 0 ? Math.min(999, (totalRevenue / threshold) * 100) : 100;

    var tncnBaseMode = opts.tncnBaseMode === 'full' ? 'full' : 'excess';
    var vatBaseMode = opts.vatBaseMode === 'excess' ? 'excess' : 'full';
    var platformWithheld = Boolean(opts.platformWithheld);

    var vatBase = 0;
    var tncnBase = 0;
    var grossVat = 0;
    var grossTncn = 0;
    var platformVatEstimated = 0;
    var platformTncnEstimated = 0;

    if (!isExempt) {
      vatBase = vatBaseMode === 'excess' ? Math.max(0, totalRevenue - threshold) : totalRevenue;
      tncnBase = tncnBaseMode === 'full' ? totalRevenue : Math.max(0, totalRevenue - threshold);

      grossVat = mulPercentRoundVnd(vatBase, vatRate);
      grossTncn = mulPercentRoundVnd(tncnBase, tncnRate);

      if (platformWithheld && revPlatform > 0 && totalRevenue > 0) {
        if (typeof BigInt === 'function') {
          var bPlat = BigInt(revPlatform);
          var bTot = BigInt(totalRevenue);
          if (bPlat > bTot) bPlat = bTot;
          platformVatEstimated = Number((BigInt(grossVat) * bPlat + bTot / BigInt(2)) / bTot);
          platformTncnEstimated = Number((BigInt(grossTncn) * bPlat + bTot / BigInt(2)) / bTot);
        } else {
          var platformShare = Math.min(1, revPlatform / totalRevenue);
          platformVatEstimated = roundVnd(grossVat * platformShare);
          platformTncnEstimated = roundVnd(grossTncn * platformShare);
        }
      }
    }

    var payableVat = Math.max(0, grossVat - platformVatEstimated);
    var payableTncn = Math.max(0, grossTncn - platformTncnEstimated);
    var totalGrossTax = grossVat + grossTncn;
    var totalPlatformWithheld = platformVatEstimated + platformTncnEstimated;
    var totalPayableTax = payableVat + payableTncn;
    var effectiveRate = totalRevenue > 0 ? (totalGrossTax / totalRevenue) * 100 : 0;

    var statusCode = 'exempt';
    var statusTitle = 'Thuộc ngưỡng miễn thuế GTGT & TNCN (0 ₫)';
    var statusAdvice = 'Vẫn cần ghi chép Sổ doanh thu (' + ledgerForm + ') và thông báo doanh thu thực tế định kỳ với Cơ quan Thuế.';
    if (!isExempt && totalRevenue > HIGH_REVENUE_CAP) {
      statusCode = 'high';
      statusTitle = 'Doanh thu vượt 10 tỷ/năm — Chế độ sổ sách & hóa đơn đầy đủ';
      statusAdvice = 'Bắt buộc dùng Hóa đơn điện tử (máy tính tiền / có mã CQT) và lưu chứng từ chi phí đầu vào theo chế độ mới 2027.';
    } else if (!isExempt) {
      statusCode = 'taxable';
      statusTitle = 'Vượt ngưỡng — Bắt buộc sử dụng Hóa đơn điện tử';
      statusAdvice = 'Áp dụng Hóa đơn điện tử (khởi tạo từ máy tính tiền hoặc có mã Cơ quan Thuế), lưu Sổ ' + ledgerForm + ' tối thiểu 5 năm.';
    } else if (threshold > 0 && progressPct >= 85) {
      statusCode = 'near';
      statusTitle = 'Sắp chạm ngưỡng miễn thuế (' + progressPct.toFixed(1).replace('.', ',') + '%)';
      statusAdvice = 'Hiện tại vẫn thuộc diện 0 ₫ nhưng chỉ còn cách ngưỡng ' + formatVnd(threshold - totalRevenue) + '. Nên chuẩn bị sẵn Hóa đơn điện tử.';
    }

    return {
      sector: sector,
      vatRate: vatRate,
      tncnRate: tncnRate,
      combinedRate: Number((vatRate + tncnRate).toFixed(4)),
      threshold: threshold,
      revenueStore: revStore,
      revenueBank: revBank,
      revenueCash: revCash,
      revenuePlatform: revPlatform,
      totalRevenue: totalRevenue,
      excessRevenue: Math.max(0, totalRevenue - threshold),
      isExempt: isExempt,
      needsEInvoice: needsEInvoice,
      ledgerForm: ledgerForm,
      progressPct: progressPct,
      vatBaseMode: vatBaseMode,
      tncnBaseMode: tncnBaseMode,
      vatBase: vatBase,
      tncnBase: tncnBase,
      grossVat: grossVat,
      grossTncn: grossTncn,
      platformWithheld: platformWithheld,
      platformVatEstimated: platformVatEstimated,
      platformTncnEstimated: platformTncnEstimated,
      totalPlatformWithheld: totalPlatformWithheld,
      payableVat: payableVat,
      payableTncn: payableTncn,
      totalGrossTax: totalGrossTax,
      totalPayableTax: totalPayableTax,
      effectiveRate: effectiveRate,
      statusCode: statusCode,
      statusTitle: statusTitle,
      statusAdvice: statusAdvice,
      licenseFee: 0, // Bãi bỏ lệ phí môn bài từ 01/01/2026
    };
  }

  /**
   * So sánh 2 cách tính thuế TNCN 2027 (áp dụng nổi bật cho hộ > 1 tỷ đến 10 tỷ/năm)
   */
  function compareTncn2027(input) {
    var opts = input || {};
    var annual = calculateAnnualTax(opts);
    var totalRevenue = annual.totalRevenue;
    var validCost = toNum(opts.validCost);
    var incomeTaxRate = opts.incomeTaxRate !== undefined && opts.incomeTaxRate !== null && opts.incomeTaxRate !== ''
      ? Math.max(1, Math.min(50, Number(opts.incomeTaxRate)))
      : DEFAULT_INCOME_TAX_RATE;
    if (!isFinite(incomeTaxRate)) incomeTaxRate = DEFAULT_INCOME_TAX_RATE;

    var method1Tncn = annual.grossTncn; // theo % doanh thu
    var profit = Math.max(0, totalRevenue - validCost);
    var isNegativeOrZeroProfit = validCost >= totalRevenue;
    var method2Tncn = annual.isExempt ? 0 : mulPercentRoundVnd(profit, incomeTaxRate);

    var diff = method1Tncn - method2Tncn; // > 0 => Cách 2 tiết kiệm hơn
    var recommended = 'exempt';
    var summary = 'Doanh thu đang trong ngưỡng miễn thuế (' + formatVnd(annual.threshold) + '/năm) nên cả 2 cách đều là 0 ₫.';

    // Điểm hòa vốn chi phí hợp lệ: (R - C) * (incomeTaxRate/100) = method1Tncn
    // => C = R - method1Tncn / (incomeTaxRate/100)
    var breakevenCost = 0;
    var additionalCostNeeded = 0;
    if (!annual.isExempt && incomeTaxRate > 0) {
      breakevenCost = Math.max(0, Math.round(totalRevenue - method1Tncn / (incomeTaxRate / 100)));
      additionalCostNeeded = Math.max(0, breakevenCost - validCost);

      if (diff > 0) {
        recommended = 'income';
        summary = 'Cách 2 (trên lợi nhuận thực tế) đang có lợi hơn, tiết kiệm khoảng ' + formatVnd(diff) + '/năm nếu giữ đủ hóa đơn chi phí đầu vào hợp lệ.';
      } else if (diff < 0) {
        recommended = 'revenue';
        summary = 'Cách 1 (tính % trực tiếp trên doanh thu) đang rẻ hơn ' + formatVnd(-diff) + '/năm. Muốn Cách 2 lợi hơn, cần gom thêm hơn ' + formatVnd(additionalCostNeeded) + ' hóa đơn đầu vào hợp lệ.';
      } else {
        recommended = 'tie';
        summary = 'Hai cách tính cho kết quả tương đương. Cách 1 đơn giản hơn vì không phải giải trình hóa đơn chi phí đầu vào.';
      }
    }

    return {
      annual: annual,
      totalRevenue: totalRevenue,
      validCost: validCost,
      profit: profit,
      profitMarginPct: totalRevenue > 0 ? (profit / totalRevenue) * 100 : 0,
      isNegativeOrZeroProfit: isNegativeOrZeroProfit,
      incomeTaxRate: incomeTaxRate,
      method1Tncn: method1Tncn,
      method2Tncn: method2Tncn,
      savingWithMethod2: diff,
      breakevenCost: breakevenCost,
      additionalCostNeeded: additionalCostNeeded,
      recommended: recommended,
      summary: summary,
      inTargetBracket: totalRevenue > annual.threshold && totalRevenue <= HIGH_REVENUE_CAP,
      aboveBracket: totalRevenue > HIGH_REVENUE_CAP,
      totalMethod1WithVat: annual.grossVat + method1Tncn,
      totalMethod2WithVat: annual.grossVat + method2Tncn,
    };
  }

  /**
   * Đối chiếu lệch Hóa đơn điện tử vs Tiền bán hàng thực thu theo Quý
   */
  function reconcileQuarter(q) {
    var data = q || {};
    var bankRevenue = toNum(data.bankRevenue);
    var cashRevenue = toNum(data.cashRevenue);
    var platformRevenue = toNum(data.platformRevenue);
    var invoiceIssued = toNum(data.invoiceIssued);
    var tolerance = data.tolerance !== undefined ? toNum(data.tolerance) : 100000;
    var threshold = data.threshold !== undefined ? toNum(data.threshold) : DEFAULT_THRESHOLD;
    var annualTotal = data.annualTotal !== undefined ? toNum(data.annualTotal) : 0;

    var actualTotal = bankRevenue + cashRevenue + platformRevenue;
    var diff = actualTotal - invoiceIssued; // > 0 => thiếu hóa đơn
    var absDiff = Math.abs(diff);
    var diffPct = actualTotal > 0 ? (absDiff / actualTotal) * 100 : 0;

    var level = 'ok';
    var badge = 'Khớp số liệu';
    var message = 'Hóa đơn đã xuất khớp với tiền bán hàng thực thu.';

    if (actualTotal === 0 && invoiceIssued === 0) {
      level = 'empty';
      badge = 'Chưa có số liệu';
      message = 'Nhập doanh thu hoặc nạp sao kê để đối chiếu.';
    } else if (annualTotal > threshold && actualTotal > 0 && invoiceIssued === 0) {
      level = 'danger';
      badge = 'Vượt ngưỡng — Chưa xuất HĐ';
      message = 'Tổng năm đã vượt ' + formatCompactVnd(threshold) + ' nhưng quý này chưa ghi nhận Hóa đơn điện tử (' + formatVnd(actualTotal) + ').';
    } else if (annualTotal > threshold && diff > tolerance && diffPct >= 20 && diff >= 5000000) {
      level = 'danger';
      badge = 'Lệch lớn cần rà soát';
      message = 'Đang thiếu hóa đơn ' + formatVnd(diff) + ' (' + diffPct.toFixed(1).replace('.', ',') + '% thực thu). Nên kiểm tra lại máy tính tiền/bán lẻ.';
    } else if (diff > tolerance) {
      level = 'warn';
      badge = 'Chưa xuất đủ hóa đơn';
      message = 'Tiền thực thu cao hơn hóa đơn ' + formatVnd(diff) + '. Kiểm tra lại khoản cần bổ sung hóa đơn hoặc khoản bị nhập nhầm vốn/nội bộ.';
    } else if (diff < -tolerance) {
      level = 'warn';
      badge = 'Hóa đơn cao hơn thực thu';
      message = 'Hóa đơn cao hơn tiền đã thu ' + formatVnd(absDiff) + '. Có thể do đơn bán chịu, khách trả sau hoặc sàn chưa quyết toán.';
    } else if (annualTotal > threshold * 0.9 && annualTotal <= threshold) {
      level = 'warn';
      badge = 'Sắp chạm ngưỡng';
      message = 'Số liệu quý khớp nhưng cả năm đã đạt >90% ngưỡng ' + formatCompactVnd(threshold) + '. Nên chuẩn bị sẵn HĐĐT.';
    }

    return {
      bankRevenue: bankRevenue,
      cashRevenue: cashRevenue,
      platformRevenue: platformRevenue,
      actualTotal: actualTotal,
      invoiceIssued: invoiceIssued,
      diff: diff,
      absDiff: absDiff,
      diffPct: diffPct,
      level: level,
      badge: badge,
      message: message,
    };
  }

  /**
   * Chống CSV Formula Injection khi mở bằng Microsoft Excel / LibreOffice Calc.
   * Giữ nguyên số hữu hạn (vd: -5000000) để Excel vẫn tính SUM() chính xác.
   */
  function csvCell(value) {
    if (typeof value === 'number' && isFinite(value)) {
      return String(value);
    }
    var s = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u00A0]*[=+\-@|\t\r]/.test(s)) {
      s = "'" + s;
    }
    if (/[",\r\n;]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  /**
   * Xuất CSV UTF-8 with BOM theo mẫu Sổ S1a-HKD hoặc S2a-HKD (Thông tư 152/2025/TT-BTC)
   */
  function buildLedgerCsv(options) {
    var opts = options || {};
    var profile = opts.profile || {};
    var taxSummary = opts.taxSummary || calculateAnnualTax({});
    var entries = Array.isArray(opts.entries) ? opts.entries : [];
    var quarters = Array.isArray(opts.quarters) ? opts.quarters : [];
    var formCode = taxSummary.ledgerForm || 'S1a-HKD';
    var included = entries.filter(function (e) {
      return !e.excluded && toNum(e.amount) > 0;
    });

    var lines = [];
    lines.push([
      'SỔ CHI TIẾT DOANH THU BÁN HÀNG HÓA, DỊCH VỤ (Mẫu ' + formCode + ' - Tham khảo Thông tư 152/2025/TT-BTC)',
    ].map(csvCell).join(','));
    lines.push(['Tên Hộ kinh doanh', profile.name || 'Hộ kinh doanh'].map(csvCell).join(','));
    lines.push(['Mã số thuế / Định danh', profile.taxCode || ''].map(csvCell).join(','));
    lines.push(['Địa chỉ kinh doanh', profile.address || ''].map(csvCell).join(','));
    lines.push(['Ngành nghề chính', taxSummary.sector.name].map(csvCell).join(','));
    lines.push(['Năm kê khai', profile.year || '2026'].map(csvCell).join(','));
    lines.push(['Ngưỡng miễn thuế áp dụng (VNĐ)', Math.round(taxSummary.threshold)].map(csvCell).join(','));
    lines.push(['Tổng doanh thu năm ước tính (VNĐ)', Math.round(taxSummary.totalRevenue)].map(csvCell).join(','));
    lines.push(['Thuế GTGT dự kiến (VNĐ)', Math.round(taxSummary.payableVat)].map(csvCell).join(','));
    lines.push(['Thuế TNCN dự kiến (VNĐ)', Math.round(taxSummary.payableTncn)].map(csvCell).join(','));
    lines.push(['Lưu ý', 'Công cụ hỗ trợ ghi chép & đối chiếu cục bộ; không thay thế HĐĐT hay tư vấn thuế chính thức.'].map(csvCell).join(','));
    lines.push('');

    if (included.length > 0) {
      if (formCode === 'S1a-HKD') {
        lines.push(['STT', 'Ngày tháng', 'Chứng từ / Nguồn', 'Diễn giải', 'Quý', 'Số tiền (VNĐ)', 'Ghi chú'].map(csvCell).join(','));
        for (var idx = 0; idx < included.length; idx++) {
          var row = included[idx];
          lines.push([
            idx + 1,
            row.dateDisplay || row.dateIso || '',
            row.source || row.ref || 'Sao kê',
            row.description || '',
            row.quarter ? 'Q' + row.quarter : '',
            Math.round(toNum(row.amount)),
            row.isPlatform ? 'Sàn TMĐT' : 'Ngân hàng/Tiền vào',
          ].map(csvCell).join(','));
        }
      } else {
        lines.push(['STT', 'Ngày tháng', 'Số chứng từ / Nguồn', 'Diễn giải', 'Nhóm ngành nghề', 'Quý', 'Doanh thu (VNĐ)', 'Tỷ lệ GTGT (%)', 'Tỷ lệ TNCN (%)', 'Kênh'].map(csvCell).join(','));
        for (var j = 0; j < included.length; j++) {
          var item = included[j];
          lines.push([
            j + 1,
            item.dateDisplay || item.dateIso || '',
            item.ref || item.source || 'Sao kê',
            item.description || '',
            taxSummary.sector.name,
            item.quarter ? 'Q' + item.quarter : '',
            Math.round(toNum(item.amount)),
            taxSummary.vatRate,
            taxSummary.tncnRate,
            item.isPlatform ? 'Sàn TMĐT' : 'Chuyển khoản',
          ].map(csvCell).join(','));
        }
      }
      var sumIncluded = included.reduce(function (acc, r) { return acc + roundVnd(r.amount); }, 0);
      if (formCode === 'S1a-HKD') {
        lines.push(['', '', '', 'TỔNG CỘNG GIAO DỊCH TÍNH DOANH THU', '', Math.round(sumIncluded), ''].map(csvCell).join(','));
      } else {
        lines.push(['', '', '', 'TỔNG CỘNG GIAO DỊCH TÍNH DOANH THU', '', '', Math.round(sumIncluded), '', '', ''].map(csvCell).join(','));
      }
    } else {
      lines.push(['Quý', 'Tiền CK / Ngân hàng (VNĐ)', 'Tiền mặt (VNĐ)', 'Sàn TMĐT (VNĐ)', 'Tổng thực thu (VNĐ)', 'Hóa đơn ĐT đã xuất (VNĐ)', 'Chênh lệch (VNĐ)', 'Đánh giá'].map(csvCell).join(','));
      for (var k = 0; k < quarters.length; k++) {
        var q = quarters[k];
        var rec = reconcileQuarter(Object.assign({}, q, {
          threshold: taxSummary.threshold,
          annualTotal: taxSummary.totalRevenue,
        }));
        lines.push([
          'Q' + (k + 1),
          Math.round(rec.bankRevenue),
          Math.round(rec.cashRevenue),
          Math.round(rec.platformRevenue),
          Math.round(rec.actualTotal),
          Math.round(rec.invoiceIssued),
          Math.round(rec.diff),
          rec.badge,
        ].map(csvCell).join(','));
      }
    }

    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  return {
    DEFAULT_THRESHOLD: DEFAULT_THRESHOLD,
    DEFAULT_INCOME_TAX_RATE: DEFAULT_INCOME_TAX_RATE,
    HIGH_REVENUE_CAP: HIGH_REVENUE_CAP,
    BUSINESS_SECTORS: BUSINESS_SECTORS,
    getSector: getSector,
    formatVnd: formatVnd,
    formatCompactVnd: formatCompactVnd,
    calculateAnnualTax: calculateAnnualTax,
    compareTncn2027: compareTncn2027,
    reconcileQuarter: reconcileQuarter,
    csvCell: csvCell,
    buildLedgerCsv: buildLedgerCsv,
  };
});
