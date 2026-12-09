# MISA AMIS Mini CRM - Continuity Ledger

## Documentation Structure
| File | Purpose | Read When |
|---|---|---|
| [OVERVIEW.md](OVERVIEW.md) | Tổng quan hệ thống nhanh (30s) | Bắt đầu tiếp cận dự án |
| [CONTINUITY.md](CONTINUITY.md) | Chi tiết kỹ thuật, API, cấu trúc code | Phát triển, gỡ lỗi (debug), cấu hình |
| [DECISIONS.md](DECISIONS.md) | Lý do đưa ra các quyết định kiến trúc | Thay đổi thiết kế hoặc tối ưu hệ thống |
| [CHANGELOG.md](CHANGELOG.md) | Nhật ký thay đổi qua các phiên bản | Kiểm tra lịch sử cập nhật |

## Update Guidelines
- **Không tạo section theo ngày:** Cập nhật trực tiếp (in-place update) vào các phần tương ứng nếu có sự thay đổi về cấu trúc, logic hoặc thông số cấu hình.
- **Tính năng mới:** Bổ sung vào danh sách TODOs hoặc danh mục Component tương ứng. Ghi nhận tóm tắt thay đổi vào `CHANGELOG.md`.

---

## 1. Project Overview & Constraints
- **Mục tiêu:** Xây dựng một CRM Mini cho phép người dùng cấu hình kết nối MISA AMIS, đồng bộ dữ liệu Khách hàng và Tồn kho từ MISA, lập đơn đặt hàng trực quan và đồng bộ ngược về MISA AMIS Kế toán.
- **Ràng buộc:**
  - Chạy cục bộ trên Windows.
  - Sử dụng tệp JSON (`crm_db.json`) làm cơ sở dữ liệu để chạy ngay lập tức mà không cần cài đặt DBMS.
  - Môi trường MISA API có thể cấu hình linh hoạt (Thử nghiệm / Chính thức).
  - Không sử dụng TailwindCSS (sử dụng Vanilla CSS để tối ưu hóa khả năng kiểm soát và đảm bảo tính thẩm mỹ cao).

---

## 2. Architecture & Components
Hệ thống gồm 2 thành phần chính chạy độc lập:

### Backend (Node.js & Express)
Quản lý database cục bộ, lưu trữ cấu hình kết nối, xử lý logic xác thực API MISA AMIS và làm proxy để tránh lỗi CORS từ phía Frontend.

| Component | File / Path | Chức năng |
|---|---|---|
| **Database Manager** | [db.js](backend/db.js) | Đọc/ghi đồng bộ `crm_db.json`, đảm bảo an toàn luồng ghi. |
| **MISA API Client** | [misaClient.js](backend/misaClient.js) | Xử lý OAuth, tự động làm mới token, gọi APIs MISA. |
| **Server Express** | [server.js](backend/server.js) | Định nghĩa REST APIs cho frontend kết nối. |

### Frontend (React & Vite)
Giao diện người dùng SPA hiện đại, sử dụng phong cách Glassmorphism.

| Component | File / Path | Chức năng |
|---|---|---|
| **Main Application** | [App.jsx](frontend/src/App.jsx) | Điều hướng trang và Layout Sidebar. |
| **Dashboard** | [Dashboard.jsx](frontend/src/pages/Dashboard.jsx) | Trực quan hóa số liệu đơn hàng, cảnh báo tồn kho thấp. |
| **Tạo Đơn Hàng** | [CreateOrder.jsx](frontend/src/pages/CreateOrder.jsx) | Form tạo đơn hàng, tìm kiếm khách hàng & hàng hóa thực tế. |
| **Danh sách Đơn** | [Orders.jsx](frontend/src/pages/Orders.jsx) | Quản lý lịch sử đơn và nút đồng bộ thủ công. |
| **Cài đặt** | [Settings.jsx](frontend/src/pages/Settings.jsx) | Thiết lập kết nối API MISA. |

---

## 3. Tích hợp API MISA AMIS Kế toán

Hệ thống kết nối với máy chủ API của MISA:
- Môi trường thử nghiệm: `https://testactapp.misa.vn`
- Môi trường chính thức: `https://actapp.misa.vn`

