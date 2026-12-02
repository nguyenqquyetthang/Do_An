# Quy trình Logging, Sao lưu (Backup) & Phục hồi (Restore) — LuckyDraw

Tài liệu quy định chuẩn ghi log vận hành, chính sách sao lưu cơ sở dữ liệu PostgreSQL và quy trình diễn tập khôi phục sự cố (Disaster Recovery).

---

## 1. Logging có cấu trúc (Structured JSON Logging)

Backend sử dụng middleware [`requestLogger`](../../backend/src/middleware/logger.ts) và hàm `logEvent`:

- **Định dạng:** Mỗi dòng là một JSON object (`timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `ip`, `userId`, `role`).
- **Phân mức log:**
  - `INFO`: Request HTTP thành công (`2xx`/`3xx`) và sự kiện vận hành bình thường.
  - `WARN`: Lỗi phía client (`400`, `404`, `409`).
  - `SECURITY`: Các sự kiện nhạy cảm (`401`, `403`, `429`, đăng nhập sai, khóa tài khoản, CORS bị từ chối, vượt ngưỡng rate limit).
  - `ERROR`: Lỗi máy chủ (`5xx`), lỗi kết nối DB hoặc lỗi đồng bộ trạng thái.
- **Tương quan truy vết (`X-Request-Id`):** Mọi response đều gắn header `X-Request-Id` để đối chiếu giữa báo lỗi trên trình duyệt và log backend.
- **Bảo vệ dữ liệu nhạy cảm:** `redactSensitive()` tự động che toàn bộ các trường `password`, `token`, `authorization`, `otp`, `secret`, `jwt_secret`, `smtp_app_password`, `cloudinary_api_secret` thành `[REDACTED]`.
- **Ghi log ra file:** Bật `LOG_TO_FILE=true` và cấu hình `LOG_FILE_PATH=logs/app.log` (trong Docker Compose đã mount volume `backend_logs:/app/logs`).

### Audit Trail chống sửa xóa (Tamper-Evident Hash Chain)
- Các hành động nghiệp vụ quan trọng (tạo/duyệt chương trình, giữ vé, tạo đơn, thanh toán, quay thưởng, cập nhật người trúng, thay đổi quyền/trạng thái tài khoản) được ghi vào bảng `audit_logs` thông qua [`writeAuditLog`](../../backend/src/services/audit.service.ts).
- Mỗi bản ghi liên kết SHA-256 với bản ghi liền trước (`prev_hash` → `entry_hash`) và dùng `pg_advisory_xact_lock` để đảm bảo thứ tự chuỗi ngay cả khi có nhiều giao dịch ghi đồng thời.
- Admin có thể kiểm tra tức thì toàn vẹn chuỗi bằng nút **"Kiểm tra toàn vẹn"** trên giao diện `/quan-tri/nhat-ky` hoặc gọi `GET /api/admin/audit/verify`.

---

## 2. Chính sách Sao lưu Cơ sở dữ liệu (PostgreSQL Backup)

| Thông số | Mục tiêu |
|---|---|
| **RPO (Recovery Point Objective)** | <= 24 giờ (sao lưu tự động hằng ngày lúc 02:00 UTC + sao lưu thủ công trước mỗi đợt quay thưởng lớn). |
| **RTO (Recovery Time Objective)** | <= 15 phút với tệp `.dump` nén định dạng custom PostgreSQL. |
| **Định dạng lưu trữ** | Tạo đồng thời 2 định dạng: `.dump` (phục hồi nhanh bằng `pg_restore --single-transaction`) và `.sql.gz` (dễ kiểm tra/đọc bằng văn bản), kèm tệp checksum `.sha256`. |
| **Thời gian lưu trữ (Retention)** | Mặc định `RETENTION_DAYS=14` ngày (tự động xóa bản cũ hơn). |

### Chạy sao lưu thủ công
```bash
# Chạy qua npm script (tự động đọc .env; hỗ trợ cả pg_dump local lẫn Docker Compose postgres)
npm run db:backup

# Hoặc chạy trực tiếp với thư mục tùy chỉnh
BACKUP_DIR=/var/backups/luckydraw RETENTION_DAYS=30 ./scripts/backup-db.sh
```

### Lịch chạy tự động (Cron trên Linux/macOS)
Thêm vào `crontab -e` (chạy mỗi ngày lúc 02:00):
```cron
0 2 * * * cd /path/to/Do_An && /bin/bash scripts/backup-db.sh >> logs/backup.log 2>&1
```

---

## 3. Quy trình Phục hồi & Diễn tập (Restore Drill)

Script [`scripts/restore-db.sh`](../../scripts/restore-db.sh) tự động:
1. Kiểm tra tính toàn vẹn SHA-256 của tệp sao lưu dựa trên tệp `.sha256` đi kèm (dừng ngay nếu file bị hỏng/chỉnh sửa).
2. Yêu cầu xác nhận trước khi ghi đè dữ liệu (hoặc truyền `--yes` trong kịch bản tự động).
3. Khôi phục toàn bộ trong một transaction (`--clean --if-exists --single-transaction`) để tránh trạng thái nửa vời nếu có lỗi.

### Lệnh phục hồi
```bash
# Phục hồi có xác nhận tương tác
npm run db:restore -- backups/lottery_distribution_20260420T020000Z.dump

# Hoặc chạy không cần hỏi (CI / DR drill)
./scripts/restore-db.sh backups/lottery_distribution_20260420T020000Z.dump --yes
```

### Checklist xác minh sau khi phục hồi
1. Gọi `GET /api/health` xác nhận `database: "connected"`.
2. Đăng nhập bằng tài khoản `ADMIN` và gọi `GET /api/admin/audit/verify` xác nhận `intact: true`.
3. Kiểm tra lại số lượng bản ghi tại `lottery_programs`, `orders`, `payments`, `draws`, `winners`.
