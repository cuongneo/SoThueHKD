# Chính sách bảo mật — Sổ Thuế HKD (TaxNeo)

## Mô hình bảo mật

- **100% xử lý cục bộ (Client-Side Only):** Ứng dụng không có API lưu trữ dữ liệu tài chính người dùng.
- **CSP chặt chẽ:** Không gọi script/font/analytics từ tên miền bên thứ ba.
- **Chống XSS & CSV Injection:** Toàn bộ nội dung sao kê khi hiển thị đều được thoát ký tự HTML an toàn; khi xuất CSV đều vô hiệu hóa ký tự mở đầu công thức Excel (`=`, `+`, `-`, `@`).
- **Xác thực Pro Offline:** Sử dụng chữ ký số bất đối xứng `ECDSA P-256` (WebCrypto). Kho công khai chỉ chứa Public Key JWK.

## Báo cáo lỗ hổng bảo mật

Nếu phát hiện lỗi bảo mật, vui lòng gửi thông báo riêng tư qua cổng liên hệ chính thức tại https://bio.cuongthethoi.com. Vui lòng không đăng chi tiết khai thác công khai trước khi lỗi được khắc phục.