### 3.1. Hàm kết nối lấy token (connect)
Dùng để lấy `access_token` phục vụ cho các nghiệp vụ tiếp theo. Hạn dùng token là 12 tiếng.
- **Endpoint:** `POST {APIUrl}/api/oauth/actopen/connect`
- **Body Input:**
```json
{
  "app_id": "<YOUR_MISA_APP_ID>",
  "access_code": "<mã_kết_nối_lấy_từ_giao_diện_amis>",
  "org_company_code": "<mã_domain_dữ_liệu_amis>"
}
```
- **Response Output:**
```json
{
  "Success": true,
  "ErrorCode": null,
  "ErrorMessage": "",
  "Data": "{\"access_token\":\"yBwu+vqRYl...\",\"tenant_code\":\"2LZR868X\",\"app_name\":\"ACT Demo\",\"expired_time\":\"2026-06-05T23:30:00+07:00\",\"expired_time_ticks\":637882057082433281}"
}
```
*Lưu ý:* Trường `Data` trả về dưới dạng chuỗi JSON-stringified, cần parse ra để lấy `access_token` và `expired_time_ticks`.

### 3.2. Hàm lấy danh mục khách hàng & hàng hóa (get_dictionary)
Dùng để tải Khách hàng hoặc Vật tư hàng hóa từ AMIS về CRM.
- **Endpoint:** `POST {APIUrl}/apir/sync/actopen/get_dictionary`
- **Header:** `X-MISA-AccessToken: <access_token>`
- **Body Input:**
```json
{
  "data_type": 1, // 1: Đối tượng (Khách hàng/Nhà cung cấp), 2: Vật tư hàng hóa
  "branch_id": null,
  "skip": 0,
  "take": 100,
  "app_id": "<YOUR_MISA_APP_ID>",
  "last_sync_time": null
}
```
- **Xử lý dữ liệu trả về:**
  - `data_type = 1` (Khách hàng): Lọc mảng `Data` (sau khi parse JSON string) giữ lại các phần tử có `is_customer: true`.
  - `data_type = 2` (Vật tư): Lấy thông tin ID vật tư (`inventory_item_id`), mã (`inventory_item_code`), tên (`inventory_item_name`), đơn vị tính mặc định (`unit_id`, `unit_name`, `unit_price`).

### 3.3. Hàm lấy số lượng tồn kho theo kho (get_list_inventory_balance)
Dùng để lấy số lượng tồn kho thực tế của các vật tư hàng hóa.
- **Endpoint:** `POST {APIUrl}/apir/sync/actopen/get_list_inventory_balance`
- **Header:** `X-MISA-AccessToken: <access_token>`
- **Body Input:**
```json
{
  "app_id": "<YOUR_MISA_APP_ID>",
  "org_company_code": "<mã_domain_dữ_liệu_amis>",
  "stock_id": null,
  "branch_id": null,
  "skip": 0,
  "take": 100,
  "last_sync_time": null
}
```
- **Gộp dữ liệu (Merge):** Dựa vào `inventory_item_id` từ kết quả tồn kho gộp vào danh sách vật tư hàng hóa để hiển thị số lượng tồn kho thực tế (`quantity_balance`) lên UI.

