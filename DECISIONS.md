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
