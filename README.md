# Sổ Thuế HKD — TaxNeo v1.0.0

Ứng dụng web **100% Local-First Offline PWA** giúp hộ kinh doanh và cá nhân kinh doanh Việt Nam tự tính thuế giai đoạn **2026–2027**, đọc sao kê ngân hàng & sàn TMĐT ngay trên máy, đối chiếu lệch hóa đơn điện tử theo quý và xuất Sổ doanh thu **S1a-HKD / S2a-HKD** chuẩn Excel tiếng Việt.

- **Dùng ngay (không cần đăng ký):** https://sothue.cuongthethoi.com
- **Chính sách bảo mật:** https://sothue.cuongthethoi.com/privacy.html
- **Cổng liên hệ chính thức:** https://bio.cuongthethoi.com

## Điểm nổi bật

- **100% Offline trên thiết bị:** Toàn bộ file sao kê ngân hàng, doanh thu và hóa đơn chỉ xử lý trong trình duyệt (`IndexedDB` / `localStorage`), **0 byte gửi lên máy chủ**.
- **Nghiệp vụ 2026–2027 linh hoạt:**
  - Mặc định ngưỡng miễn thuế GTGT & TNCN **1 tỷ đồng/năm**, có dropdown mô phỏng các ngưỡng khác và công tắc khấu trừ tại nguồn của sàn TMĐT.
  - 5 nhóm ngành nghề theo Thông tư 40 (cho phép sửa tay % đặc thù).
  - **So sánh 2 cách tính thuế TNCN 2027** (tính % doanh thu vs tính trên lợi nhuận thực tế `Doanh thu − Chi phí hợp lệ × thuế suất`), tự tính điểm hòa vốn hóa đơn đầu vào.
- **Bộ đọc sao kê thông minh:** Hỗ trợ CSV, TSV và dán bảng trực tiếp từ Excel của Vietcombank, Techcombank, MB Bank, ACB, VietinBank, BIDV, Shopee, TikTok Shop; tự gợi ý loại trừ chuyển khoản nội bộ, nạp vốn, hoàn tiền, vay/trả nợ.
- **Đối chiếu lệch hóa đơn Q1–Q4:** Báo đèn Xanh / Vàng / Đỏ trực quan.
- **Xuất sổ lưu trữ chuẩn Việt Nam:** File `.CSV` UTF-8 with BOM (mở thẳng Excel không lỗi font, chống CSV injection) và chế độ In PDF A4 có dòng ký tên.
- **3 gói linh hoạt (100% Offline ECDSA P-256):** **Miễn phí (`0đ`)** cho hộ nhỏ · **Hộ KD / Shop Sàn Pro (`199.000đ` mua đứt, tối đa 3 cửa hàng)** · **Đại Lý / Kế Toán Dịch Vụ (`990.000đ` mua đứt, không giới hạn số Hộ KD khách hàng)**.

## Kho công khai Kiểu A

Kho lưu trữ này chỉ chứa mã nguồn web tĩnh công khai (`HTML/CSS/JS/SVG/PNG` và tài nguyên PWA). Mọi khóa ký mã mở khóa bản Pro (`ECDSA P-256`) và hạ tầng triển khai đều nằm ngoài kho công khai.

## Hệ sinh thái phần mềm NeoC

- ☁️ [KeepDriveNeo v3.3.10](https://keepdriveneo.cuongthethoi.com) — Quản lý & chuyển Google Drive / Đa Cloud cục bộ (Windows & macOS).
- 🧹 [SweepNeo v1.2.3](https://sweepneo.cuongthethoi.com) — Dọn rác máy tính an toàn vào Thùng rác (Windows & macOS).
- ✅ [TickNeo v2.4.1](https://tickneo.cuongthethoi.com) — Nhắc việc AI (`TickAI`) & Quản lý việc hằng ngày (`TickDaily`).
- 🖼️ [FrameNeo v2.1.0](https://frameneo.cuongthethoi.com) — Khung ảnh số Google Photos (Android 5.0+ & iPhone/iPad PWA).
- 🛡️ [ScreenShield Neo v1.0.0](https://screenshield.cuongthethoi.com) — Tiện ích Chrome Web Store & Edge Add-ons làm mờ dữ liệu nhạy cảm khi chia sẻ màn hình (100% Offline).
- 🌐 [cuongthethoi.com](https://www.cuongthethoi.com) · 🔗 [bio.cuongthethoi.com](https://bio.cuongthethoi.com)

## Miễn trừ trách nhiệm

Công cụ hỗ trợ ghi chép sổ doanh thu, đối chiếu sao kê cục bộ và ước tính thuế tham khảo theo quy định hiện hành 2026–2027; không thay thế phần mềm phát hành hóa đơn điện tử hay tư vấn thuế chính thức từ cơ quan Thuế.