### 3.4. Hàm đồng bộ Đơn đặt hàng (save)
Đẩy đơn đặt hàng đã tạo ở CRM lên hệ thống kế toán AMIS.
- **Endpoint:** `POST {APIUrl}/apir/sync/actopen/save`
- **Header:** `X-MISA-AccessToken: <access_token>`
- **Body Input:**
```json
{
  "app_id": "<YOUR_MISA_APP_ID>",
  "org_company_code": "<mã_domain_dữ_liệu_amis>",
  "voucher": [{
    "voucher_type": 20, // 20: Đơn đặt hàng (sa_order)
    "is_get_new_id": true,
    "org_refid": "<uuid-đơn-hàng-crm>",
    "org_refno": "<mã-số-đơn-hàng-crm>",
    "org_reftype": 3520, // 3520: Loại đơn đặt hàng
    "org_reftype_name": "Đơn đặt hàng",
    "refno_finance": "<mã-số-đơn-hàng-crm>",
    "refid": "<uuid-đơn-hàng-crm>",
    "account_object_id": "<misa-customer-id>",
    "account_object_code": "<misa-customer-code>",
    "account_object_name": "<misa-customer-name>",
    "refdate": "<yyyy-mm-dd>",
    "posted_date": "<yyyy-mm-dd>",
    "currency_id": "VND",
    "exchange_rate": 1.0,
    "total_sale_amount": <tổng_chưa_thuế>,
    "total_sale_amount_oc": <tổng_chưa_thuế>,
    "total_amount": <tổng_thành_tiền>,
    "total_amount_oc": <tổng_thành_tiền>,
    "detail": [{
      "ref_detail_id": "<uuid-chi-tiết>",
      "refid": "<uuid-đơn-hàng-crm>",
      "inventory_item_id": "<misa-item-id>",
      "inventory_item_code": "<misa-item-code>",
      "inventory_item_name": "<misa-item-name>",
      "unit_id": "<misa-unit-id>",
      "unit_name": "<misa-unit-name>",
      "main_unit_id": "<misa-unit-id>",
      "main_unit_name": "<misa-unit-name>",
      "quantity": <số_lượng>,
      "main_quantity": <số_lượng>,
      "unit_price": <đơn_giá>,
      "main_unit_price": <đơn_giá>,
      "amount": <số_lượng * đơn_giá>,
      "amount_oc": <số_lượng * đơn_giá>,
      "main_convert_rate": 1.0,
      "exchange_rate_operator": "*"
    }]
  }]
}
```

### 3.4b. Luồng đồng bộ đơn hàng trong CRM (POST /api/orders/:id/sync)
- **Trạng thái `sync_status`:** `pending` → `submitting` (đang gửi) → `submitted` (MISA đã tiếp nhận lệnh `save`, chờ callback) → `synced` / `failed` (do callback `save_result` quyết định). Lỗi khi gọi `save` → `failed` ngay.
- **Chống tạo chứng từ trùng:**
  - Đơn `synced` không bao giờ được gửi lại (409 `ALREADY_SYNCED`).
  - Đơn `submitted` (hoặc `submitting` còn sót sau khi server dừng đột ngột) chỉ gửi lại khi body có `{ "force": true }`; nếu không → 409 `ALREADY_SUBMITTED`. UI hỏi xác nhận trước khi gửi lại.
  - Hai yêu cầu đồng thời cho cùng một đơn: chỉ một yêu cầu được gửi sang MISA, yêu cầu còn lại nhận 409 `SYNC_IN_PROGRESS`.
- **Lỗi từ MISA** khi gọi `save` → HTTP 502, đơn chuyển `failed` và có thể gửi lại bình thường.
- **Chiết khấu:** `backend/orderMath.js` là nguồn tính duy nhất. Có `discount_amount` > 0 thì dùng nó, nếu không thì tính từ `discount_rate`. Giá trị thực tế được lưu vào từng dòng, nên tổng tiền ở CRM và trên chứng từ gửi MISA luôn khớp.
- **Token bị MISA từ chối** (HTTP 401, hoặc lỗi có chữ "token" trong `ErrorCode`/`ErrorMessage`): token bị hủy, hệ thống lấy token mới và gọi lại **một lần** (`misaPost` trong `misaClient.js`).

### 3.5. Webhook Callback (POST /api/callback)
Được máy chủ MISA Cloud gọi về (hoặc qua công cụ giả lập/tunnel) để thông báo kết quả ghi chứng từ bất đồng bộ hoặc trạng thái giao hàng thực tế.
- **Endpoint:** `POST /api/callback`
- **Headers:** 
  - `x-misa-signature`: Chữ ký HMAC-SHA256 (64 ký tự hex) tính trên **đúng chuỗi byte body nhận được** (không phải JSON đã parse rồi serialize lại) bằng khóa `MISA_CALLBACK_SECRET`. **Luôn bắt buộc**, không phụ thuộc `env` trong DB (giá trị đó có thể đổi qua API nên không được dùng để nới lỏng xác thực). Thiếu `MISA_CALLBACK_SECRET` trên server → endpoint trả 503 và từ chối mọi callback. Endpoint này không yêu cầu `X-API-Key`.
