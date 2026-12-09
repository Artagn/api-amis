# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `backend/test_sync.js`: test tự chứa (mock MISA, chạy trong thư mục tạm) cho luồng đồng bộ, làm mới token, tổng tiền và chữ ký body gốc.

### Security
- Mọi endpoint `/api/*` (trừ webhook MISA) yêu cầu header `X-API-Key` (`CRM_API_KEY`, tự sinh vào `.env`); CORS giới hạn theo `CORS_ORIGINS`.
- `POST /api/callback` luôn bắt buộc chữ ký HMAC với `MISA_CALLBACK_SECRET`, không còn phụ thuộc `env` lưu trong DB (trước đây có thể đổi `env` sang `test` qua API để gửi callback không chữ ký). Bỏ log chữ ký tính được và toàn bộ payload.
- Simulation Panel chuyển sang endpoint có xác thực `POST /api/orders/:id/simulate-callback`.

### Fixed
- Chặn gửi trùng đơn hàng sang MISA: không gửi lại đơn đã `synced`; đơn đã gửi đang chờ xác nhận chỉ gửi lại khi `force: true` (UI hỏi xác nhận); khóa theo từng đơn cho các yêu cầu đồng thời.
- Trạng thái mới `submitting`/`submitted`: MISA tiếp nhận lệnh `save` không còn bị coi là `synced`; chỉ callback `save_result` mới xác nhận.
- Thống nhất cách tính chiết khấu (`orderMath.js`) cho tổng tiền CRM và chứng từ gửi MISA (trước đây lệch khi chỉ có `discount_rate`).
- Chữ ký webhook được kiểm tra trên body gốc thay vì `JSON.stringify(req.body)`.
- Khi MISA từ chối token (401 / lỗi token), tự lấy token mới và gọi lại một lần.
- Lỗi đồng bộ trả HTTP 502 thay vì 200 kèm `success: false`.
- `crm_db.json` hỏng không còn bị thay bằng DB rỗng (gây mất toàn bộ đơn hàng ở lần ghi kế tiếp); server chặn đọc/ghi (503) và lưu bản sao file hỏng.
- Kiểm tra đầu vào cho đơn hàng, cấu hình và callback: chặn số lượng âm/0, giá trị không phải số, ngày sai, `env` lạ, `order_code` trùng (409), `timestamp` sai hoặc ở quá xa trong tương lai.
- `ENCRYPTION_KEY` sai định dạng giờ báo lỗi rõ ràng khi khởi động.

### Added
- Thêm trường Đơn đặt hàng nâng cao: Người nhận hàng, Diễn giải, Nhân viên bán hàng, Điều khoản thanh toán, Số ngày được nợ, Ngày đơn hàng, Số đơn hàng, Hạn giao hàng.
- Bổ sung chọn Kho hàng (Warehouse) cho từng dòng sản phẩm.
- Tích hợp endpoint `POST /api/callback` nhận webhook từ MISA báo kết quả lệnh `save` bất đồng bộ để cập nhật `sync_status` và `misa_refid`.
- Tích hợp **Simulation Panel** giả lập kết quả giao hàng và trạng thái đơn từ AMIS Kế toán để đồng bộ ngược local.
- Thêm cơ chế Idempotent gán giá trị tuyệt đối cho `quantity_delivered` và tự động tính `quantity_remain`.
- Bổ sung các test tự động và thủ công cho callback.

## [1.0.0] - 2026-06-05

### Added
- Khởi tạo cấu trúc tài liệu dự án bao gồm:
  - [OVERVIEW.md](file:///d:/ONB App/API AMIS/OVERVIEW.md): Tổng quan dự án, kiến trúc hệ thống và bản đồ chỉ dẫn.
  - [CONTINUITY.md](file:///d:/ONB App/API AMIS/CONTINUITY.md): Mô tả kỹ thuật chi tiết, tham chiếu API MISA AMIS và cấu trúc thư mục.
  - [DECISIONS.md](file:///d:/ONB App/API AMIS/DECISIONS.md): Ghi nhận các quyết định thiết kế kiến trúc hệ thống và đánh giá trade-off.
  - [CHANGELOG.md](file:///d:/ONB App/API AMIS/CHANGELOG.md): Nhật ký thay đổi hệ thống.
- Thiết lập kế hoạch triển khai chi tiết cho các cấu phần backend và frontend.

