# Hướng dẫn Triển khai (Deployment Guide) — LuckyDraw

Tài liệu hướng dẫn triển khai hệ thống LuckyDraw trên môi trường phát triển cục bộ (Local Development) và môi trường đóng gói Production bằng Docker Compose + Nginx.

---

## 1. Kiến trúc Triển khai

```text
Browser ──► Nginx Frontend (:8080 -> :80)
               ├── Static SPA (React/Vite dist/)
               └── /api/* ──► Backend Express API (:3000)
                                 └── PostgreSQL 16 (:5432)
                                       ├── Volume: postgres_data
                                       └── Mount:  ./backups
```

---

## 2. Triển khai nhanh bằng Docker Compose (Khuyến nghị)

### Bước 1: Chuẩn bị file cấu hình `.env`
```bash
cp .env.example .env
```
Cập nhật tối thiểu các biến bảo mật trong `.env`:
- `DB_PASSWORD`: Mật khẩu PostgreSQL mạnh.
- `JWT_SECRET`: Chuỗi ngẫu nhiên tối thiểu 32 ký tự (`openssl rand -hex 32`).
- `FRONTEND_ORIGIN`: `http://localhost:8080` (hoặc tên miền thật nếu triển khai VPS).

### Bước 2: Build và khởi chạy toàn bộ stack
```bash
docker compose up -d --build
```
Khi khởi chạy lần đầu, container `postgres` sẽ tự động nạp:
1. `database/scripts/init.sql` (schema đầy đủ + index tối ưu hiệu năng)
2. `database/scripts/seed.sql` (4 tài khoản mẫu `ADMIN`, `ORGANIZER`, `DRAW_OPERATOR`, `USER`)

### Bước 3: Kiểm tra trạng thái sức khỏe (Healthcheck)
```bash
docker compose ps
curl -s http://localhost:8080/healthz
curl -s http://localhost:8080/api/health
```
Kết quả mong đợi từ `/api/health`:
```json
{
  "status": "ok",
  "database": "connected",
  "uptimeSeconds": 12,
  "timestamp": "..."
}
```
Truy cập ứng dụng trên trình duyệt tại: **http://localhost:8080**

### Bước 4: Xem log & Dừng dịch vụ
```bash
# Xem log JSON của backend theo thời gian thực
docker compose logs -f backend

# Dừng hệ thống (giữ nguyên dữ liệu CSDL)
docker compose down

# Reset sạch dữ liệu (CHỈ dùng khi muốn khởi tạo lại DB từ đầu)
docker compose down -v
```

---

## 3. Triển khai Local (Không dùng Docker)

### Yêu cầu
- Node.js `>= 20` và npm `>= 10`
- PostgreSQL `16` đang chạy

### Các bước chạy
```bash
# 1. Cài đặt dependencies
npm ci

# 2. Cấu hình biến môi trường
cp .env.example .env
# Sửa DATABASE_URL và JWT_SECRET trong .env

# 3. Khởi tạo CSDL & dữ liệu mẫu
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/init.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/009_program_commitment_and_audit_hash.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/seed.sql

# 4. Chạy chế độ phát triển (Backend :3000 + Frontend Vite :5173)
npm run dev:full

# Hoặc build production
npm run build
npm run build:api
npm run start:api
```

---

## 4. Nâng cấp CSDL hiện có (Migration)

Nếu cơ sở dữ liệu đã được khởi tạo trước bản `v1.0.0`, chạy migration bổ sung (an toàn chạy lại nhiều lần — idempotent):
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/009_program_commitment_and_audit_hash.sql
```

---

## 5. Quy trình Rollback nhanh

1. Sao lưu trạng thái hiện tại trước khi nâng cấp:
   ```bash
   npm run db:backup
   ```
2. Nếu bản phát hành mới gặp sự cố:
   - Checkout lại tag/commit ổn định trước đó (`git checkout v1.0.0`).
   - Dựng lại container: `docker compose up -d --build`.
   - Nếu cần hoàn tác dữ liệu DB: `./scripts/restore-db.sh backups/<ten_file>.dump --yes`.

---

## 6. Tích hợp CI/CD (GitHub Actions)

- **CI (`.github/workflows/ci.yml`):** Tự động chạy trên mỗi `push` / `pull_request`: `npm run typecheck`, `npm run build`, `npm run build:api`, `npm run test:unit`, khởi tạo PostgreSQL 16 service và chạy `npm run test:integration` + `npm run test:security`.
- **CD (`.github/workflows/cd.yml`):** Chạy khi push tag `v*` hoặc kích hoạt thủ công (`workflow_dispatch`): build 2 target Docker (`backend`, `frontend`), chạy smoke-test toàn bộ `docker compose` xác nhận `/healthz` và `/api/health`, và đẩy image lên GitHub Container Registry (`ghcr.io`) khi được bật.
