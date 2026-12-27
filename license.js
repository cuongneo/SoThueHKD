/* TaxNeo v1.0.0 — Xác thực mã mở khóa Pro Offline bằng ECDSA P-256 (WebCrypto)
 * File công khai: CHỈ chứa Public Key JWK. Tuyệt đối không chứa khóa bí mật.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TaxNeoLicense = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  var PREFIX = 'TXN1-';
  var PUBLIC_KEY_JWK = {
  "kty": "EC",
  "crv": "P-256",
  "x": "QfrIoktjALFc7qqIklDiTh9QwJPDgvf1S3y10436o8k",
  "y": "OhC_ZAqNDnfWSIjyKxuYfQ89hAtmp4Dd_Y1MO8M7W5c",
  "ext": true
};

  var _cachedKey = null;

  function getSubtle() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
      return globalThis.crypto.subtle;
    }
    return null;
  }

  function b64urlToBytes(str) {
    var raw = String(str || '');
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) {
      throw new Error('Ký tự base64url không hợp lệ.');
    }
    var normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    var pad = normalized.length % 4;
    if (pad) {
      normalized += new Array(5 - pad).join('=');
    }
    var bytes;
    if (typeof atob === 'function') {
      var binary = atob(normalized);
      bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      var buf = Buffer.from(normalized, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      throw new Error('Trình duyệt không hỗ trợ giải mã base64.');
    }
    // Bắt buộc chuẩn canonical base64url (từ chối sửa bit đệm dư thừa ở cuối chữ ký)
    var checkBin = '';
    for (var j = 0; j < bytes.length; j++) {
      checkBin += String.fromCharCode(bytes[j]);
    }
    var canonical = (typeof btoa === 'function'
      ? btoa(checkBin)
      : Buffer.from(checkBin, 'binary').toString('base64')
    ).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (canonical !== raw) {
      throw new Error('Mã mở khóa không đúng chuẩn canonical base64url.');
    }
    return bytes;
  }

  function bytesToText(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('utf8');
    }
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function textToBytes(text) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text);
    }
    if (typeof Buffer !== 'undefined') {
      var buf = Buffer.from(text, 'utf8');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    throw new Error('Trình duyệt không hỗ trợ mã hóa UTF-8.');
  }

  function importPublicKey(customJwk) {
    var subtle = getSubtle();
    if (!subtle) {
      return Promise.reject(new Error('Trình duyệt chưa hỗ trợ WebCrypto để xác thực khóa offline.'));
    }
    if (!customJwk && _cachedKey) {
      return Promise.resolve(_cachedKey);
    }
    var target = customJwk || PUBLIC_KEY_JWK;
    return subtle
      .importKey(
        'jwk',
        target,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      )
      .then(function (key) {
        if (!customJwk) _cachedKey = key;
        return key;
      });
  }

  function parseCodeFormat(code) {
    var trimmed = String(code || '').trim().replace(/\s+/g, '');
    if (!trimmed) {
      return { ok: false, error: 'Vui lòng dán mã mở khóa TXN1-...' };
    }
    if (trimmed.length > 2048) {
      return { ok: false, error: 'Mã mở khóa vượt quá độ dài hợp lệ.' };
    }
    if (trimmed.indexOf(PREFIX) !== 0) {
      return { ok: false, error: 'Mã mở khóa phải bắt đầu bằng TXN1-' };
    }
    var body = trimmed.slice(PREFIX.length);
    var parts = body.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { ok: false, error: 'Định dạng mã mở khóa không hợp lệ.' };
    }
    if (!/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
      return { ok: false, error: 'Mã mở khóa chứa ký tự không hợp lệ.' };
    }
    return { ok: true, payloadB64: parts[0], sigB64: parts[1], normalized: trimmed };
  }

  function verifyLicense(code, options) {
    var opts = options || {};
    var parsed = parseCodeFormat(code);
    if (!parsed.ok) {
      return Promise.resolve(parsed);
    }
    var sigBytes;
    var payloadBytes;
    try {
      payloadBytes = b64urlToBytes(parsed.payloadB64);
      sigBytes = b64urlToBytes(parsed.sigB64);
    } catch (err) {
      return Promise.resolve({ ok: false, error: 'Không thể giải mã nội dung mã mở khóa.' });
    }
    if (sigBytes.length !== 64) {
      return Promise.resolve({ ok: false, error: 'Chữ ký số không đúng chuẩn ECDSA P-256 (64 bytes).' });
    }
    var signedInput = textToBytes(PREFIX + parsed.payloadB64);
    return importPublicKey(opts.publicKeyJwk)
      .then(function (key) {
        var subtle = getSubtle();
        return subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          sigBytes,
          signedInput
        );
      })
      .then(function (valid) {
        if (!valid) {
          return { ok: false, error: 'Chữ ký số không khớp — mã mở khóa sai hoặc đã bị chỉnh sửa.' };
        }
        var payload;
        try {
          payload = JSON.parse(bytesToText(payloadBytes));
        } catch (err) {
          return { ok: false, error: 'Dữ liệu bên trong mã mở khóa bị lỗi.' };
        }
        if (!payload || payload.iss !== 'TaxNeo' || (payload.plan !== 'PRO' && payload.plan !== 'AGENCY')) {
          return { ok: false, error: 'Mã mở khóa không thuộc gói TaxNeo Pro hoặc Đại Lý.' };
        }
        if (payload.exp && payload.exp !== 'LIFETIME') {
          var expDate = Date.parse(payload.exp);
          if (isNaN(expDate)) {
            return { ok: false, error: 'Ngày hết hạn trên mã mở khóa không hợp lệ.' };
          }
          if (Date.now() > expDate) {
            return { ok: false, error: 'Mã mở khóa đã hết hạn sử dụng.' };
          }
        }
        return {
          ok: true,
          code: parsed.normalized,
          payload: payload,
        };
      })
      .catch(function (err) {
        return { ok: false, error: err && err.message ? err.message : 'Lỗi xác thực mã mở khóa.' };
      });
  }

  return {
    PREFIX: PREFIX,
    PUBLIC_KEY_JWK: PUBLIC_KEY_JWK,
    parseCodeFormat: parseCodeFormat,
    verifyLicense: verifyLicense,
  };
});
