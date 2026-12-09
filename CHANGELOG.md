# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Trang **Báo Cáo** bán hàng: lọc theo kỳ (tháng này, tháng trước, quý, năm, tất cả hoặc tự chọn ngày); 4 chỉ số tổng (doanh số, số đơn, giá trị đơn trung bình, còn phải thu); tỷ lệ đã thu; biểu đồ doanh số theo ngày (kỳ ≤ 62 ngày) hoặc theo tháng, có bảng số liệu; xếp hạng theo khách hàng, sản phẩm, nhân viên. Nút **Xuất Excel** tải file 6 sheet. API: `GET /api/reports/sales` và `GET /api/reports/sales/export` (`?from=&to=` dạng YYYY-MM-DD).
- File Excel mẫu cho sổ phụ (`frontend/public/mau-so-phu-ngan-hang.xlsx`), tải từ nút **Tải file mẫu** trong cửa sổ Nhập sổ phụ. Sheet đầu chỉ có dòng tiêu đề (cột ngày định dạng văn bản để Excel không đảo ngày/tháng), sheet thứ hai có hướng dẫn và ví dụ. Sinh lại bằng `node scripts/make-statement-template.mjs`.
- Nút **Kiểm tra kết nối** trong Cài đặt thử ngay thông tin đang nhập trong form mà không lưu (`POST /api/config/test` nhận `{ app_id, access_code, org_company_code, env }`). Nhập sai không còn ghi đè cấu hình đang chạy tốt; gọi không kèm body thì vẫn kiểm tra cấu hình đã lưu.
- `run.bat` chạy một lần là dùng được (`scripts/setup.mjs`): kiểm tra Node, tự cài thư viện khi cần, tạo `backend/.env` và API key, khởi động backend + frontend rồi mở trình duyệt. `.gitattributes` giữ CRLF cho file `.bat`.
- **Thanh toán & đối chiếu** (trang "Thanh Toán"):
  - Tài khoản nhận tiền (ngân hàng theo mã BIN NAPAS, số tài khoản, chủ tài khoản, tài khoản mặc định).
  - VietQR cho từng đơn (`GET /api/orders/:id/payment-qr`): quét bằng app ngân hàng sẽ điền sẵn tài khoản, số tiền còn phải thu và nội dung là mã đơn. Mã được sinh ngay trong CRM, không gọi dịch vụ ngoài. Có nút QR ở trang Đơn hàng.
  - Nhập sổ phụ theo từng tài khoản từ Excel (.xlsx, .xls) hoặc CSV: tự nhận dòng tiêu đề và các cột, cho chỉnh lại cột trước khi nhập. Chỉ lấy giao dịch tiền vào, bỏ dòng trùng khi nhập lại, có lịch sử nhập và xoá được lần nhập sai.
  - Đối chiếu tự động theo mã đơn trong nội dung chuyển khoản (bỏ qua dấu "-", khoảng trắng; một giao dịch trả cho nhiều đơn được chia theo số còn phải thu), ghép tay với một hoặc nhiều đơn, huỷ ghép, đánh dấu "không phải thanh toán đơn hàng" kèm lý do.
  - Trạng thái thanh toán của đơn: chưa thanh toán, một phần, đã thanh toán, thừa.
  - `backend/test_payments.js`: test cho VietQR, đọc sổ phụ và đối chiếu.
- Đơn chờ MISA xác nhận quá `SUBMITTED_STALE_HOURS` giờ (mặc định 24) được đánh dấu "Quá hạn": có banner trên Dashboard và bộ lọc riêng ở trang Đơn hàng.
- Xác nhận thủ công "Đã có trên MISA" (`POST /api/orders/:id/confirm-misa`), kèm số chứng từ và ghi chú, dùng khi webhook không về.
- Sửa đơn (`PUT /api/orders/:id`) và huỷ đơn có lý do (`POST /api/orders/:id/cancel`), chỉ khi đơn chưa gửi sang MISA. Đơn huỷ được giữ lại, không xoá, không gửi sang MISA được nữa và không tính vào thống kê Dashboard.
- Lịch sử thao tác cho từng đơn (tạo, sửa, huỷ, gửi MISA, callback, xác nhận thủ công), hiện trong phần chi tiết đơn.
- Tồn kho theo từng kho (`balances_by_stock`). Form đơn hàng hiện tồn của kho đã chọn, cộng gộp số lượng khi một mặt hàng nằm ở nhiều dòng, và hỏi xác nhận trước khi lưu đơn vượt tồn.
- `backend/test_order_ops.js`: test cho sửa, huỷ, xác nhận thủ công, đơn quá hạn, lịch sử và tồn kho theo kho.
- `README.md` ở thư mục gốc (cài đặt, cấu hình, kiểm thử) và CI GitHub Actions (test backend, lint + build frontend).
- `npm test` cho backend. Các test chạy trong thư mục tạm riêng (`test_isolate.js`): không còn xoá `crm_db.json`/`.env` thật, `test_callback.js` không cần server chạy sẵn.
- `backend/test_sync.js`: test tự chứa (mock MISA, chạy trong thư mục tạm) cho luồng đồng bộ, làm mới token, tổng tiền và chữ ký body gốc.

### Security
- Mọi endpoint `/api/*` (trừ webhook MISA) yêu cầu header `X-API-Key` (`CRM_API_KEY`, tự sinh vào `.env`); CORS giới hạn theo `CORS_ORIGINS`.
- `POST /api/callback` luôn bắt buộc chữ ký HMAC với `MISA_CALLBACK_SECRET`, không còn phụ thuộc `env` lưu trong DB (trước đây có thể đổi `env` sang `test` qua API để gửi callback không chữ ký). Bỏ log chữ ký tính được và toàn bộ payload.
- Simulation Panel chuyển sang endpoint có xác thực `POST /api/orders/:id/simulate-callback`.

### Changed
- `misaClient.js`: gộp 5 vòng lặp phân trang gần giống nhau thành `fetchAllPages`. Khách hàng và nhân viên dùng chung một lần tải danh sách đối tượng (`getAccountObjects`). Cache MISA, vật tư và tồn kho được tải song song.
- Frontend: hết toàn bộ lỗi ESLint (15 lỗi): bỏ import thừa, khai báo hàm trước khi effect dùng, thay các effect chỉ để suy ra state bằng event handler, tải dữ liệu lúc mount bằng promise có huỷ khi unmount.
- Link trong tài liệu chuyển từ `file:///d:/...` sang đường dẫn tương đối, sửa các anchor sai.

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
  - [OVERVIEW.md](OVERVIEW.md): Tổng quan dự án, kiến trúc hệ thống và bản đồ chỉ dẫn.
  - [CONTINUITY.md](CONTINUITY.md): Mô tả kỹ thuật chi tiết, tham chiếu API MISA AMIS và cấu trúc thư mục.
  - [DECISIONS.md](DECISIONS.md): Ghi nhận các quyết định thiết kế kiến trúc hệ thống và đánh giá trade-off.
  - [CHANGELOG.md](CHANGELOG.md): Nhật ký thay đổi hệ thống.
- Thiết lập kế hoạch triển khai chi tiết cho các cấu phần backend và frontend.

