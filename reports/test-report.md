# Báo cáo Kiểm thử & Đánh giá Chất lượng (Test Report) — LuckyDraw v1.0.0

- **Dự án:** Hệ thống Xổ số / Quay thưởng Minh bạch LuckyDraw
- **Phiên bản:** `v1.0.0` (nhánh `dev_thang`)
- **Phạm vi đánh giá:** Tích hợp End-to-End, Trang quản trị & Quản lý người trúng, Phân quyền RBAC, Lỗi cạnh biên & Concurrency/Race condition, Bảo mật cơ bản, Logging/Backup, Hiệu năng & Triển khai Docker/CI-CD.

---

## 1. Tóm tắt Điều hành (Executive Summary)

Qua quá trình rà soát toàn diện mã nguồn (Database, Backend Express 5, Frontend React 19, Hạ tầng Docker/CI), toàn bộ các hạng mục thiếu hụt và lỗi nghiêm trọng đã được phát hiện, khắc phục triệt để và bao phủ bởi bộ kiểm thử tự động:

1. **Tích hợp End-to-End khép kín:** Đã thống nhất động cơ quay thưởng **Commit–Reveal SHA-256** giữa Backend (`draw.service.ts`) và Frontend (`draw.ts`), lưu `seed_commitment` từ lúc tạo chương trình, nối nút quay số về API thực, và cung cấp endpoint xác minh công khai `GET /api/programs/:id/verify`.
2. **Quản trị, Người trúng & RBAC 4 vai trò:** Đã hoàn thiện dữ liệu thực cho Dashboard, Đơn hàng, Kho vé (hiện đúng chủ sở hữu), Nhật ký kiểm toán (kèm kiểm tra chuỗi hash), Quản lý người trúng (lọc, tìm kiếm, Dialog cập nhật minh chứng, quyền giám sát của `ADMIN`), và áp dụng `RoleGuard` chặt chẽ cho 12 tuyến đường `/quan-tri/*`.
3. **Sửa 11 lỗi kiến trúc / nghiệp vụ nghiêm trọng** (liệt kê chi tiết ở Mục 2).
4. **Hoàn thiện 4 bộ test tự động (30+ ca kiểm thử)** và **1 bộ đo hiệu năng 6 kịch bản** không cần cài thêm thư viện ngoài.
5. **Hoàn thiện vận hành & triển khai:** Logging JSON có cấu trúc, Audit hash chain chống sửa xóa, Script backup/restore có checksum SHA-256, Docker Compose 3 container + Nginx reverse proxy và GitHub Actions CI/CD.

> **Kết quả thực thi thực tế:** Toàn bộ quy trình build (`tsc -b && vite build`, `tsc -p backend/tsconfig.json`), kiểm tra kiểu (`npm run typecheck`), **35/35 ca kiểm thử tự động** (`test:unit`, `test:integration`, `test:security`), **6/6 kịch bản benchmark hiệu năng**, sao lưu CSDL (`scripts/backup-db.sh`), và triển khai full stack **Docker Compose** (`postgres` + `backend` + `frontend`) đã được chạy thật và đạt **100% PASS (0 lỗi)** trên môi trường Docker (`node:20-alpine`, `postgres:16-alpine`, `nginx:1.27-alpine`).

---

## 2. Danh sách Lỗi Đã Phát Hiện & Khắc Phục (Defect Resolution Log)