- **Đầu vào mẫu (Save Result):**
```json
{
  "callback_type": "save_result",
  "org_refid": "uuid-đơn-hàng-crm",
  "org_refno": "DH-0001",
  "status": "Success", // "Success" hoặc "Failed"
  "misa_refid": "misa-ref-uuid",
  "error_message": "",
  "timestamp": "2026-06-05T07:46:31.299Z"
}
```
- **Đầu vào mẫu (Delivery Simulation):**
```json
{
  "callback_type": "delivery_sim",
  "org_refid": "uuid-đơn-hàng-crm",
  "order_status": 1, // 1: Đang thực hiện, 2: Hoàn thành, 3: Đã hủy
  "timestamp": "2026-06-05T07:55:00.000Z",
  "items": [
    {
      "item_id": "misa-item-id",
      "quantity_delivered": 4,
      "status": 1
    }
  ]
}
```
- **Logic nghiệp vụ đặc thù:**
  1. **Timing-Safe HMAC Validation:** Đối chiếu chữ ký bằng `crypto.timingSafeEqual`. Thiếu hoặc sai chữ ký → 401 ở mọi môi trường; không fallback về `app_id`.
  1b. **Validation:** `timestamp` phải là ngày giờ hợp lệ và không vượt quá 5 phút so với giờ server; `order_status` ∈ 0..3; `quantity_delivered` ≥ 0. Payload sai → 400.
  2. **Idempotency Check:** Sử dụng timestamp `last_callback_at` được lưu trên đơn hàng để so sánh với trường `timestamp` của payload. Gói tin cũ hơn hoặc bằng thời gian cập nhật trước đó sẽ bị loại bỏ để tránh chồng lấn gói tin (out-of-order).
  3. **Delivery Status Derivation:** Trạng thái giao hàng của đơn hàng (`delivery_status`) tự động suy diễn từ các dòng sản phẩm có số lượng hợp lệ (`quantity > 0`):
     - Giao đủ: Mọi dòng có `quantity_delivered >= quantity` -> `delivery_status = 2` (Đã giao đủ).
     - Chưa giao: Mọi dòng có `quantity_delivered === 0` -> `delivery_status = 0` (Chưa giao).
     - Đang giao: Các trường hợp còn lại -> `delivery_status = 1` (Đang giao).
  4. **Cancelled Order Safeguard:** Webhook callback không được phép ghi đè trạng thái của đơn hàng đã bị hủy trước đó ở CRM (`order_status === 3`).

### 3.6. Giả lập callback (POST /api/orders/:id/simulate-callback)
Dùng cho Simulation Panel trên UI. Cùng định dạng payload và logic xử lý như `/api/callback` (không cần `org_refid`/`org_refno`, lấy từ `:id`), nhưng xác thực bằng `X-API-Key` thay vì chữ ký MISA.

### 3.7. Xác thực API nội bộ
- Mọi endpoint `/api/*` (trừ `POST /api/callback`) yêu cầu header `X-API-Key` khớp `CRM_API_KEY` trong `backend/.env`. Nếu chưa có, server tự sinh khi khởi động lần đầu.
- Frontend hỏi API key một lần và lưu trong `localStorage` của trình duyệt; key không được nhúng vào bản build.
- CORS chỉ cho phép các origin trong `CORS_ORIGINS` (mặc định `http://localhost:5173,http://127.0.0.1:5173`).
- Đầu vào `POST /api/orders` và `POST /api/config` được kiểm tra trong `backend/validation.js` (số lượng > 0, đơn giá ≥ 0, ngày `YYYY-MM-DD`, `env` ∈ test/prod...). `order_code` trùng → 409.

