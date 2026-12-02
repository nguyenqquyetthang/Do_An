# Danh sách Ca kiểm thử (Test Cases) — Hệ thống LuckyDraw

Tài liệu liệt kê toàn bộ ca kiểm thử chức năng, lỗi cạnh biên, xử lý đồng thời, bảo mật/RBAC và hiệu năng đã được tự động hóa trong thư mục `tests/` và `benchmarks/`.

---

## 1. Unit Test — Thuật toán Quay thưởng & Bảo mật Cốt lõi

| ID | Nhóm | Mô tả ca kiểm thử | Kết quả kỳ vọng | File kiểm thử |
|---|---|---|---|---|
| UT-01 | Commit–Reveal | `sha256Hex` và `buildProgramCommitment` tạo chuỗi hex 64 ký tự chuẩn SHA-256; tái lập chính xác khi cố định `secret`. | Hash khớp tuyệt đối `crypto.createHash('sha256')`. | `tests/unit/draw.test.ts` |
| UT-02 | Commit–Reveal | `deriveDeterministicDraw` chạy 2 lần với cùng `commitment` + `seed` + danh sách giải. | Ra cùng dãy số, thứ hạng, `digest`; khớp bit-for-bit công thức frontend `frontend/src/lib/draw.ts`. | `tests/unit/draw.test.ts` |
| UT-03 | Commit–Reveal | Thay đổi `seed` dẫn tới thay đổi danh sách số trúng và `resultHash`. | `hashA !== hashB`, không trùng dãy kết quả. | `tests/unit/draw.test.ts` |
| UT-04 | Biên số lượng | `totalSlots === totalNumbers` (5 giải trên 5 vé) và `totalNumbers = 1`. | Trả về đúng đủ số không trùng lặp; không lặp vô hạn. | `tests/unit/draw.test.ts` |
| UT-05 | Dữ liệu lỗi | `commitment` rỗng, `seed < 8` ký tự, `totalNumbers <= 0`, hoặc `totalSlots > totalNumbers`. | Ném exception thông báo rõ ràng bằng tiếng Việt. | `tests/unit/draw.test.ts` |
| UT-06 | Validate ID | `parsePositiveIntParam` với `1`, `42`, `0`, `-5`, `1.5`, `abc`, `1 OR 1=1`, số vượt `MAX_SAFE_INTEGER`. | Chỉ nhận số nguyên dương an toàn; mọi giá trị sai trả về `null`. | `tests/unit/security-and-validation.test.ts` |
| UT-07 | Logging | `redactSensitive` với object lồng nhau chứa `password`, `authorization`, `token`, `otp`, `secret`. | Mọi trường nhạy cảm bị che thành `[REDACTED]`, trường thường giữ nguyên. | `tests/unit/security-and-validation.test.ts` |
| UT-08 | Security Header | Middleware `securityHeaders`. | Gỡ `X-Powered-By`, thiết lập `X-Content-Type-Options`, `X-Frame-Options: DENY`, `CSP`, `Referrer-Policy`, `Permissions-Policy`. | `tests/unit/security-and-validation.test.ts` |
| UT-09 | Rate Limiter | `createRateLimiter` với ngưỡng `maxRequests = 2`. | Request 1–2 qua (`200`), request 3 bị chặn (`429` + `Retry-After`); `reset()` và `DISABLE_RATE_LIMIT=true` hoạt động đúng. | `tests/unit/security-and-validation.test.ts` |
| UT-10 | Audit Hash Chain | `canonicalJson` và `verifyHashChainRows` khi JSONB đảo thứ tự key hoặc bị sửa dữ liệu / sửa `prev_hash`. | Chuỗi sạch báo `intact: true` bất kể thứ tự key JSONB; sửa payload báo `entry_hash mismatch`; đứt liên kết báo `prev_hash mismatch`. | `tests/unit/security-and-validation.test.ts` |

---

## 2. Kiểm thử Tích hợp End-to-End (E2E)

