# Changelog — LuckyDraw Portal

Tất cả các thay đổi đáng chú ý của dự án được ghi nhận tại đây.

## [1.0.0] - Feature Freeze & Production Readiness

### Thêm mới (Added)
- **Động cơ quay thưởng Commit–Reveal SHA-256 thống nhất (`backend/src/services/draw.service.ts`):** Đồng bộ thuật toán bit-for-bit với `frontend/src/lib/draw.ts`, lưu cam kết `seed_commitment` trước khi mở bán và bổ sung API công khai `GET /api/programs/:programId/verify`.
- **Nhật ký kiểm toán bất biến dạng chuỗi hash (`backend/src/services/audit.service.ts`):** Liên kết `prev_hash` → `entry_hash` (SHA-256) với `canonicalJson()` và `pg_advisory_xact_lock`, kèm API `GET /api/admin/audit/verify` và banner kiểm tra trực tiếp trên `/quan-tri/nhat-ky`.
- **Bảo mật & Logging có cấu trúc (`backend/src/middleware/security.ts`, `backend/src/middleware/logger.ts`):** OWASP security headers, rate limiter sliding-window cho API & Auth, `parsePositiveIntParam`, CORS trả `403`, structured JSON logging có `X-Request-Id` và tự che dữ liệu nhạy cảm.
- **Mở rộng quản trị & quản lý người trúng:** API `GET /api/admin/winners`, `GET /api/organizer/audit`, hỗ trợ `ADMIN` giám sát toàn hệ thống trên `OperatorDashboardPage`, bộ lọc tìm kiếm/trạng thái người trúng, hộp thoại Dialog cập nhật minh chứng (thay `window.prompt`), và đồng bộ `RoleGuard` cho toàn bộ 12 route `/quan-tri/*`.
- **Bộ kiểm thử tự động & đo hiệu năng:** `tests/unit/*`, `tests/integration/e2e-flow.test.ts`, `tests/integration/edge-cases-and-concurrency.test.ts`, `tests/security/security.test.ts`, `benchmarks/load-test.ts`.
- **Sao lưu, Docker & CI/CD:** `scripts/backup-db.sh`, `scripts/restore-db.sh`, multi-stage `Dockerfile`, `infra/nginx.conf`, `docker-compose.yml`, `infra/docker-compose.yml`, `.github/workflows/ci.yml`, `.github/workflows/cd.yml`.
- **Tài liệu hoàn thiện đồ án:** `docs/testing/test-plan.md`, `docs/testing/test-cases.md`, `docs/operations/backup-and-recovery.md`, `docs/release/feature-freeze.md`, `docs/deployment/deployment-guide.md`, `reports/test-report.md`, `demo/demo-script.md`.

### Sửa lỗi quan trọng (Fixed)
- **Sửa lỗi mất phiên quản trị khi tải lại trang (`frontend/src/store/lottery.tsx`):** Chỉ gọi `/api/me/orders` khi vai trò là `USER` (trước đây gọi cho mọi vai trò khiến `ADMIN`/`ORGANIZER`/`DRAW_OPERATOR` nhận `403` và bị tự động xóa token).
- **Sửa lỗi mất đồng bộ quay thưởng (`frontend/src/store/lottery.tsx`, `AdminDrawConsolePage.tsx`):** Kết nối `publishResults()` gọi thẳng API `POST /api/admin/programs/:id/draw` thay vì chỉ cập nhật state cục bộ; cho phép quay các chương trình ở trạng thái `ended`.
- **Sửa lỗi PostgreSQL crash `FOR UPDATE with GROUP BY` (`backend/src/app.ts`):** Tách truy vấn khóa hàng khỏi truy vấn `COUNT` tại `PATCH /api/organizer/programs/:id`.
- **Sửa lỗi nhân bản số liệu (fan-out) doanh thu & chi tiêu (`backend/src/app.ts`):** Chuẩn hóa truy vấn tại `GET /api/organizer/stats`, `GET /api/admin/users`, `GET /api/me/prizes`, `GET /api/admin/tickets`, `GET /api/organizer/programs/:id/tickets` bằng `COUNT(DISTINCT ...)`, scalar subquery và `LATERAL` join theo đơn `confirmed`.
- **Sửa lỗi chống deadlock khi giữ nhiều vé đồng thời (`backend/src/app.ts`):** Khóa hàng theo thứ tự cố định `ORDER BY ticket_id ASC FOR UPDATE` và trả `takenNumbers` khi HTTP `409`.
- **Sửa lỗi JWT vẫn còn hiệu lực sau khi khóa/thu hồi quyền (`backend/src/middleware/auth.ts`):** Kiểm tra `status = 'active'` và vai trò hiện hành từ PostgreSQL trên mỗi request, bắt buộc thuật toán `HS256`.
- **Sửa lỗi hết hạn đơn hàng nhưng vé vẫn bị giữ (`backend/src/app.ts`):** `syncProgramStatuses()` tự chuyển đơn `pending` quá hạn sang `expired` và trả vé về `available`.

### Tối ưu hiệu năng (Performance)
- Chuyển tạo vé hàng loạt khi tạo/sửa chương trình từ vòng lặp `N` câu `INSERT` sang một câu lệnh `INSERT ... SELECT FROM generate_series(1, $4)` duy nhất.
- Bổ sung 7 chỉ mục (index) cho các truy vấn nóng trên `lottery_tickets`, `orders`, `order_items`, `payments`, `draws`, `winners`, `audit_logs` trong `database/scripts/init.sql` và `database/migrations/009_program_commitment_and_audit_hash.sql`.
- Cấu hình giới hạn connection pool (`DB_POOL_MAX`) và `statement_timeout` trong `backend/src/db.ts`.