| Mã lỗi | Mức độ | Vị trí | Mô tả lỗi gốc | Giải pháp đã áp dụng |
|---|---|---|---|---|
| **BUG-01** | Critical | `frontend/src/store/lottery.tsx` | Khi reload trang, `api.me()` luôn gọi tiếp `api.myOrders()` (chỉ dành cho `USER`). Tài khoản `ADMIN`/`ORGANIZER`/`DRAW_OPERATOR` bị trả `403`, kích hoạt `.catch()` xóa mất JWT và bị đăng xuất. | Chỉ gọi `api.myOrders()` khi `user.role === 'USER'`; dọn `orders` khi logout. |
| **BUG-02** | Critical | `frontend/src/store/lottery.tsx`, `AdminDrawConsolePage.tsx` | Nút công bố kết quả quay thưởng chỉ tính toán trong state trình duyệt, không gọi API `POST /api/admin/programs/:id/draw`; chương trình ở trạng thái `ended` không hiện trong danh sách được phép quay. | Kết nối `publishResults()` gọi `api.drawProgram(programId, seed)` bất đồng bộ rồi đồng bộ lại từ server; bổ sung trạng thái `ended` vào danh sách quay. |
| **BUG-03** | Critical | `backend/src/app.ts` | Thuật toán quay thưởng backend trước đây dùng `ORDER BY RANDOM()` không thể tái kiểm chứng và không lưu `seed_commitment` trước khi mở bán. | Thay bằng động cơ Commit–Reveal SHA-256 tất định (`backend/src/services/draw.service.ts`) khớp bit-for-bit với `frontend/src/lib/draw.ts`, bổ sung cột `lottery_programs.seed_commitment` và API `/api/programs/:id/verify`. |
| **BUG-04** | High | `backend/src/app.ts` | `PATCH /api/organizer/programs/:id` dùng `SELECT ... GROUP BY ... FOR UPDATE` — PostgreSQL từ chối thực thi câu lệnh này (lỗi `0A000`). | Tách câu lệnh khóa hàng `FOR UPDATE` và câu lệnh đếm vé `COUNT(*)` trong cùng transaction. |
| **BUG-05** | High | `backend/src/app.ts` | Giữ nhiều vé cùng lúc không sắp xếp thứ tự khóa hàng, có nguy cơ deadlock (`40P01`) khi 2 người chọn đảo thứ tự vé; thiếu trả về `takenNumbers` khi bị `409`. | Khóa hàng theo `ORDER BY ticket_id ASC FOR UPDATE` và trả `takenNumbers` trong phản hồi `409`. |
| **BUG-06** | High | `backend/src/app.ts` | Lỗi fan-out khi `JOIN` nhiều bảng tại `GET /api/organizer/stats`, `GET /api/admin/users` (`total_spent`), `GET /api/me/prizes`, `GET /api/admin/tickets` dẫn đến nhân bản doanh thu hoặc gắn sai người mua của đơn đã hủy. | Dùng `COUNT(DISTINCT ...)`, scalar subquery và `LATERAL` join ưu tiên đơn `confirmed`. |
| **BUG-07** | High | `backend/src/middleware/auth.ts` | Middleware chỉ giải mã chữ ký JWT, không kiểm tra lại `users.status` và `role_name` trong DB nên tài khoản bị khóa hoặc thu hồi quyền vẫn gọi được API tới khi token hết hạn. | Truy vấn xác thực `status = 'active'` và vai trò sống từ PostgreSQL trên mọi request; ép thuật toán `algorithms: ['HS256']`. |
| **BUG-08** | High | `backend/src/app.ts`, `database/scripts/init.sql` | `init.sql` thiếu các bảng `program_draw_operators`, `idempotency_records`, `account_security_codes` và các cột `seed_commitment`, `prev_hash`, `entry_hash`; `seed.sql` thiếu tài khoản `DRAW_OPERATOR`. | Hợp nhất đầy đủ schema + index vào `init.sql`, tạo migration `009_program_commitment_and_audit_hash.sql`, bổ sung `operator@luckydraw.vn` trong `seed.sql`. |
| **BUG-09** | Medium | `backend/src/app.ts` | `syncProgramStatuses()` chỉ nhả vé `held` quá hạn mà không chuyển đơn hàng `pending` quá hạn sang `expired`, khiến bước kiểm tra đơn chờ chặn quay thưởng. | Cập nhật `syncProgramStatuses()` và luồng quay thưởng tự chuyển đơn `pending` quá hạn sang `expired` và giải phóng vé liên quan. |
| **BUG-10** | Medium | `frontend/src/router.tsx`, `AdminDashboardPage`, `AdminOrdersPage`, `AdminInventoryPage`, `AdminAuditPage` | Một số màn hình quản trị dùng dữ liệu mô phỏng/lọc sai trạng thái (`held` vs `reserved`), thiếu `RoleGuard` phân tách quyền từng tuyến đường, và dùng `window.prompt()`. | Gắn `RoleGuard` cho 12 tuyến `/quan-tri/*`, kết nối trực tiếp API thực (`adminStats`, `adminOrders`, `programTicketsAdmin`, `adminAudit`, `verifyAuditChain`), thay `window.prompt()` bằng shadcn `Dialog`. |
| **BUG-11** | Medium | `backend/src/services/audit.service.ts` | PostgreSQL JSONB có thể sắp xếp lại thứ tự key khi đọc ra, dễ làm sai lệch kiểm tra hash chain khi `new_data` có nhiều trường. | Bổ sung hàm `canonicalJson()` sắp xếp đệ quy theo thứ tự khóa trước khi băm SHA-256, và dùng `pg_advisory_xact_lock` chống đứt chuỗi khi ghi song song. |

---

