# MISA AMIS Mini CRM - Decisions Ledger

## 1. Quyết định 1: Sử dụng JSON File Database làm DB cục bộ

### Decision
Sử dụng tệp tin JSON (`crm_db.json`) được đọc và ghi đồng bộ/bất đồng bộ tại server backend để lưu trữ dữ liệu thay vì sử dụng MySQL, PostgreSQL hay SQLite.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
Khách hàng cần một hệ thống CRM Mini có thể khởi chạy lập tức trên máy Windows cá nhân mà không phải trải qua các bước cài đặt hệ quản trị cơ sở dữ liệu (Database Management System) phức tạp như MySQL hay SQL Server. SQLite mặc dù gọn nhẹ nhưng thường gặp lỗi biên dịch native binary (`node-gyp`) trên Windows khi chạy `npm install` đối với các môi trường thiếu MSBuild/Visual Studio Tools.

### Solution
Tự viết một controller database đơn giản bằng module `fs` của Node.js:
- Đọc file `crm_db.json` vào bộ nhớ khi khởi động server.
- Sử dụng cơ chế ghi đè tệp tin an toàn (ghi vào file tạm rồi đổi tên) để tránh hư hỏng dữ liệu (corruption).
- Dữ liệu có cấu trúc rõ ràng: Cấu hình, Auth Token và danh sách Đơn đặt hàng CRM.

### Trade-offs
**Pros:**
- ✅ Cài đặt siêu tốc: Chỉ cần chạy `npm install` và `node server.js`, không cần cài thêm bất kỳ phần mềm bên ngoài nào.
- ✅ Sao lưu dễ dàng: Chỉ cần copy tệp `crm_db.json` đi nơi khác là hoàn thành sao lưu.
- ✅ Tốc độ đọc ghi cực nhanh đối với dữ liệu nhỏ (phù hợp với quy mô CRM Mini).

**Cons:**
- ❌ Không phù hợp cho ứng dụng lớn, có hàng nghìn lượt truy cập đồng thời hoặc lượng dữ liệu khổng lồ (vượt quá vài chục MB). Tuy nhiên, đây là CRM Mini phục vụ nhu cầu nhỏ nên hoàn toàn chấp nhận được.

---

## 2. Quyết định 2: Node.js Backend đóng vai trò API Proxy & OAuth Client

### Decision
Toàn bộ các tác vụ gọi API sang MISA AMIS (lấy token, tải khách hàng, tải vật tư hàng hóa, đẩy đơn hàng) sẽ được xử lý tại backend, Frontend React chỉ gọi về các endpoint cục bộ của Backend.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
1. **Lỗi CORS:** Các API của MISA AMIS được cấu hình chặn yêu cầu trực tiếp từ trình duyệt (do khác domain), khiến frontend React không thể gọi trực tiếp.
2. **Bảo mật thông tin:** Việc lưu `access_code` và `access_token` ở client-side (trên trình duyệt) rất dễ bị rò rỉ hoặc bị đánh cắp.

### Solution
Xây dựng Express server đóng vai trò trung gian (API Proxy).
- Backend quản lý việc kiểm tra token hết hạn và tự động gia hạn trước khi gọi API nghiệp vụ của MISA.
- Frontend chỉ cần gửi yêu cầu đơn giản về backend `/api/customers`, `/api/inventory` và `/api/orders/:id/sync`.

### Trade-offs
**Pros:**
- ✅ Giải quyết triệt để lỗi CORS của trình duyệt.
- ✅ Bảo mật tuyệt đối thông tin kết nối (`access_code`).
- ✅ Frontend code sạch hơn, chỉ tập trung hiển thị UI/UX và không cần biết logic lấy/gia hạn token của MISA.

**Cons:**
- ❌ Yêu cầu người dùng phải chạy cả 2 tiến trình (backend server và frontend server) lúc phát triển.

---

## 3. Quyết định 3: Thiết kế Giao diện Custom bằng Vanilla CSS kết hợp Google Fonts

### Decision
Không sử dụng các thư viện UI ăn liền hay CSS utility như TailwindCSS. Sử dụng Vanilla CSS viết tay kết hợp hệ thống Design System biến CSS (variables) để xây dựng phong cách Glassmorphism.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** Medium

### Problem
Hệ thống CRM Mini cần gây ấn tượng thị giác mạnh mẽ với người dùng (Wow factor). Sử dụng TailwindCSS đôi khi làm phức tạp hóa quá trình cấu hình file đối với một dự án nhỏ và dễ tạo ra các giao diện rập khuôn, thiếu cá tính.

### Solution
Định nghĩa một hệ thống design token hoàn chỉnh trong `index.css` sử dụng các CSS Variables (màu sắc HSL, hiệu ứng mờ backdrop-filter, bo góc mịn màng). Sử dụng Google Font `Outfit` đem lại cảm giác hiện đại, thanh lịch.

