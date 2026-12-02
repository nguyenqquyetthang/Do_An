# Biên bản Đóng băng Tính năng (Feature Freeze) — LuckyDraw v1.0.0

- **Phiên bản đóng băng:** `v1.0.0-rc1` → `v1.0.0`
- **Nhánh phát triển:** `dev_thang`
- **Mục đích:** Khóa phạm vi tính năng (scope lock) để tập trung hoàn thiện kiểm thử, tối ưu hiệu năng, đóng gói triển khai và bảo vệ đồ án.

---

## 1. Phạm vi tính năng đã hoàn tất & đóng băng (Frozen Scope)

### 1.1 Luồng người dùng & Mua số End-to-End
- [x] Đăng ký, xác minh Gmail OTP, đăng nhập, quên mật khẩu / khôi phục username, cập nhật hồ sơ bắt buộc trước khi mua vé.
- [x] Duyệt danh sách chương trình (`upcoming`, `active`, `ended`, `completed`), xem chi tiết giải thưởng, thể lệ và cam kết `seed_commitment`.
- [x] Chọn số & giữ vé 10 phút với khóa hàng chống bán trùng (`ORDER BY ticket_id ASC FOR UPDATE`), tự động hiển thị số của tôi (`is_mine`) và báo danh sách số bị tranh chấp (`takenNumbers`).
- [x] Tạo đơn hàng, sinh mã VietQR thanh toán mô phỏng, thanh toán an toàn với `Idempotency-Key`, hủy đơn, tự động hết hạn đơn và nhả vé về kho.
- [x] Tra cứu kết quả quay thưởng và tự xác minh toán học Commit–Reveal SHA-256 công khai (`/api/programs/:id/verify` và trang `/ket-qua/:id`).
- [x] Tra cứu lịch sử vé đã mua (`/don-hang`) và giải thưởng đã trúng (`/giai-thuong`).

### 1.2 Cổng Quản trị, Quản lý Người trúng & Phân quyền RBAC 4 Vai trò
- [x] **4 vai trò tách biệt:** `USER`, `ORGANIZER`, `DRAW_OPERATOR`, `ADMIN` được thực thi đồng bộ ở cả Backend middleware (`requireAuth`, `requireBuyer`, `requireProgramManager`, `requireDrawOperator`, `requireAdmin`) và Frontend route guards (`RoleGuard`).
- [x] Kiểm tra trạng thái & vai trò trực tiếp từ CSDL trên mỗi request (khóa tài khoản hoặc thu hồi quyền vô hiệu hóa JWT ngay lập tức).
- [x] Tạo, sửa, gửi duyệt chương trình (`ORGANIZER`), phân công ban quay thưởng & phê duyệt / từ chối / đóng bán (`ADMIN`).
- [x] Bàn quay thưởng Commit–Reveal SHA-256 (`/quan-tri/quay-so`) và bàn điều phối quay thưởng / quản lý trao thưởng (`/quan-tri/ban-quay`) với bộ lọc trạng thái, tìm kiếm, hộp thoại cập nhật minh chứng (Dialog chuẩn, không dùng `window.prompt`).
- [x] Bảng điều khiển thống kê thực (`AdminDashboardPage`), quản lý đơn hàng (`AdminOrdersPage`), kho vé kèm chủ sở hữu thực (`AdminInventoryPage`), nhật ký kiểm toán kèm xác minh chuỗi SHA-256 (`AdminAuditPage`).

### 1.3 Bảo mật, Logging, Backup, Kiểm thử & Triển khai
- [x] OWASP security headers, CORS whitelist trả `403`, rate limiting sliding-window cho API và Auth, validate ID số nguyên dương chống lỗi `22P02`, ẩn dữ liệu nhạy cảm khỏi log.
- [x] Structured JSON logging (`X-Request-Id`, đo latency, gắn mức `SECURITY` cho 401/403/429).
- [x] Audit log bất biến dạng chuỗi hash SHA-256 kèm advisory lock đồng bộ ghi song song.
- [x] Script sao lưu/phục hồi PostgreSQL (`scripts/backup-db.sh`, `scripts/restore-db.sh`) kèm kiểm tra checksum SHA-256 và tự động dọn bản cũ.
- [x] Bộ kiểm thử tự động đầy đủ (Unit, E2E, Concurrency/Edge cases, Security/RBAC) và kịch bản đo hiệu năng (`benchmarks/load-test.ts`).
- [x] Triển khai Docker multi-stage (`Dockerfile`, `infra/nginx.conf`, `docker-compose.yml`) và GitHub Actions CI/CD (`.github/workflows/ci.yml`, `.github/workflows/cd.yml`).

---

## 2. Quy tắc sau thời điểm Feature Freeze

1. **KHÔNG** thêm tính năng mới, màn hình mới, bảng CSDL mới hoặc thư viện bên thứ ba mới vào `package.json`.
2. **CHỈ ĐƯỢC PHÉP** chỉnh sửa các lỗi mức `Critical` / `High` phát hiện khi chạy test/benchmark hoặc cập nhật tài liệu báo cáo / hướng dẫn demo.
3. Mọi thay đổi sửa lỗi phải đi kèm bằng chứng kiểm thử (`npm run typecheck`, `npm test`, `npm run build`, `npm run build:api`).

---

## 3. Giới hạn đã biết (Known Limitations — Ngoài phạm vi đồ án)

- Thanh toán VietQR sử dụng cơ chế mô phỏng (`is_simulated = true`), chưa tích hợp webhook ngân hàng thật.
- Rate limiter lưu trạng thái trong bộ nhớ tiến trình Node.js (phù hợp triển khai 1 instance backend; nếu scale nhiều replica cần chuyển sang Redis).
- Chức năng gửi OTP email và upload ảnh/video phụ thuộc cấu hình `SMTP_*` và `CLOUDINARY_*` trong `.env`.
