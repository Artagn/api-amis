# MISA AMIS Mini CRM

Web app CRM nhỏ, tích hợp **MISA AMIS Kế toán**. App lấy danh sách khách hàng và tồn kho từ AMIS, cho nhân viên lập đơn đặt hàng, rồi đẩy đơn sang phân hệ bán hàng của AMIS.

- **Backend:** Node.js + Express. Backend làm trung gian gọi API MISA và lưu dữ liệu vào file JSON cục bộ (`crm_db.json`). Thông tin đăng nhập MISA trong file được mã hoá AES-256-GCM.
- **Frontend:** React 19 + Vite.

## Yêu cầu
- Node.js **20.19+** hoặc **22.12+**. Khuyến nghị **Node 24 (npm 11)**: các file `package-lock.json` được tạo bằng npm 11. `npm ci` của npm 10 báo lockfile của frontend thiếu một số dependency tuỳ chọn.

## Chạy nhanh trên Windows

Cài [Node.js](https://nodejs.org) bản LTS, rồi bấm đúp **`run.bat`** ở thư mục gốc. Script sẽ:

1. kiểm tra phiên bản Node;
2. cài thư viện cho backend và frontend (lần đầu, hoặc khi `package-lock.json` thay đổi sau `git pull`);
3. tạo `backend.env` từ `.env.example`, sinh `CRM_API_KEY` và `ENCRYPTION_KEY`, rồi in API key ra màn hình;
4. mở hai cửa sổ "MISA CRM - Backend" (cổng 5000) và "MISA CRM - Frontend" (cổng 5173), rồi mở trình duyệt.

Nếu cổng 5000 hoặc 5173 đang bận (CRM đã chạy ở cửa sổ khác), script dừng và báo. Đóng các cửa sổ cũ rồi chạy lại. Muốn tắt CRM thì đóng hai cửa sổ đó.

## Chạy thủ công (mọi hệ điều hành)

```bash
# 1. Backend
cd backend
npm install
cp .env.example .env    # trên Windows PowerShell: Copy-Item .env.example .env
npm start               # http://localhost:5000

# 2. Frontend (ở một terminal khác)
cd frontend
npm install
npm run dev             # http://localhost:5173
```

Lần đầu mở UI, app sẽ hỏi **API key**: nhập giá trị `CRM_API_KEY` trong `backend/.env`. Backend tự sinh key này khi khởi động lần đầu nếu bạn để trống. Sau đó vào **Cài đặt** để nhập thông tin kết nối MISA (`app_id`, `access_code`, mã công ty).

## Cấu hình (`backend/.env`)

| Biến | Bắt buộc | Mô tả |
|---|---|---|
| `MISA_CALLBACK_SECRET` | Có, nếu nhận webhook | Khoá bí mật để kiểm tra chữ ký HMAC của webhook MISA. Thiếu biến này thì `POST /api/callback` từ chối mọi request. |
| `CRM_API_KEY` | Tự sinh | API key mà frontend gửi kèm header `X-API-Key`. |
| `ENCRYPTION_KEY` | Tự sinh | 64 ký tự hex. Đổi key này thì không đọc được thông tin đăng nhập đã lưu. |
| `CORS_ORIGINS` | Không | Các origin trình duyệt được phép gọi API. Mặc định `http://localhost:5173,http://127.0.0.1:5173`. |
| `PORT` | Không | Cổng backend, mặc định `5000`. |
| `SUBMITTED_STALE_HOURS` | Không | Sau bao nhiêu giờ chờ MISA xác nhận thì đơn bị đánh dấu "Quá hạn". Mặc định `24`. |

Frontend đọc `VITE_API_URL` (mặc định `http://localhost:5000/api`).

## Kiểm thử

```bash
cd backend && npm test               # DB, token, đồng bộ, sửa/huỷ đơn, thanh toán, báo cáo, webhook (MISA được giả lập)
cd frontend && npm run lint && npm run build
```

Mỗi bộ test backend chạy trong một thư mục tạm riêng, với MISA được giả lập. Vì vậy test không đụng vào `crm_db.json` hay `.env` thật và không cần mạng. CI (GitHub Actions) chạy các lệnh trên cho mỗi pull request.

## Tài liệu
- [OVERVIEW.md](OVERVIEW.md): tổng quan và kiến trúc
- [CONTINUITY.md](CONTINUITY.md): chi tiết kỹ thuật, API MISA, luồng đồng bộ, bảo mật
- [DECISIONS.md](DECISIONS.md): các quyết định thiết kế
- [CHANGELOG.md](CHANGELOG.md): lịch sử thay đổi