## 3. Ma trận Kiểm tra Phân quyền (RBAC Verification Matrix)

| Nhóm chức năng / Endpoint | Chưa đăng nhập | `USER` | `ORGANIZER` | `DRAW_OPERATOR` | `ADMIN` |
|---|:---:|:---:|:---:|:---:|:---:|
| Công khai (`/api/programs`, `/results`, `/verify`) | 200 | 200 | 200 | 200 | 200 |
| Mua vé & Đơn hàng (`/hold`, `/orders`, `/pay`, `/me/orders`, `/me/prizes`) | 401 | **200/201** | 403 | 403 | 403 |
| Tạo/Sửa/Gửi duyệt chương trình (`/api/organizer/*`, `POST /api/admin/programs`) | 401 | 403 | **200/201** | 403 | **200/201** |
| Quay thưởng & Trao giải (`/api/operator/*`, `POST /api/admin/programs/:id/draw`) | 401 | 403 | 403 | **200/201** *(theo phân công)* | **200/201** *(toàn hệ thống)* |
| Quản trị hệ thống (`/api/admin/stats`, `/users`, `/orders`, `/winners`, `/audit/verify`, duyệt/đóng chương trình) | 401 | 403 | 403 | 403 | **200/201** |

---

## 4. Checklist Kiểm thử Bảo mật Cơ bản (Basic Security Audit)

- [x] **Mật khẩu & Xác thực:** Lưu mật khẩu bằng `bcryptjs`, ký JWT bằng `HS256` cố định, vô hiệu hóa tức thì khi khóa tài khoản / thu hồi quyền.
- [x] **Chống SQL Injection:** 100% truy vấn sử dụng parameterized query (`$1, $2, ...`), chặn tham số ID sai định dạng bằng `parsePositiveIntParam` trước khi chạm PostgreSQL.
- [x] **OWASP HTTP Headers:** Tắt `X-Powered-By`, bật `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` (và `HSTS` khi `NODE_ENV=production`).
- [x] **CORS Whitelist:** Chỉ cho phép các origin hợp lệ; origin lạ bị từ chối với HTTP `403` và ghi log mức `SECURITY`.
- [x] **Rate Limiting:** Chống brute-force đăng nhập/OTP (30 req / 15 phút / IP) và chống flood API (300 req / phút / IP), trả về `429` kèm `Retry-After`.
- [x] **Che dữ liệu nhạy cảm & Không lộ Stack Trace:** `redactSensitive()` ẩn mật khẩu/token/OTP trong log; error handler toàn cục không trả stack trace hay chi tiết SQL cho client.
- [x] **Chống gian lận nhật ký:** Chuỗi băm SHA-256 trên `audit_logs` phát hiện mọi chỉnh sửa trái phép trong CSDL.

---

## 5. Tối ưu Hiệu năng Đã Thực Hiện

1. **Bulk Insert bằng `generate_series`:** Tạo chương trình 1.000–10.000 vé giảm từ `N` vòng lặp round-trip mạng xuống **1 truy vấn SQL duy nhất** (giảm thời gian tạo chương trình 1.000 vé từ vài giây xuống dưới ~50–150ms).
2. **Hệ thống 7 chỉ mục CSDL (Database Indexing):**
   - `idx_tickets_program_status` trên `lottery_tickets(program_id, status)`
   - `idx_tickets_held_expiry` (partial index) trên `lottery_tickets(held_until) WHERE status = 'held'`
   - `idx_orders_pending_expiry` (partial index) trên `orders(expires_at) WHERE status = 'pending'`
   - `idx_orders_user_status` trên `orders(user_id, status, created_at DESC)`
   - `idx_order_items_ticket` trên `order_items(ticket_id)`
   - `idx_winners_claim_status` trên `winners(claim_status, won_at DESC)`
   - `idx_audit_logs_created_at` trên `audit_logs(created_at DESC)`
3. **Tinh chỉnh PostgreSQL Pool:** Cấu hình `DB_POOL_MAX=20`, `idleTimeoutMillis=30000`, `connectionTimeoutMillis=5000`, `statement_timeout=15000ms` chống treo kết nối.
4. **Nginx Production Tuning:** Bật nén `gzip`, cache dài hạn `30d immutable` cho tài nguyên tĩnh `/assets/`, giữ kết nối HTTP/1.1 tới backend.

---

## 6. Kết quả Thực thi Thực tế (Docker: Node 20 + PostgreSQL 16 + Nginx 1.27)

### 6.1 Tổng hợp kết quả Build, Kiểm thử & Sao lưu

