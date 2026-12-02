# Kế hoạch Kiểm thử (Test Plan) — Hệ thống LuckyDraw

- **Phiên bản áp dụng:** `v1.0.0` (Feature Freeze)
- **Phạm vi hệ thống:** Frontend SPA (React 19 + TypeScript + Vite), Backend REST API (Express 5 + TypeScript), Cơ sở dữ liệu PostgreSQL 16 (`lottery_distribution`).
- **Mục tiêu:** Đảm bảo luồng nghiệp vụ end-to-end (Chương trình → Mua số → Quay thưởng → Kết quả & Xác minh → Trao thưởng), phân quyền 4 vai trò (RBAC), xử lý đồng thời/race condition, an toàn bảo mật cơ bản và hiệu năng đạt yêu cầu nghiệm thu đồ án.

---

## 1. Chiến lược kiểm thử (Test Pyramid)

| Tầng kiểm thử | Bộ test tương ứng | Công cụ | Mục tiêu |
|---|---|---|---|
| **Unit Test** | `tests/unit/draw.test.ts`, `tests/unit/security-and-validation.test.ts` | `node:test` + `node:assert/strict` (`tsx --test`) | Thuật toán Commit–Reveal SHA-256, khớp bit-for-bit với frontend, biên số vé/giải, validate tham số ID, ẩn dữ liệu nhạy cảm log, OWASP headers, rate limiter, chuỗi hash `audit_logs`. |
| **Integration E2E** | `tests/integration/e2e-flow.test.ts` | Express API + PostgreSQL 16 | Luồng khép kín 7 bước từ tạo chương trình có `seed_commitment`, gửi duyệt, phân công `DRAW_OPERATOR`, phê duyệt, giữ vé, tạo đơn, thanh toán idempotent, đóng bán, quay thưởng, xác minh công khai `/verify`, cập nhật trạng thái trao thưởng và kiểm tra toàn vẹn chuỗi audit. |
| **Edge Cases & Concurrency** | `tests/integration/edge-cases-and-concurrency.test.ts` | Express API + PostgreSQL 16 (`Promise.all`) | Tranh chấp giữ cùng 1 vé với 25 buyer đồng thời, tránh deadlock khi giữ vé đảo thứ tự (`[02,03]` vs `[03,02]`), 10 request thanh toán song song cùng `Idempotency-Key`, đơn hết hạn giải phóng vé, chặn quay thưởng khi còn đơn pending / 0 vé bán / quay trùng. |
| **Security & RBAC** | `tests/security/security.test.ts` | Express API + PostgreSQL 16 | Ma trận RBAC đầy đủ 4 vai trò (`ADMIN`, `ORGANIZER`, `DRAW_OPERATOR`, `USER`) + chưa đăng nhập; thu hồi quyền/khóa tài khoản có hiệu lực tức thì trên JWT cũ; giả mạo JWT / `alg: none`; payload SQL injection; CORS origin trái phép; OWASP headers; brute-force rate limiting (HTTP 429). |
| **Performance Benchmark** | `benchmarks/load-test.ts` | Node `perf_hooks` + concurrent workers | Đo throughput (req/s) và độ trễ `avg/p50/p95/p99` cho healthcheck, bulk insert 1.000 vé (`generate_series`), danh sách chương trình, bảng số 1.000 vé, thống kê Admin, và tranh chấp giữ vé đồng thời. |

---

## 2. Môi trường kiểm thử

- **Runtime:** Node.js `>= 20` (khuyến nghị `20 LTS`), PostgreSQL `16` (`postgres:16-alpine` hoặc local PostgreSQL).
- **Khởi tạo CSDL chuẩn:**
  ```bash
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/init.sql
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/009_program_commitment_and_audit_hash.sql
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/seed.sql
  ```
- **Tài khoản mẫu trong `seed.sql`:**
  - `ADMIN`: `admin@luckydraw.vn` / `admin123`
  - `ORGANIZER`: `organizer@luckydraw.vn` / `organizer123`
  - `DRAW_OPERATOR`: `operator@luckydraw.vn` / `admin123`
  - `USER` (đã xác minh Gmail & đủ hồ sơ): `user@luckydraw.vn` / `user123`

---

## 3. Lệnh thực thi

```bash
# 1. Kiểm tra kiểu TypeScript cho cả Frontend và Backend
npm run typecheck

# 2. Chạy Unit Tests (không cần PostgreSQL)
npm run test:unit

# 3. Chạy Integration + Edge Cases + Concurrency Tests (cần DATABASE_URL)
npm run test:integration

# 4. Chạy Security & RBAC Tests (cần DATABASE_URL)
npm run test:security

# 5. Chạy toàn bộ bộ test tự động
npm test

# 6. Chạy đo hiệu năng (Benchmark)
npm run benchmark
```

---

## 4. Tiêu chí đạt nghiệm thu (Exit Criteria)

1. `npm run typecheck`, `npm run build`, và `npm run build:api` hoàn tất với mã thoát `0`.
2. 100% test cases trong `test:unit`, `test:integration`, và `test:security` đạt `PASS`.
3. Không còn lỗi mức **Critical** hoặc **High** (đặc biệt: bán trùng vé, tính sai doanh thu/thống kê, lộ quyền RBAC, mất phiên quản trị khi reload, đứt gãy hash chain kiểm toán).
4. Ngưỡng hiệu năng SLA mục tiêu trên môi trường local/Docker:
   - API đọc (`GET /api/programs`, `GET /api/programs/:id/tickets`): `p95 <= 250ms`, tỷ lệ lỗi `5xx = 0%`.
   - API ghi / tạo 1.000 vé bulk (`POST /api/admin/programs`) & giữ vé tranh chấp: `p95 <= 500ms`, tỷ lệ lỗi `5xx = 0%`.
5. Docker Compose khởi chạy thành công cả 3 container (`postgres`, `backend`, `frontend`) và endpoint `/api/health` trả về `{"status":"ok","database":"connected"}`.