### Trade-offs
**Pros:**
- ✅ Trọng lượng code CSS nhẹ, hiệu năng render tối đa.
- ✅ Dễ dàng tạo các hiệu ứng Glassmorphism phức tạp (nền kính mờ, viền gradient phát sáng nhẹ).
- ✅ Dễ tùy biến giao diện trực tiếp không phụ thuộc compiler.

**Cons:**
- ❌ Thời gian viết CSS ban đầu lâu hơn so với dùng thư viện có sẵn.

---

## 4. Quyết định 4: Mã hóa dữ liệu nhạy cảm bằng AES-256

### Decision
Áp dụng mã hóa AES-256 đối với các trường thông tin nhạy cảm lưu trong DB cục bộ (`crm_db.json`), bao gồm `access_token` và `access_code`. Key mã hóa được lấy từ biến môi trường `ENCRYPTION_KEY` ở file `.env`.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
Lưu plaintext thông tin `access_token` và `access_code` trong tệp JSON file cục bộ có nguy cơ rò rỉ rất cao nếu tệp tin DB bị copy hoặc rò rỉ ra bên ngoài ổ đĩa máy chủ.

### Solution
Sử dụng module `crypto` tích hợp sẵn trong Node.js để mã hóa phần dữ liệu nhạy cảm trước khi lưu xuống đĩa cứng và tự động giải mã khi tải dữ liệu lên bộ nhớ.

### Trade-offs
**Pros:**
- ✅ Nâng cao độ bảo mật cho credential kết nối MISA.
- ✅ Không phụ thuộc vào thư viện bên ngoài.

**Cons:**
- ❌ Cần đảm bảo file `.env` chứa `ENCRYPTION_KEY` được bảo mật cẩn thận và không commit lên Git.

---

## 5. Quyết định 5: Sử dụng Hàng đợi Khóa (Queue-based Mutex) cho ghi DB cục bộ

### Decision
Triển khai cơ chế Mutex dạng Promise queue tự viết trong `db.js` để xếp hàng và tuần tự hóa mọi yêu cầu đọc/ghi dữ liệu vào `crm_db.json`.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
Vì cơ sở dữ liệu là một tệp JSON duy nhất, nếu có nhiều luồng ghi chạy song song (ví dụ: nhiều đơn đặt hàng được gửi lên cùng lúc hoặc đồng thời refresh token), thao tác đọc-sửa-ghi đồng thời có thể gây ghi đè dữ liệu lẫn nhau (race condition) hoặc gây lỗi tệp tin.

### Solution
Xây dựng một hàng đợi Promise đơn giản trong `db.js`. Khi có một thao tác ghi, nó sẽ được nối vào cuối Promise chain hiện tại. Thao tác tiếp theo chỉ chạy khi thao tác trước đã hoàn tất.

### Trade-offs
**Pros:**
- ✅ Tránh triệt để xung đột race condition ghi file.
- ✅ Không cần sử dụng thư viện cồng kềnh bên ngoài.

**Cons:**
- ❌ Tạo ra độ trễ nhỏ do các thao tác ghi phải xếp hàng tuần tự. Tuy nhiên, quy mô CRM Mini có lượng tải thấp nên độ trễ này là không đáng kể.

---

## 6. Quyết định 6: Cơ chế Single-flight Token Refresh

### Decision
Lưu trữ Promise của yêu cầu kết nối đang thực thi (`activeRefreshPromise`) tại `misaClient.js`. Nếu có yêu cầu lấy token mới khi yêu cầu trước đó chưa hoàn thành, các luồng gọi sau sẽ dùng chung kết quả của Promise đang chạy.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
Khi token hết hạn và có nhiều API gọi đến MISA đồng thời (token stampede), hệ thống sẽ gửi nhiều request Connect song song lên MISA AMIS, dẫn đến lãng phí tài nguyên và có thể làm mất hiệu lực token của nhau (nếu MISA hủy token cũ ngay khi sinh token mới).

### Solution
Sử dụng mô hình Single-flight: Chỉ cho phép duy nhất một tiến trình gọi API Connect tại một thời điểm. Các yêu cầu gọi API đồng thời khác sẽ xếp hàng đợi kết quả của tiến trình đó.

---

## 7. Quyết định 7: Thiết kế Webhook Callback bất đồng bộ kết hợp Bảng giả lập (Simulation Panel)

### Decision
Xây dựng endpoint `POST /api/callback` để tiếp nhận phản hồi kết quả lệnh `save` bất đồng bộ từ MISA Cloud, đồng thời bổ sung Simulation Panel trên UI CRM để giả lập sự kiện kế toán duyệt xuất kho/giao hàng local nhằm đồng bộ ngược trạng thái và số lượng giao.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** Medium