| ID | Bước nghiệp vụ | Thao tác | Kết quả kỳ vọng | File kiểm thử |
|---|---|---|---|---|
| E2E-01 | Healthcheck | `GET /api/health` | HTTP `200`, `database: "connected"`, có header `X-Request-Id`. | `tests/integration/e2e-flow.test.ts` |
| E2E-02 | Tạo & gửi duyệt | `ORGANIZER` gọi `POST /api/admin/programs` (kèm `commitHash`) → `POST /api/organizer/programs/:id/submit`. | Tạo thành công (`201`, `draft`), lưu đúng `seed_commitment`, sau khi gửi duyệt chuyển `pending_review`. | `tests/integration/e2e-flow.test.ts` |
| E2E-03 | Phân công & duyệt | `ADMIN` gọi `POST /api/admin/programs/:id/operators` rồi `PATCH /api/admin/programs/:id/status` (`upcoming`). | Phân công `DRAW_OPERATOR` (`201`), duyệt thành công và tự chuyển `active` khi `start_time <= now < end_time`. | `tests/integration/e2e-flow.test.ts` |
| E2E-04 | Giữ vé & Đặt đơn | `USER` giữ 2 vé → kiểm tra `is_mine: true` → tạo đơn `POST /api/orders` → lấy QR `GET /api/orders/:id/payment-qr`. | Giữ vé (`201`), tạo đơn (`201`, `pending`), trả link VietQR đúng số tiền. | `tests/integration/e2e-flow.test.ts` |
| E2E-05 | Thanh toán Idempotent | Gọi `POST /api/orders/:id/pay` 2 lần với cùng `Idempotency-Key`. | Lần 1: `200`, `confirmed`, `replayed: false`. Lần 2: `200`, header `X-Idempotent-Replayed: true`, cùng `payment_id`. | `tests/integration/e2e-flow.test.ts` |
| E2E-06 | Đóng bán, Quay & Xác minh | `ADMIN` đóng bán (`ended`) → `DRAW_OPERATOR` quay thưởng (`POST /api/admin/programs/:id/draw`) → gọi công khai `GET /api/programs/:id/verify`. | Quay thưởng `201`, sinh đúng người trúng; `/verify` trả `verified: true` và `storedResultHash === recomputedResultHash`. | `tests/integration/e2e-flow.test.ts` |
| E2E-07 | Quản lý người trúng | `DRAW_OPERATOR` xem `/api/operator/winners`, `ADMIN` xem `/api/admin/winners`, cập nhật `contacted` → `verified` → `awarded`, `USER` kiểm tra `/api/me/prizes`. | Trạng thái lưu đúng từng mốc, người mua thấy giải thưởng với `claim_status: "awarded"` và đúng `prize_value`. | `tests/integration/e2e-flow.test.ts` |
| E2E-08 | Toàn vẹn Audit | `ADMIN` gọi `GET /api/admin/audit/verify`. | HTTP `200`, `intact: true`, `brokenAtAuditId: null`. | `tests/integration/e2e-flow.test.ts` |

---

## 3. Kiểm thử Lỗi cạnh biên & Xử lý Đồng thời (Concurrency / Race Condition)

| ID | Kịch bản | Thao tác | Kết quả kỳ vọng | File kiểm thử |
|---|---|---|---|---|
| CC-01 | Race condition giữ vé | 25 tài khoản `USER` đồng thời gửi `POST /api/programs/:id/hold` cho cùng số `'01'`. | **Đúng 1** request trả `201`; **24** request trả `409` kèm `takenNumbers: ["01"]`; `0` lỗi 500. | `tests/integration/edge-cases-and-concurrency.test.ts` |
| CC-02 | Tránh Deadlock giữ nhiều vé | 2 buyer đồng thời giữ `['02', '03']` và `['03', '02']`. | Khóa theo thứ tự `ORDER BY ticket_id ASC FOR UPDATE` giúp hoàn tất sạch `[201, 409]`, không deadlock `40P01`. | `tests/integration/edge-cases-and-concurrency.test.ts` |
| CC-03 | Race thanh toán trùng | 10 request song song `POST /api/orders/:id/pay` với cùng `Idempotency-Key`. | Cả 10 request trả `200` (`confirmed`), bảng `payments` chỉ có **đúng 1 bản ghi**. | `tests/integration/edge-cases-and-concurrency.test.ts` |
| EC-01 | Hết hạn đơn hàng | Đặt `orders.expires_at` về quá khứ rồi gọi `POST /api/orders/:id/pay`. | Trả `400`, chuyển đơn sang `expired`, trả vé về `available` để buyer khác giữ được (`201`). | `tests/integration/edge-cases-and-concurrency.test.ts` |
| EC-02 | Tham số & lịch sai | Path param `not-a-number` / `-5`; lịch `startTime >= endTime`; duyệt chương trình chưa phân công `DRAW_OPERATOR`. | Trả đúng `400` / `409`, không gây lỗi PostgreSQL `22P02` hay HTTP `500`. | `tests/integration/edge-cases-and-concurrency.test.ts` |
| EC-03 | Guardrail quay thưởng | Quay khi `0` vé đã bán; quay khi còn đơn `pending` chưa hết hạn; quay lại lần 2; đổi trạng thái chương trình `completed`. | Đều bị chặn với HTTP `409` (hoặc `404` khi không ở trạng thái `ended`). | `tests/integration/edge-cases-and-concurrency.test.ts` |

