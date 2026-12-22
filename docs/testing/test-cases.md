# Test Cases — LuckyDraw

Các ca dưới đây tương ứng với test tự động hiện có trong `tests/`.

## Unit tests

| ID | Kịch bản | Kết quả mong đợi | File |
|---|---|---|---|
| UT-AUTH-01 | Middleware nhận token hợp lệ được ký bằng `JWT_SECRET`. | Đặt `userId`, `role` lên request và gọi `next`. | `tests/unit/auth-middleware.test.ts` |
| UT-AUTH-02 | Middleware nhận token sai hoặc thiếu token. | Trả `401`, không gọi `next`. | `tests/unit/auth-middleware.test.ts` |
| UT-AUTH-03 | `issueToken` phát hành token cho vai trò và user ID đã cho. | Token được xác thực và có `sub`, `role` tương ứng. | `tests/unit/auth-middleware.test.ts` |
| UT-EMAIL-01 | Gửi email xác minh khi thiếu cấu hình SMTP. | Promise bị reject với lỗi cấu hình rõ ràng. | `tests/unit/email-service.test.ts` |

## Security tests

| ID | Kịch bản | Kết quả mong đợi | File |
|---|---|---|---|
| SEC-AUTH-01 | Gọi guard người mua với role `USER`. | Gọi `next`. | `tests/security/authorization.test.ts` |
| SEC-AUTH-02 | Role khác `USER` gọi guard người mua. | Trả `403`, không gọi `next`. | `tests/security/authorization.test.ts` |
| SEC-AUTH-03 | Role không đủ quyền gọi guard quản trị/chương trình/quay thưởng. | Trả `403`, không gọi `next`. | `tests/security/authorization.test.ts` |

## Integration smoke tests (tùy chọn)

| ID | Kịch bản | Kết quả mong đợi | File |
|---|---|---|---|
| INT-API-01 | `GET /api/health` với PostgreSQL hoạt động. | HTTP `200`, `status: "ok"`, `database: "connected"`. | `tests/integration/api-smoke.test.ts` |
| INT-AUTH-01 | Không gửi token tới `GET /api/me/orders`. | HTTP `401`. | `tests/integration/api-smoke.test.ts` |
| INT-AUTH-02 | Token `ADMIN` gọi route chỉ dành cho buyer. | HTTP `403`. | `tests/integration/api-smoke.test.ts` |

Integration tests được bỏ qua mặc định. Bật `RUN_INTEGRATION_TESTS=1` để chạy; ứng dụng nạp `DATABASE_URL` từ môi trường hoặc file `.env`.

## Ngoài phạm vi tự động hóa hiện tại

Các file test nguồn được gửi kèm còn bao gồm kịch bản cho commit-reveal, audit hash chain, security headers, concurrency, thanh toán idempotent và toàn bộ E2E. Chúng phụ thuộc vào service/route hoặc hợp đồng API chưa có trong code hiện tại nên không được chép thành test chạy lỗi hoặc bỏ qua một cách gây hiểu nhầm. Cần triển khai các tính năng đó trước khi chuyển những ca tương ứng vào suite.