### Problem
1. **Lệnh tạo đơn bất đồng bộ:** MISA AMIS Kế toán xử lý lưu chứng từ bất đồng bộ. Response khi gọi API `save` chỉ báo trạng thái tiếp nhận thành công, kết quả thật cần chờ MISA gọi về Callback URL của dự án.
2. **Không có API Pull:** MISA không cung cấp API truy vấn đơn hàng hoặc trạng thái đơn hàng sau khi tạo, buộc phải dùng cơ chế Push (Webhook).
3. **Giới hạn localhost:** CRM chạy cục bộ trên môi trường phát triển (`localhost`) không thể nhận webhook thực tế từ MISA Cloud nếu không cấu hình định tuyến/ngrok phức tạp. Ngoài ra, MISA chỉ gọi webhook thông báo kết quả sinh chứng từ ban đầu, không tự động đẩy thông báo khi kế toán thực hiện cập nhật số lượng giao hàng sau đó.

### Solution
- Triển khai endpoint `POST /api/callback` tại backend để nhận kết quả `save` của MISA để chuyển trạng thái đơn hàng sang `synced` và lưu `misa_refid` chính thức.
- Tích hợp **Simulation Panel** trên UI CRM cho phép người dùng thay đổi trạng thái và số lượng giao hàng của mặt hàng để bắn webhook giả lập local đến `/api/callback` nhằm demo và cập nhật trạng thái đơn hàng một cách chân thực trên CRM.
- Áp dụng các nguyên tắc:
  - Cập nhật số lượng giao hàng tuyệt đối (`quantity_delivered`), tự động tính toán số lượng còn lại (`quantity_remain = quantity - quantity_delivered`).
  - Tự động suy diễn `delivery_status` dựa trên dữ liệu các dòng sản phẩm.
  - Sử dụng timestamp `last_callback_at` để bảo đảm tính tuần tự và loại bỏ gói tin cũ.

### Trade-offs
**Pros:**
- ✅ Giải quyết đúng bản chất bất đồng bộ của MISA AMIS Kế toán Cloud.
- ✅ Cho phép kiểm thử local luồng đồng bộ ngược cực kỳ dễ dàng nhờ Simulation Panel mà không cần ngrok/tên miền công khai.
- ✅ Logic cập nhật tuyệt đối giúp bảo đảm tính an toàn dữ liệu (idempotency).

**Cons:**
- ❌ Đồng bộ ngược thực tế (số lượng xuất kho) trên môi trường Production sẽ tạm thời là thủ công/mô phỏng cho tới khi MISA bổ sung Webhook tương ứng.

---

## 8. Quyết định 8: Thắt chặt bảo mật HMAC và so sánh signature bằng Timing-Safe Equal

### Decision
Áp dụng cơ chế so sánh chữ ký an toàn thời gian (`crypto.timingSafeEqual`) và thắt chặt cấu hình khóa bí mật (HMAC key) trên môi trường production, cấm fallback về `app_id`.
- **Date:** 2026-06-05
- **Status:** ✅ Implemented
- **Impact:** High

### Problem
1. **Timing Attack:** So sánh chuỗi signature thông thường (`===`) trong Javascript có thể bị dò chữ ký bằng Timing Attack do thời gian phản hồi khác nhau phụ thuộc vào ký tự khớp đầu tiên.
2. **Bảo mật giả tạo (Production Fallback):** Việc sử dụng `app_id` làm fallback HMAC key khi chưa cấu hình `MISA_CALLBACK_SECRET` trên môi trường production tạo ra một kẽ hở bảo mật lớn (bảo mật giả tạo), do `app_id` không phải là thông tin bí mật.

### Solution
1. **Timing-Safe Comparison:** So sánh signature dạng Hex buffer bằng `crypto.timingSafeEqual`. Sử dụng toán tử short-circuit check độ dài buffer trước khi so sánh để tránh ngoại lệ lỗi runtime.
2. **Fail-fast Production Lock:** Khi `env === 'prod'`, nếu `process.env.MISA_CALLBACK_SECRET` chưa được cấu hình, hệ thống sẽ log cảnh báo chi tiết và từ chối xử lý tất cả webhook gọi đến (trả về lỗi `401 Unauthorized: Callback secret not configured in production`). Không cho phép fallback về `app_id` làm khóa ký.

### Trade-offs
**Pros:**
- ✅ Chống timing attack tấn công brute-force chữ ký.
- ✅ Đóng lỗ hổng bảo mật nghiêm trọng ở production, đảm bảo webhook chỉ được tiếp nhận từ nguồn tin cậy cấu hình đúng secret key.
- ✅ Fail-fast sớm giúp quản trị viên phát hiện cấu hình thiếu trên production.

**Cons:**
- ❌ Cần cấu hình thủ công biến môi trường `MISA_CALLBACK_SECRET` khi triển khai production để tránh chặn callback.