### 3.7b. Vận hành đơn hàng: sửa, huỷ, xác nhận thủ công, lịch sử
- **Sửa đơn** `PUT /api/orders/:id` (body giống `POST /api/orders`): chỉ khi `sync_status` là `pending` hoặc `failed` và đơn chưa huỷ, ngược lại 409 `ORDER_LOCKED`. Sau khi sửa, đơn về `pending`.
- **Huỷ đơn** `POST /api/orders/:id/cancel` body `{ reason }` (bắt buộc): cùng điều kiện như sửa. Đơn chuyển `order_status = 3`, lưu `cancel_reason`/`cancelled_at`, không bị xoá. Đơn huỷ không gửi sang MISA được (409 `ORDER_CANCELLED`). Đơn đã gửi sang MISA phải huỷ chứng từ trên AMIS.
- **Đơn quá hạn**: đơn `submitted` (hoặc `submitting` còn sót sau khi server dừng) chờ quá `SUBMITTED_STALE_HOURS` giờ (mặc định 24) có `is_stale = true`. MISA không có API tra cứu chứng từ nên webhook là tín hiệu duy nhất.
- **Xác nhận thủ công** `POST /api/orders/:id/confirm-misa` body `{ misa_refid?, note? }`: khi kế toán đã thấy chứng từ trên AMIS. Đơn chuyển `synced` với `confirmed_manually = true`. Chỉ áp dụng cho đơn đã từng gửi (`submitted`/`submitting`/`failed`), ngược lại 409 `NOT_SUBMITTED`.
- **Lịch sử**: mỗi đơn có `history: [{ at, action, detail }]` (tối đa 100 mục). `action` ∈ created, edited, cancelled, submit, submit_forced, submitted, submit_failed, callback_confirmed, callback_failed, callback_delivery, manual_confirm.
- `GET /api/orders` trả thêm các trường tính toán (không lưu): `is_stale`, `waiting_hours`, `can_edit`, và `meta.stale_after_hours`.
- **Tồn kho theo kho**: `GET /api/inventory` trả thêm `balances_by_stock: { [stock_id]: số lượng }` bên cạnh tổng `quantity_balance`.

### 3.7c. Thanh toán & đối chiếu sổ phụ (`backend/payments.js`)
- **Dữ liệu** trong `crm_db.json`: `bank_accounts`, `bank_transactions` (chỉ tiền vào; `status` ∈ unmatched / matched / ignored; `allocations: [{ order_id, amount }]`), `statement_batches` (mỗi lần nhập file).
- **VietQR** (`backend/vietqr.js`): chuỗi EMVCo theo chuẩn NAPAS (GUID `A000000727`, dịch vụ `QRIBFTTA`, tiền tệ 704, CRC-16/CCITT-FALSE). Nội dung chuyển khoản = mã đơn đã bỏ dấu, tối đa 25 ký tự. `GET /api/orders/:id/payment-qr?bank_account_id=&amount=` trả `payload` và ảnh PNG (`qr_data_url`). Số tiền mặc định là phần còn phải thu; đơn đã thu đủ → 409 `ALREADY_PAID`.
- **Tài khoản**: `GET/POST /api/bank-accounts`, `PUT/DELETE /api/bank-accounts/:id` (xoá bị chặn khi đã có sổ phụ). `GET /api/banks` trả danh sách BIN phổ biến; ngân hàng khác nhập BIN tay.
- **Nhập sổ phụ** (`backend/statementImport.js`, thư viện SheetJS): gửi file dạng `application/octet-stream` (tối đa 10 MB) tới `POST /api/bank-accounts/:id/statements/preview` (xem trước, đoán dòng tiêu đề/cột) rồi `.../statements/import?mapping=<JSON>&file_name=`. `mapping` = `{ header_row, date, credit, debit, amount, description, reference }` (chỉ số cột, bắt đầu từ 0). Khoá chống trùng: theo số tham chiếu + số tiền, hoặc ngày + số tiền + nội dung. `GET /api/statement-batches`, `DELETE /api/statement-batches/:id` (bị chặn khi có dòng đã ghép).
- **Đối chiếu** (`backend/reconcile.js`): mã đơn được so sau khi bỏ mọi ký tự không phải chữ/số. Tìm thấy đúng 1 mã → ghép toàn bộ số tiền. Nhiều mã và số tiền bằng tổng còn phải thu → chia theo từng đơn. Còn lại để "chưa đối chiếu" kèm gợi ý. Đơn đã huỷ không bao giờ được ghép.
  - `POST /api/bank-transactions/:id/match` `{ allocations, note? }` (tổng phân bổ phải bằng số tiền giao dịch), `/unmatch`, `/ignore` `{ reason }`, `/unignore`; `POST /api/reconciliation/auto-match`; `GET /api/reconciliation/orders`.
  - `GET /api/orders` có thêm `paid_amount`, `remaining_amount`, `payment_status` (unpaid / partial / paid / overpaid, sai lệch ≤ 1đ coi như bằng).
