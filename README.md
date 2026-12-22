# LuckyDraw

Đây là nền tảng quay số LuckyDraw, chạy bằng React + TypeScript + Vite và
đọc dữ liệu nghiệp vụ từ API PostgreSQL.

## Chạy frontend

```bash
npm install
npm run dev
```

### Truy cập từ máy khác trong cùng mạng

Khởi động cả frontend và API từ máy đang chạy ứng dụng:

```bash
npm run dev:full
```

Trên máy chủ, chạy `ipconfig` và lấy địa chỉ IPv4 của card mạng đang kết nối.
Trên máy khác cùng Wi-Fi/mạng LAN, mở `http://<IPv4-máy-chủ>:5173` (thay
`<IPv4-máy-chủ>` bằng địa chỉ vừa lấy). Frontend chuyển tiếp `/api` tới backend,
nên không cần mở cổng API 3000 cho các máy khác. Nếu Windows Firewall hỏi, cho
phép Node.js truy cập mạng **Private**; không cấu hình chuyển tiếp cổng router
nếu chỉ cần dùng trong mạng nội bộ.

## Chạy backend và kết nối PostgreSQL

1. Tạo database `lottery_distribution` trong PostgreSQL.
2. Chạy `database/scripts/init.sql` trên database vừa tạo.
   Nếu database đã tồn tại, chạy thêm `database/migrations/002_program_review_workflow.sql`
   và `database/migrations/003_draw_operator_workflow.sql` để bổ sung trạng thái
   duyệt chương trình, vai trò ban tổ chức quay thưởng và bảng phân công. Chạy
   thêm `database/migrations/006_announced_winning_numbers.sql` để hỗ trợ nhập
   số công bố trực tiếp và lưu trường hợp không có vé trúng hợp lệ, sau đó chạy
   `database/migrations/007_email_verification_and_profile_contact.sql` để thêm
   xác minh OTP qua Gmail và phương thức liên lạc trong hồ sơ, rồi chạy
   `database/migrations/008_account_security_otp.sql` để bật OTP đổi/khôi phục
   tên tài khoản và mật khẩu.
3. Kiểm tra file `.env` ở thư mục gốc. File này không được commit và chứa
   `DATABASE_URL`, `JWT_SECRET`, `PORT`, cấu hình CORS và `SMTP_USER`,
   `SMTP_APP_PASSWORD`. Tạo App Password trong tài khoản Google đã bật xác minh
   2 bước; Nodemailer gửi qua Gmail SMTP `smtp.gmail.com`, không cần dịch vụ email
   bên thứ ba hay máy chủ email riêng. Thêm `CLOUDINARY_CLOUD_NAME`,
   `CLOUDINARY_API_KEY` và `CLOUDINARY_API_SECRET` để lưu ảnh/video lên Cloudinary.
4. Khởi động API:

```bash
npm run dev:api
```

Hoặc chạy frontend và API cùng lúc:

```bash
npm run dev:full
```

API chạy mặc định tại `http://localhost:3000` và kiểm tra nhanh bằng:

```bash
curl http://localhost:3000/api/health
```

Nếu trình duyệt báo `Failed to fetch`, hãy mở
`http://localhost:3000/api/health`. Kết quả đúng là
`{"status":"ok","database":"connected"}`. Nếu không đúng, kiểm tra PostgreSQL
đang chạy và các giá trị kết nối trong `.env` ở thư mục gốc.

Organizer có thể tải ảnh tối đa 10MB và video tối đa 100MB khi tạo chương trình.
Backend stream tệp lên Cloudinary; URL HTTPS trả về được lưu cùng giải thưởng
trong PostgreSQL. Credential Cloudinary chỉ được đọc từ `.env` phía backend.

## Chạy toàn bộ ứng dụng bằng Docker

Cài Docker Desktop (Windows/macOS) hoặc Docker Engine kèm Docker Compose, sau đó
tạo file `.env` từ mẫu:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Trong `.env`, thay `DB_PASSWORD` và `JWT_SECRET` bằng giá trị riêng. Bổ sung hoặc
cập nhật `DOCKER_DATABASE_URL` để dùng cùng thông tin đăng nhập và database với
các biến `DB_*`, nhưng dùng hostname `db`; mã hóa ký tự đặc biệt trong mật khẩu
theo chuẩn URL. Ví dụ:

```dotenv
DOCKER_DATABASE_URL=postgresql://postgres:your_password@db:5432/lottery_distribution
```

Với triển khai có tên miền, đặt `DOCKER_FRONTEND_ORIGIN` thành origin đầy đủ,
ví dụ `https://luckydraw.example.com`. SMTP và Cloudinary là tùy chọn; cần cấu
hình các biến tương ứng nếu sử dụng gửi email hoặc tải ảnh/video.

Khởi động dịch vụ:

```powershell
docker compose up --build -d
```

Mở `http://localhost:8080` (hoặc cổng đặt trong `APP_PORT`). Nginx phục vụ
frontend, chuyển tiếp `/api` đến backend; PostgreSQL chỉ được truy cập trong
mạng Docker. Trạng thái dịch vụ có thể xem bằng `docker compose ps`, nhật ký bằng
`docker compose logs -f`.

Schema ban đầu và các migration hiện có được áp dụng tự động **chỉ khi volume
PostgreSQL được tạo lần đầu**. Dữ liệu nằm trong volume `postgres_data` và được
giữ lại khi dừng hoặc dựng lại container. Không xóa volume nếu cần giữ dữ liệu;
với database đã tồn tại, hãy tự áp dụng migration còn thiếu trước khi chạy bản
ứng dụng mới.

### Tài khoản và phân quyền

Người dùng chỉ có thể tự đăng ký tài khoản **người mua vé số (`USER`)**:
nhập OTP được gửi tới Gmail để kích hoạt rồi mới đăng nhập, chọn số, tạo đơn hàng
và thanh toán. Lần đăng nhập đầu tiên sẽ yêu cầu bổ sung số điện thoại, địa chỉ
và phương thức liên lạc trước khi tạo đơn mua vé. Người dùng có thể đăng nhập
bằng Gmail hoặc tên tài khoản; đổi tên tài khoản, đổi mật khẩu và khôi phục thông
tin đăng nhập đều cần OTP gửi đến Gmail đã xác minh. Tài khoản **`ORGANIZER`** và
**`ADMIN`** được cấp riêng trong database; API đăng ký công khai cũng luôn ép
vai trò mới thành `USER`, không tin role do client gửi lên.

Vai trò **`ADMIN`** không thể tự đăng ký; chỉ tài khoản quản trị được cấp trong
database mới có quyền quản trị toàn hệ thống. Backend luôn kiểm tra role trong
JWT nên việc ẩn route ở frontend không phải là cơ chế bảo mật duy nhất.

Vai trò **`DRAW_OPERATOR`** do Admin cấp. Ban tổ chức chỉ được xem chương trình
được phân công. Sau khi chương trình kết thúc và không còn đơn chờ thanh toán,
người điều hành nhập số được công bố trực tiếp cho từng giải. Hệ thống đối chiếu
với vé đã thanh toán để hiện thông tin liên hệ người trúng; nếu không có vé hợp
lệ thì ghi nhận giải không có người trúng. Kết quả và nhật ký audit được lưu
trong một transaction, không thể nhập lại chương trình đã có kết quả.

### Xác minh email người mua bằng Gmail SMTP

Thêm `SMTP_USER` là địa chỉ Gmail gửi thư và `SMTP_APP_PASSWORD` là App Password
16 ký tự vào `.env` (không dùng mật khẩu Gmail thông thường). Người mua đăng ký,
nhập OTP 6 chữ số trong email trong vòng 10 phút để kích hoạt tài khoản. Có thể
yêu cầu gửi lại OTP sau 60 giây; mã hết hạn và bị giới hạn tối đa 5 lần nhập sai.
Tài khoản chưa xác minh và hồ sơ chưa hoàn thiện đều bị backend chặn tạo đơn mua vé.

### Cấp quyền Admin bằng database

Tạo tài khoản mới ở màn hình đăng ký như một người mua vé. Mật khẩu lúc này
được backend tự băm bằng bcrypt. Sau đó, kết nối vào database
`lottery_distribution` và đổi duy nhất role của tài khoản:

