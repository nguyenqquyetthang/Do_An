# Test Plan

## Cấu hình kiểm thử hiệu năng

| Tham số | Cấu hình |
|---|---|
| Hệ điều hành | Microsoft Windows 11 Home Single Language, 64-bit (phiên bản 10.0.26300) |
| CPU | AMD Ryzen 5 5600H with Radeon Graphics, 6 nhân vật lý, 12 luồng |
| RAM | 16 GB (Windows nhận 15,39 GiB bộ nhớ vật lý) |
| Hệ quản trị cơ sở dữ liệu | PostgreSQL |
| Backend | Node.js và Express.js |
| Số lượng dữ liệu | 100, 1.000 và 10.000 số dự thưởng theo từng kịch bản |
| Số lần lặp | Tối thiểu 5 lần cho mỗi kịch bản đo hiệu năng |
| Mức tải đồng thời | Lần lượt 1, 5, 10 và 20 yêu cầu đồng thời nếu môi trường cho phép |

## Phạm vi test hiện có

- **Unit:** kiểm tra middleware phát hành/xác thực JWT, từ chối token lỗi, và các guard theo vai trò; kiểm tra dịch vụ email báo lỗi khi chưa cấu hình SMTP.
- **Security:** kiểm tra yêu cầu đăng nhập và guard `USER`/`ADMIN`/`ORGANIZER`/`DRAW_OPERATOR` trực tiếp, không cần PostgreSQL.
- **Integration smoke:** kiểm tra `/api/health` và phản hồi của các route được bảo vệ. Bộ này chỉ chạy khi bật `RUN_INTEGRATION_TESTS=1`; cần PostgreSQL trong `DATABASE_URL` và schema đã khởi tạo.
- **Chưa có test tự động:** giao diện React, benchmark tải, tranh chấp giữ vé, commit-reveal, và hash-chain audit. Các test nguồn được gửi kèm cho những nội dung này giả định module hoặc hợp đồng API chưa tồn tại trong phiên bản code hiện tại, nên chưa được đưa vào suite chạy được.

## Chạy test

```powershell
# Unit tests và security tests, không cần PostgreSQL
npm run test:unit
npm run test:security

# Smoke tests tùy chọn; yêu cầu DATABASE_URL và schema sẵn sàng
$env:RUN_INTEGRATION_TESTS = "1"
npm run test:integration

# Chạy toàn bộ suite (integration được bỏ qua nếu chưa bật biến môi trường)
npm test

# Kiểm tra build/type của frontend và backend
npm run build
npm run build:api
```

Integration test chỉ đọc dữ liệu qua health check và gọi route bảo vệ bằng token không được phép; test không tạo hoặc sửa dữ liệu nghiệp vụ.