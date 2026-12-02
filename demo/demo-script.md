# Kịch bản Demo Bảo vệ Đồ án (Demo Script) — LuckyDraw v1.0.0

- **Thời lượng dự kiến:** 10–12 phút
- **URL triển khai Docker:** `http://localhost:8080` (hoặc local dev `http://localhost:5173`)
- **Tài khoản demo (đã seed sẵn trong `database/scripts/seed.sql`):**
  - `ORGANIZER`: `organizer@luckydraw.vn` / `organizer123`
  - `ADMIN`: `admin@luckydraw.vn` / `admin123`
  - `DRAW_OPERATOR`: `operator@luckydraw.vn` / `admin123`
  - `USER`: `user@luckydraw.vn` / `user123`

---

## Chuẩn bị trước khi trình bày (2 phút trước giờ bảo vệ)

```bash
# Khởi chạy toàn bộ hệ thống bằng Docker Compose
docker compose up -d --build

# Xác nhận API và CSDL đã sẵn sàng
curl -s http://localhost:8080/api/health
```
Mở sẵn 2 cửa sổ trình duyệt (1 cửa sổ thường cho vai trò quản trị, 1 cửa sổ Ẩn danh cho người mua `USER`).

---

## Phần 1: Khởi tạo & Phê duyệt Chương trình (2 phút)

1. **Đăng nhập `ORGANIZER` (`organizer@luckydraw.vn`):**
   - Vào `/quan-tri/chuong-trinh` → nhấn **Tạo chương trình mới**.
   - Nhập mã chương trình (ví dụ `LD-DEMO-2026`), tên chương trình, tổng số vé `50`, giá vé `20.000đ`, giải thưởng `5.000.000đ`, thời gian mở bán bắt đầu từ hiện tại.
   - Nhấn mạnh với hội đồng: Hệ thống tự động sinh **cam kết mã hóa trước khi mở bán (`seed_commitment` — SHA-256)** và tạo toàn bộ vé bằng 1 câu `generate_series`.
   - Bấm **Gửi duyệt** → trạng thái chuyển sang `pending_review`.
   - Thử truy cập thẳng `/quan-tri/tai-khoan` để minh họa **RBAC Frontend + Backend** chặn quyền `ORGANIZER`.

2. **Đăng nhập `ADMIN` (`admin@luckydraw.vn`):**
   - Vào `/quan-tri/chuong-trinh`:
     - Chọn **Phân công ban quay thưởng** → gán `operator@luckydraw.vn` (`DRAW_OPERATOR`).
     - Nhấn **Phê duyệt** → chương trình tự kích hoạt sang `active` và xuất hiện công khai ngoài trang chủ.

---

## Phần 2: Mua số, Chống Tranh chấp & Thanh toán Idempotent (2.5 phút)

3. **Đăng nhập `USER` (`user@luckydraw.vn`) trên cửa sổ Ẩn danh:**
   - Vào trang chủ `/` → chọn chương trình `LD-DEMO-2026`.
   - Chọn 2–3 số trên bảng vé → nhấn **Giữ số & Đặt mua**.
   - Giải thích cơ chế chống bán trùng: Backend dùng giao dịch PostgreSQL `ORDER BY ticket_id ASC FOR UPDATE` khóa hàng nguyên tử, trả `409` kèm danh sách `takenNumbers` nếu có người khác giữ trước.
   - Hệ thống tạo đơn hàng `pending` và hiển thị mã **VietQR thanh toán mô phỏng**.
   - Nhấn **Xác nhận đã chuyển khoản** → đơn chuyển sang `confirmed`, vé chuyển `sold`, sinh bản ghi `payments` (được bảo vệ bởi `Idempotency-Key` chống trừ tiền/ghi nhận trùng).
   - Mở `/don-hang` để xem lại vé đã mua.

---

## Phần 3: Đóng bán, Quay thưởng Commit–Reveal & Xác minh Công khai (2.5 phút)

4. **Đóng bán (`ADMIN`) & Quay thưởng (`DRAW_OPERATOR`):**
   - `ADMIN` tại `/quan-tri/chuong-trinh` nhấn **Khóa bán** (`ended`).
   - Đăng nhập `DRAW_OPERATOR` (`operator@luckydraw.vn`) → mở `/quan-tri/quay-so`.
   - Chọn chương trình `LD-DEMO-2026`, nhập **Public Seed** (ví dụ `DEMO-BAO-VE-DO-AN-2026`) → nhấn **Công bố kết quả**.
   - Backend chạy động cơ `Commit-Reveal SHA-256 v1`, lưu `draws`, `draw_results`, tự đối khớp vé đã bán (`confirmed`) để sinh bản ghi `winners` và khóa chương trình sang `completed`.

5. **Tự xác minh minh bạch (Public Verification — không cần đăng nhập):**
   - Mở `/ket-qua` → chọn chương trình `LD-DEMO-2026`.
   - Nhấn **Tự kiểm tra kết quả** (hoặc mở `GET /api/programs/<id>/verify`): trình duyệt và server đều tính lại SHA-256 độc lập từ `seed_commitment` + `revealed_seed` và xác nhận khớp **100% (`verified: true`)**.

---

## Phần 4: Quản lý Người trúng, Audit Hash Chain, Bảo mật & Kiểm thử Tự động (3 phút)

6. **Quản lý trao thưởng (`DRAW_OPERATOR` / `ADMIN`):**
   - Mở `/quan-tri/ban-quay` → xem danh sách người trúng thưởng, thử ô tìm kiếm và lọc trạng thái.
   - Nhấn **Cập nhật trạng thái** → hộp thoại Dialog hiện lên → cập nhật `contacted` → `verified` → `awarded` kèm ghi chú/link minh chứng.
   - Quay lại cửa sổ `USER` → mở `/giai-thuong` để thấy giải thưởng đã cập nhật trạng thái **Đã trao thưởng** và giá trị giải thực tế.

7. **Kiểm toán & Bảo mật (`ADMIN`):**
   - Mở `/quan-tri/tong-quan` (thống kê KPI thực từ PostgreSQL) và `/quan-tri/nhat-ky`.
   - Nhấn **Kiểm tra toàn vẹn chuỗi Audit** (`/api/admin/audit/verify`) → hiển thị banner xanh xác nhận chuỗi SHA-256 nguyên vẹn (`intact: true`).

8. **Trình chiếu nhanh bộ kiểm thử tự động & sao lưu trên Terminal:**
   ```bash
   # Chạy kiểm thử tự động (Unit + E2E + Race condition 25 luồng + Security/RBAC)
   npm test

   # Chạy benchmark hiệu năng
   npm run benchmark

   # Chạy sao lưu PostgreSQL có checksum SHA-256
   npm run db:backup
   ```