```sql
UPDATE users
SET role_id = (SELECT role_id FROM roles WHERE role_name = 'ADMIN'),
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(email) = LOWER('admin@luckydraw.vn');
```

Kiểm tra kết quả:

```sql
SELECT u.username, u.email, r.role_name
FROM users u
JOIN roles r ON r.role_id = u.role_id
WHERE LOWER(u.email) = LOWER('admin@luckydraw.vn');
```

Kết quả phải là `ADMIN`. Không sửa `password_hash`; tài khoản vẫn đăng nhập
bằng đúng email và mật khẩu đã đăng ký. Vì bảng `users` chỉ có một cột
`role_id`, mỗi tài khoản chỉ có một vai trò duy nhất: `USER`, `ORGANIZER`,
`ADMIN` hoặc `AUDITOR`, không thể dùng song song nhiều chức năng.

Sau khi đăng nhập, frontend chuyển theo role đã được backend xác thực:

- `ADMIN`, `ORGANIZER`, `DRAW_OPERATOR` → `/quan-tri`
- `USER` → khu vực người mua vé

Các trang trong khu vực người mua chỉ dành cho `USER`. Tài khoản quản trị, nhà
tổ chức và ban trao thưởng truy cập khu quản trị; nếu mở đường dẫn người mua,
hệ thống sẽ chuyển về `/quan-tri`.

Build production:

```bash
npm run build:api
npm run start:api
```

Build kiểm tra TypeScript và tạo bản production:

```bash
npm run build
```

## Cấu trúc MVC

- `frontend/src/data/`: model và kiểu dữ liệu dùng chung của giao diện.
- `frontend/src/pages/` và `frontend/src/components/`: view React, giữ nguyên route và giao diện người dùng.
- `frontend/src/store/` và `frontend/src/hooks/`: controller/state layer, điều phối giao diện với API.
- `frontend/src/lib/`: API client, formatter và các tiện ích nghiệp vụ.
- `backend/src/controllers/`: controller xử lý nghiệp vụ HTTP.
- `backend/src/middleware/`: xác thực JWT, phân quyền và xử lý route bất đồng bộ.
- `backend/src/db.ts`: lớp truy cập dữ liệu PostgreSQL.
- `backend/src/config/`: cấu hình môi trường; `backend/src/app.ts` cấu hình Express, `backend/src/server.ts` chỉ khởi động tiến trình.
- `database/`: migration, seed, schema và script SQL.
- `tests/`: E2E, load, security và dữ liệu kiểm thử.
- `docs/`: SRS, kiến trúc, API, kế hoạch test và ADR.
- `research/`, `data/`, `benchmarks/`, `reports/`: tài liệu nghiên cứu, dữ liệu, benchmark và báo cáo.
- `infra/`, `scripts/`, `.github/`: hạ tầng, script tiện ích và workflow CI/CD.

## Trạng thái hiện tại

Frontend đã có các luồng trang chủ, chương trình, chi tiết chương trình, chọn
vé, checkout, thanh toán, vé của tôi, kết quả, xác minh, người trúng
thưởng và các màn hình quản trị. Backend cung cấp API cho xác thực, chương
trình, vé, giữ vé có khóa giao dịch, đơn hàng, thanh toán, kết quả và
quay số quản trị. Frontend gọi API backend; khi database hoặc API chưa chạy, các màn hình sẽ
hiển thị trạng thái lỗi/tải dữ liệu thay vì dùng dữ liệu giả.

---

## Giao diện người dùng
1. Trang chủ

Hiển thị:

Danh sách chương trình quay số đang mở
Chương trình sắp mở
Chương trình đã kết thúc
Giải thưởng nổi bật
Thời gian còn lại
Giá mỗi số
Số lượng số đã được đặt / còn lại

Ví dụ:

--------------------------------------------------
 LOGO        Trang chủ | Chương trình | Kết quả | Đăng nhập
--------------------------------------------------

       CHƯƠNG TRÌNH ĐANG DIỄN RA

  [Ảnh tài sản/giải thưởng]

  iPhone / Xe / Tài sản mô phỏng
  Giá trị giải: 10.000.000 điểm

  Giá mỗi số: 1.000 điểm
  Đã chọn: 7.250 / 10.000 số

       Còn 02 ngày 13 giờ

             [ XEM CHƯƠNG TRÌNH ]