- **File mẫu**: `backend/statementTemplate.js` dựng file, `scripts/make-statement-template.mjs` ghi ra `frontend/public/mau-so-phu-ngan-hang.xlsx` (test 7.3 trong `test_payments.js` báo lỗi nếu file đã commit khác với bộ sinh). Cột: Ngày giao dịch, Số tham chiếu, Số tiền ghi có, Số tiền ghi nợ, Nội dung chuyển khoản.
- Sau này kết nối API ngân hàng chỉ cần tạo `bank_transactions` theo cùng cấu trúc rồi gọi `autoMatchTransactions`.

### 3.7d. Báo cáo bán hàng (`backend/reports.js`)
- `GET /api/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD` (cả hai tuỳ chọn; thiếu thì lấy ngày đơn đầu/cuối). Lọc theo ngày của `order_date`.
- **Doanh số** = `total_amount` (sau chiết khấu dòng). Đơn huỷ (`order_status` 3) không tính, chỉ đếm riêng ở `cancelled_count` / `cancelled_value`.
- **Đã thu** = tổng `allocations` của các giao dịch sổ phụ `matched`, tối đa bằng tổng tiền đơn (tiền thừa không tính là doanh thu). Còn phải thu = doanh số − đã thu.
- Kỳ ≤ 62 ngày thì `timeline` theo ngày, dài hơn thì theo tháng; mọi kỳ trong khoảng đều có dòng, kể cả kỳ không có đơn.
- Trả về `summary`, `timeline`, `customers`, `products`, `employees` (xếp theo doanh số) và `orders` (chi tiết). Đơn không có nhân viên gộp vào "Chưa gán nhân viên".
- `GET /api/reports/sales/export`: cùng tham số, trả về file `.xlsx` gồm 6 sheet (TongQuan, TheoThoiGian, KhachHang, SanPham, NhanVien, ChiTietDon). CORS mở header `Content-Disposition` để trình duyệt đọc được tên file.

### 3.8. Bảo vệ dữ liệu khi `crm_db.json` hỏng
Nếu file DB không parse được, server **không** thay bằng DB rỗng nữa: mọi thao tác đọc/ghi bị chặn (API trả 503), file hỏng được giữ nguyên và một bản sao được lưu thành `crm_db.json.corrupt-<thời gian>`. Sửa hoặc khôi phục file rồi khởi động lại server.

---

## 4. Cấu trúc dữ liệu Database nội bộ (`crm_db.json`)
Cơ sở dữ liệu cục bộ lưu trữ thông tin dưới cấu trúc sau:
```json
{
  "config": {
    "app_id": "<YOUR_MISA_APP_ID>",
    "access_code": "",
    "org_company_code": "",
    "env": "test" // "test" hoặc "prod"
  },
  "auth": {
    "access_token": "",
    "expired_time": "",
    "expired_time_ticks": 0
  },
  "orders": [
    {
      "id": "uuid-xxx-xxx",
      "order_code": "DH-0001",
      "customer_id": "misa-customer-id",
      "customer_name": "Nguyễn Văn A",
      "customer_code": "KH001",
      "order_date": "2026-06-05",
      "total_amount": 1500000,
      
      // Các trường Header mới
      "delivery_date": "2026-06-10",
      "employee_id": "misa-employee-id",
      "employee_code": "NV001",
      "employee_name": "Trần Văn B",
      "payment_term_id": "misa-payment-term-id",
      "payment_term_code": "CK",
      "payment_term_name": "Chuyển khoản 30 ngày",
      "due_day": 30,
      "journal_memo": "Xuất đơn hàng mẫu",
      "receiver": "Nguyễn Thị C",
      
      // Các trường trạng thái đồng bộ & đồng bộ ngược
      "sync_status": "synced", // "pending", "submitting", "submitted", "synced", "failed"
      "sync_error": "",
      "synced_at": "2026-06-05T07:46:31.299Z",
      "misa_refid": "misa-ref-uuid",
      "order_status": 1, // 0: Chưa thực hiện, 1: Đang thực hiện, 2: Hoàn thành, 3: Đã hủy
      "delivery_status": 1, // 0: Chưa giao, 1: Đang giao, 2: Đã giao đủ
      "last_callback_at": "2026-06-05T07:55:00.000Z",
      
      "items": [
        {
          "item_id": "misa-item-id",
          "item_code": "VT01",
          "item_name": "Bánh Chocopie",
          "unit_id": "unit-id",
          "unit_name": "Hộp",
          "quantity": 10,
          "price": 150000,
          "discount_rate": 10,
          "discount_amount": 150000,
          
          // Các trường kho và giao hàng của sản phẩm
          "stock_id": "misa-stock-id",
          "stock_code": "KHO01",
          "stock_name": "Kho hàng Hà Nội",
          "quantity_delivered": 4,
          "quantity_remain": 6,
          "status": 0
        }
      ]
    }
  ]
}
```