---

## 4. Kiểm thử Bảo mật & Phân quyền (Security & RBAC)

| ID | Kịch bản | Thao tác | Kết quả kỳ vọng | File kiểm thử |
|---|---|---|---|---|
| SEC-01 | Ma trận RBAC 4 vai trò | Kiểm tra 12 nhóm endpoint (`/api/admin/*`, `/api/organizer/*`, `/api/operator/*`, `/api/me/*`) với cả 5 trạng thái (`anon`, `USER`, `ORGANIZER`, `DRAW_OPERATOR`, `ADMIN`). | Vai trò hợp lệ trả `200`; `anon` trả `401`; sai vai trò trả `403`. | `tests/security/security.test.ts` |
| SEC-02 | Thu hồi JWT tức thì | `ADMIN` thu hồi quyền `ORGANIZER` (`/revoke-role`) và khóa tài khoản (`/status: locked`), sau đó dùng lại JWT cũ chưa hết hạn. | Bị chặn ngay lập tức (`403` sau thu hồi quyền, `401` sau khi khóa). | `tests/security/security.test.ts` |
| SEC-03 | Giả mạo JWT | Gửi JWT ký bằng secret sai và JWT không chữ ký (`alg: none`). | Từ chối bằng HTTP `401`. | `tests/security/security.test.ts` |
| SEC-04 | SQL Injection | Gửi `' OR '1'='1`, `1; DROP TABLE users;--`, `' UNION SELECT ...` qua login, path param, query `search`. | Không gây lỗi `500`, không rò rỉ dữ liệu, CSDL nguyên vẹn. | `tests/security/security.test.ts` |
| SEC-05 | Headers & CORS | Kiểm tra header trên `/api/health` và gửi request có `Origin: https://evil-attacker.example.com`. | Đủ OWASP headers, không lộ `X-Powered-By`, CORS lạ bị chặn `403`. | `tests/security/security.test.ts` |
| SEC-06 | Brute-force Login | Bật rate limit và gửi > 30 request sai mật khẩu liên tiếp tới `/api/auth/login`. | Trả `429 Too Many Requests` kèm header `Retry-After`. | `tests/security/security.test.ts` |

---

## 5. Kiểm thử Hiệu năng (Performance Benchmarks)

| ID | Kịch bản đo | Tải mặc định | SLA mục tiêu (`p95`) | Script |
|---|---|---|---|---|
| PERF-01 | `GET /api/health` (DB `SELECT 1`) | 100 req / 20 concurrency | `<= 100 ms`, `0` lỗi | `benchmarks/load-test.ts` |
| PERF-02 | `POST /api/admin/programs` (tạo 1.000 vé bằng `generate_series`) | 1 req (1.000 rows) | `<= 500 ms`, `0` lỗi | `benchmarks/load-test.ts` |
| PERF-03 | `GET /api/programs` (danh sách enriched) | 100 req / 20 concurrency | `<= 250 ms`, `0` lỗi | `benchmarks/load-test.ts` |
| PERF-04 | `GET /api/programs/:id/tickets` (bảng 1.000 vé) | 100 req / 20 concurrency | `<= 250 ms`, `0` lỗi | `benchmarks/load-test.ts` |
| PERF-05 | `GET /api/admin/stats` (tổng hợp KPI) | 50 req / 10 concurrency | `<= 300 ms`, `0` lỗi | `benchmarks/load-test.ts` |
| PERF-06 | `POST /api/programs/:id/hold` (30 req tranh chấp cùng 1 số) | 30 req / 30 concurrency | `<= 500 ms`, `0` lỗi `5xx` | `benchmarks/load-test.ts` |