--------------------------------------------------
2. Danh sách chương trình quay số

Có bộ lọc:

Đang diễn ra
Sắp diễn ra
Đã kết thúc
Giá trị giải thưởng
Khoảng thời gian

Card chương trình:

┌─────────────────────────────┐
│        ẢNH GIẢI THƯỞNG     │
│                             │
│  Chương trình #001          │
│  Giải thưởng: ...           │
│  1 số: 1.000 điểm           │
│  Còn: 1.245 số              │
│                             │
│       [ Chọn số ]           │
└─────────────────────────────┘
3. Chi tiết chương trình

Đây là một trong những màn hình quan trọng nhất.

Hiển thị:

Tên chương trình
Mô tả
Hình ảnh giải thưởng
Giá trị giải thưởng
Giá mỗi số
Tổng số số
Số đã bán/đặt
Thời gian mở
Thời gian đóng
Giải thưởng duy nhất: tên, hình ảnh/video và giá trị
Thể lệ
Cách quay số
Trạng thái chương trình

Có nút:

[ Chọn số dự thưởng ]

4. Giao diện chọn số

Đây là giao diện đặc trưng của đồ án.

Ví dụ:

Chương trình #001

Số dự thưởng:

[0001] [0002] [0003] [0004] [0005]
[0006] [0007] [0008] [0009] [0010]
[0011] [0012] [0013] [0014] [0015]
...

□ Trống
■ Đã chọn
■ Đã bán

Số đã chọn: 0007, 0025, 0158

Tổng: 3.000 điểm

              [ Tiếp tục ]

Cần thể hiện rõ trạng thái:

🟢 Còn trống
🔵 Người dùng đang giữ
🔴 Đã bán
⚪ Không khả dụng

Phần này rất quan trọng để demo bài toán đồng thời, ví dụ hai người cùng chọn số 0007 thì hệ thống chỉ cho một người giữ thành công.

5. Xác nhận đơn hàng

Hiển thị:

XÁC NHẬN ĐƠN HÀNG

Chương trình: Chương trình #001

Số:
0007
0025
0158

Số lượng: 3
Đơn giá: 1.000 điểm

Tổng: 3.000 điểm

Thời gian giữ số: 10 phút

[ Quay lại ]     [ Xác nhận ]
6. Thanh toán mô phỏng

Không cần cổng thanh toán thật.

Có thể làm giao diện:

THANH TOÁN MÔ PHỎNG

Đơn hàng: #ORD000123

Số dư hiện tại:
20.000 điểm

Giá trị đơn hàng:
3.000 điểm

Phương thức:
○ Ví mô phỏng
○ Mã thanh toán mô phỏng

          [ Thanh toán ]

Sau khi thanh toán:

✓ THANH TOÁN THÀNH CÔNG

Mã đơn hàng: ORD000123

Các số dự thưởng:
0007
0025
0158

          [ Xem vé ]
7. Vé / số dự thưởng của tôi

Người dùng có thể xem:

Chương trình
Số dự thưởng
Mã đơn hàng
Trạng thái
Thời gian mua
Kết quả

Ví dụ:

VÉ CỦA TÔI

┌───────────────────────────────────────┐
│ Chương trình #001                    │
│                                       │
│ Số: 0007                              │
│ Trạng thái: Đang chờ quay             │
│                                       │
│ [ Xem chi tiết ]                      │
└───────────────────────────────────────┘
8. Lịch sử đơn hàng
Mã đơn       Chương trình       Số lượng    Tổng       Trạng thái
ORD001       CT #001             3           3.000      Thành công
ORD002       CT #002             5           5.000      Thành công
ORD003       CT #003             2           2.000      Hết hạn
9. Kết quả quay số

Đây cũng là màn hình quan trọng.

KẾT QUẢ QUAY SỐ

Chương trình #001

Thời gian quay:
03/10/2026 - 20:00

GIẢI ĐẶC BIỆT
Số: 05821

GIẢI NHẤT
Số: 01235

GIẢI NHÌ
Số: 00125
Số: 08321

[ Xác minh kết quả ]
10. Trang xác minh kết quả