---

## 5. Project Directory Structure
```
/API AMIS (Root)
├── OVERVIEW.md
├── CONTINUITY.md
├── DECISIONS.md
├── CHANGELOG.md
├── backend/
│   ├── package.json
│   ├── server.js
│   ├── db.js
│   └── misaClient.js
└── frontend/
    ├── package.json
    ├── index.html
    └── src/
        ├── index.css
        ├── App.jsx
        ├── main.jsx
        └── pages/
            ├── Dashboard.jsx
            ├── CreateOrder.jsx
            ├── Orders.jsx
            └── Settings.jsx
```

---

## 6. Deployment Instructions
### Khởi chạy Backend
1. Di chuyển vào thư mục `/backend`.
2. Chạy lệnh: `npm install` để cài các thư viện cần thiết.
3. Sao chép `.env.example` thành `.env` và đặt `MISA_CALLBACK_SECRET` (nếu nhận webhook từ MISA). `ENCRYPTION_KEY` và `CRM_API_KEY` sẽ tự sinh nếu để trống.
4. Khởi động server: `node server.js` (Server mặc định chạy tại cổng `http://localhost:5000`). Mở UI và nhập giá trị `CRM_API_KEY` khi được hỏi.

### Khởi chạy Frontend
1. Di chuyển vào thư mục `/frontend`.
2. Chạy lệnh: `npm install` để cài đặt thư viện React.
3. Chạy môi trường phát triển: `npm run dev` (Frontend mặc định chạy tại cổng `http://localhost:5173`).
4. Mở trình duyệt truy cập `http://localhost:5173`.

### Kiểm thử
- Backend: `npm test` trong `/backend` chạy `test_db.js`, `test_stampede.js`, `test_sync.js`, `test_order_ops.js`, `test_payments.js`, `test_reports.js`, `test_callback.js`.
  - Mỗi file import `test_isolate.js` **đầu tiên**: tiến trình chuyển sang một thư mục tạm riêng trước khi `db.js` được nạp, nên test không bao giờ đọc, ghi hay xoá `crm_db.json` / `.env` thật. Thư mục tạm bị xoá khi test kết thúc.
  - MISA được giả lập (mock `axios.post`). Server chạy ngay trong tiến trình test trên một cổng ngẫu nhiên, nên không cần mạng hay server đang chạy sẵn.
- Frontend: `npm run lint` và `npm run build` trong `/frontend`.
- CI: `.github/workflows/ci.yml` chạy các lệnh trên cho mỗi pull request và mỗi lần push lên `master`.

---

## 7. Common Issues & Debug Guide (Symptom | Root Cause | Solution)
| Symptom | Root Cause | Solution |
|---|---|---|
| **Lỗi `ExpiredToken`** | Token lưu trữ cục bộ đã hết hạn 12h. | `misaClient.js` tự động phát hiện và gọi Connect lại. Người dùng có thể bấm "Kiểm tra kết nối" trong Settings để ép lấy token mới. |
| **Lỗi `InvalidAppID`** | Sử dụng AppID không chính xác. | Đảm bảo nhập đúng AppID `<YOUR_MISA_APP_ID>` trong cài đặt. |
| **Lỗi CORS trên Trình duyệt** | Gọi API MISA trực tiếp từ Frontend React. | Luôn gọi API MISA thông qua proxy Backend (`http://localhost:5000/api/...`). Không gọi trực tiếp từ client React. |
| **Không lấy được danh sách Khách hàng** | API AMIS Kế toán trả về cả nhân viên và nhà cung cấp. | Đảm bảo đã lọc dữ liệu với thuộc tính `is_customer === true`. |