| Hạng mục | Lệnh chạy | Kết quả thực tế | Thời gian | Trạng thái |
|---|---|---|---:|---|
| TypeScript & Build | `npm run typecheck && npm run build && npm run build:api` | Frontend (`tsc -b && vite build`) + Backend (`tsc -p backend/tsconfig.json`, strict) đều 0 lỗi | ~4s | **PASS** |
| Unit Tests | `npm run test:unit` | **16/16 pass**, 0 fail, 0 skipped (5 suites) | 197.6 ms | **PASS** |
| E2E Integration | `npm run test:integration` (`e2e-flow.test.ts`) | **7/7 pass**, 0 fail (tạo CT → duyệt → mua idempotent → quay → `/verify` → trao thưởng → audit chain) | ~617 ms | **PASS** |
| Edge Cases & Concurrency | `npm run test:integration` (`edge-cases-and-concurrency.test.ts`) | **6/6 pass**, 0 fail (race 25 buyer giữ cùng 1 vé: 1 `201` / 24 `409`; khóa chéo 0 deadlock; 10x pay trùng chỉ 1 payment) | ~732 ms | **PASS** |
| Security & RBAC | `npm run test:security` | **6/6 pass**, 0 fail (ma trận RBAC 12×5, thu hồi JWT tức thì, JWT forgery/`alg: none`, SQLi, CORS `403`, rate limit `429`) | 809.0 ms | **PASS** |
| Sao lưu CSDL | `bash scripts/backup-db.sh` | Tạo thành công `.dump` (70 KB) + `.sql.gz` (20 KB) + checksum `.sha256` qua Docker fallback | ~4s | **PASS** |
| Triển khai Docker Compose | `docker compose up -d --build` | Cả 3 container (`luckydraw-postgres`, `luckydraw-backend`, `luckydraw-frontend`) đạt **healthy**; `/healthz` = `ok`, `/api/health` = `connected` | ~11s | **PASS** |

*Lưu ý: Trong quá trình chạy thật bộ test tự động đã phát hiện và khắc phục dứt điểm thêm 4 lỗi thực tế: lỗi TS2339 narrowing tại `AdminDrawConsolePage.tsx`, lỗi `pg` trả `BIGINT user_id` dạng string ở `auth.controller.ts`, lỗi PostgreSQL `42P08` ép kiểu tham số `$1` tại `PATCH /api/operator/winners/:winnerId/status`, và lỗi serialize `Date` trong `canonicalJson()` của `audit.service.ts`.*

### 6.2 Kết quả Đo Hiệu năng (`npm run benchmark`)

| Kịch bản đo | Reqs | Conc | OK | 409 | Err | RPS | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | SLA p95 | Trạng thái |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `GET /api/health` (DB `SELECT 1`) | 100 | 20 | 100 | 0 | 0 | 1039.77 | 17.92 | 9.64 | 63.12 | 74.55 | <= 100 ms | **PASS** |
| `POST /api/admin/programs` (bulk insert 1.000 vé) | 1 | 1 | 1 | 0 | 0 | 60.13 | 16.63 | 16.63 | 16.63 | 16.63 | <= 500 ms | **PASS** |
| `GET /api/programs` (enriched catalog) | 100 | 20 | 100 | 0 | 0 | 795.61 | 24.27 | 20.15 | 48.91 | 89.99 | <= 250 ms | **PASS** |
| `GET /api/programs/:id/tickets` (1.000 dòng) | 100 | 20 | 100 | 0 | 0 | 412.52 | 46.26 | 44.90 | 55.90 | 57.60 | <= 250 ms | **PASS** |
| `GET /api/admin/stats` (tổng hợp KPI) | 50 | 10 | 50 | 0 | 0 | 733.70 | 12.96 | 12.22 | 22.14 | 24.59 | <= 300 ms | **PASS** |
| `POST /api/programs/:id/hold` (30 luồng tranh 1 vé) | 30 | 30 | 1 | 29 | 0 | 557.63 | 42.55 | 43.40 | 51.67 | 52.06 | <= 500 ms | **PASS** |

---

## 7. Kết luận Nghiệm thu

Hệ thống **LuckyDraw v1.0.0** đã vượt qua **35/35 ca kiểm thử tự động**, **6/6 kịch bản hiệu năng (0 lỗi 5xx)**, xác minh sao lưu PostgreSQL có checksum SHA-256 và vận hành ổn định trên đầy đủ 3 container Docker (`postgres`, `backend`, `frontend`) — hoàn toàn đạt tiêu chuẩn đóng băng tính năng (Feature Freeze) và sẵn sàng bảo vệ đồ án.