Để phục vụ mục tiêu "quay số có khả năng tái kiểm chứng".

Ví dụ:

XÁC MINH KẾT QUẢ

Commitment:
8f92a7...abc

Public Seed:
20261003

Randomness:
a82f91...xyz

Thuật toán:
SHA-256

Kết quả:
05821

              [ XÁC MINH ]

Sau khi xác minh:

✓ KẾT QUẢ HỢP LỆ

Seed + Commitment khớp.
Kết quả có thể tái kiểm chứng.
11. Trang người trúng thưởng

Hiển thị:

Chương trình
Số trúng
Người trúng
Giải thưởng
Trạng thái nhận thưởng

Có thể ẩn bớt thông tin cá nhân:

NGƯỜI TRÚNG THƯỞNG

Chương trình #001

Giải thưởng duy nhất
Số: 05821
Người trúng: Nguyễn V*** T***
Trạng thái: Đã xác nhận
2. Giao diện quản trị viên

Admin nên có Dashboard riêng.

12. Dashboard Admin
--------------------------------------------------
 ADMIN DASHBOARD
--------------------------------------------------

 Chương trình      Đơn hàng       Người dùng
     12               1.250          3.842

 Số dự thưởng      Doanh thu mô phỏng
    85.420             125.000.000 điểm

--------------------------------------------------

 Chương trình đang hoạt động

 #001    7.250/10.000 số       Đang diễn ra
 #002    3.200/5.000 số        Đang diễn ra
 #003    5.000/5.000 số        Đã đóng
--------------------------------------------------
3. Quản lý chương trình

Admin có CRUD:

Danh sách
Mã      Tên chương trình     Thời gian      Trạng thái
001     Chương trình A       ...            Active
002     Chương trình B       ...            Upcoming
003     Chương trình C       ...            Closed
Tạo chương trình

Form:

Tên chương trình       [____________]

Mô tả                   [____________]

Giải thưởng             [____________]

Giá trị giải thưởng     [____________]

Tổng số vé              [____________]

Giá mỗi số              [____________]

Thời gian bắt đầu       [____________]

Thời gian kết thúc      [____________]

Thuật toán random       [ SHA-256      ]

[ Lưu nháp ] [ Công bố ]
4. Quản lý số dự thưởng

Admin xem được toàn bộ số:

Số       Người dùng       Trạng thái       Đơn hàng
0001     Nguyễn A         Sold             ORD001
0002     --               Available        --
0003     Trần B           Held             ORD002
...

Có thể tìm:

Theo số
Theo người dùng
Theo trạng thái
Theo đơn hàng
5. Quản lý đơn hàng
ORD001
User: Nguyễn Văn A
Chương trình: #001
Số lượng: 3
Tổng: 3.000 điểm
Thanh toán: Success
Created: ...

Admin có thể xem lịch sử nhưng không nên cho sửa trực tiếp dữ liệu giao dịch đã hoàn tất.

Điều này phù hợp với mục tiêu auditability của đề tài.

6. Quản lý quay số

Đây là màn hình Admin quan trọng nhất.

CHƯƠNG TRÌNH #001

Trạng thái: CLOSED

Số vé hợp lệ: 8.532

Commit:
8f92a7...

Public Seed:
____________

             [ TẠO KẾT QUẢ ]

--------------------------------

Kết quả:

Giải thưởng duy nhất: 05821

             [ CÔNG BỐ ]

Sau khi công bố thì không cho chỉnh sửa kết quả.

7. Audit Log

Vì đề tài của bạn nhấn mạnh:

tính đúng đắn giao dịch + khả năng kiểm toán + bảo mật

nên nên có riêng một màn hình:

AUDIT LOG

Thời gian          User       Action          Entity
20:01:23            Admin      CREATE          Program
20:05:12            User01     HOLD            Ticket
20:05:25            User01     PAYMENT         Order
20:10:42            Admin      DRAW            Program
20:10:45            Admin      PUBLISH         Result
Người dùng

Email: user@luckydraw.vn
Mật khẩu: user123
Vào trang mua vé và xem vé
Quản lý

Email: admin@luckydraw.vn
Mật khẩu: admin123
Vào dashboard quản lý chương trình, vé, đơn hàng và quay số