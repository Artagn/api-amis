# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

