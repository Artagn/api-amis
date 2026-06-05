# MISA AMIS Mini CRM - Project Overview

## 🎯 What is this?
Hệ thống **CRM Mini tích hợp MISA AMIS Kế toán** là giải pháp web app cho phép đồng bộ thông tin khách hàng và số lượng tồn kho vật tư hàng hóa thực tế từ hệ thống AMIS Kế toán, giúp nhân viên lập đơn đặt hàng nhanh chóng và đồng bộ hóa đơn hàng này về phân hệ bán hàng của AMIS Kế toán.

## 🏗️ Architecture

```mermaid
graph TD
    %% Client Layer
    User([Nhân viên kinh doanh / Admin]) <--> |Thao tác UI| FE[Frontend React SPA]
    
    %% Middleware / API Layer
    FE <--> |Gọi REST API| BE[Backend Node.js Server]
    
    %% Storage & External Integration
    BE <--> |Quản lý Cấu hình & Đơn hàng| DB[(Local JSON DB crm_db.json)]
    BE <--> |Kết nối API / OAuth 2.0| MISA[MISA AMIS Accounting API]

    %% Styling
    classDef main fill:#5c6bc0,stroke:#3f51b5,color:#fff,stroke-width:2px;
    classDef storage fill:#3f51b5,stroke:#1a237e,color:#fff;
    classDef external fill:#26a69a,stroke:#00695c,color:#fff;
    class FE,BE main;
    class DB storage;
    class MISA external;
```

## 🔑 Key Decisions
1. **Kiến trúc Monorepo tối giản:** Sử dụng cấu trúc thư mục gồm `/backend` (Node.js) và `/frontend` (React + Vite) chạy song song giúp phát triển độc lập và dễ triển khai.
2. **Cơ sở dữ liệu dạng JSON File cục bộ (`crm_db.json`):** Sử dụng hệ lưu trữ JSON tại backend thay vì SQL Server/MySQL để giảm độ phức tạp khi triển khai tại chỗ (on-premise) của khách hàng. Xem chi tiết tại [DECISIONS.md](file:///d:/ONB App/API AMIS/DECISIONS.md#Quyết-định-1:-Sử-dụng-JSON-File-Database-làm-DB-cục-bộ).
3. **Cơ chế Token Caching & Auto-Refresh:** Tự động lưu trữ `access_token` của AMIS và kiểm tra hiệu lực qua `expired_time_ticks` trước mỗi request. Tự động lấy token mới qua hàm Connect nếu hết hạn.

## 📊 Current Status
| Component | Status | Description |
|---|---|---|
| **Documentation** | ✅ Completed | Khởi tạo cấu trúc tài liệu OVERVIEW, CONTINUITY, DECISIONS, CHANGELOG. |
| **Backend API** | ✅ Completed | Express server, DB Controller, Mutex DB lock, MISA API Client. |
| **Frontend UI** | ✅ Completed | React Dashboard, Order Creator, Orders List, Webhook Simulation Panel, Settings Page. |
| **MISA Sync Logic** | ✅ Completed | Lập đơn đặt hàng (sa_order), đồng bộ nâng cao, và xử lý callback bảo mật. |

## 🚀 Recent Major Changes
| Date | Change | Impact |
|---|---|---|
| 2026-06-05 | Khởi tạo cấu trúc tài liệu | Hoàn thành bộ khung tài liệu hướng dẫn cho dự án. |
| 2026-06-05 | Triển khai phiên bản v1.1.0 | Tích hợp đồng bộ ngược qua Webhook, Simulation Panel, nâng cao biểu mẫu đơn hàng và thắt chặt bảo mật HMAC. |

## 🔑 Critical Files Quick Reference
| Component | File | Purpose |
|---|---|---|
| **Root Docs** | [OVERVIEW.md](file:///d:/ONB App/API AMIS/OVERVIEW.md) | Bản đồ tổng quan hệ thống. |
| **Root Docs** | [CONTINUITY.md](file:///d:/ONB App/API AMIS/CONTINUITY.md) | Tài liệu kỹ thuật chi tiết & Hướng dẫn tích hợp API MISA. |
| **Root Docs** | [DECISIONS.md](file:///d:/ONB App/API AMIS/DECISIONS.md) | Ghi nhận lý do đằng sau các quyết định kiến trúc. |
| **Root Docs** | [CHANGELOG.md](file:///d:/ONB App/API AMIS/CHANGELOG.md) | Nhật ký thay đổi phiên bản. |

## 📞 Navigation
| Muốn tìm hiểu về... | File cần đọc |
|---|---|
| Cách tích hợp API MISA AMIS (Connect, Get, Sync) | [CONTINUITY.md](file:///d:/ONB App/API AMIS/CONTINUITY.md#2.-Tích-hợp-API-MISA-AMIS-Kế-toán) |
| Cấu trúc dữ liệu Database nội bộ | [CONTINUITY.md](file:///d:/ONB App/API AMIS/CONTINUITY.md#3.-Cấu-trúc-dữ-liệu-và-Cài-đặt-(Settings)) |
| Lý do chọn lưu trữ JSON cục bộ thay vì DBMS | [DECISIONS.md](file:///d:/ONB App/API AMIS/DECISIONS.md#Quyết-định-1:-Sử-dụng-JSON-File-Database-làm-DB-cục-bộ) |
| Lịch sử các thay đổi của dự án | [CHANGELOG.md](file:///d:/ONB App/API AMIS/CHANGELOG.md) |
