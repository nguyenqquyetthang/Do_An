## 5.2.1. Các chức năng đã hoàn thành

Dựa trên quá trình phân tích, thiết kế và triển khai hệ thống LuckyDraw, dự án đã xây dựng các chức năng cốt lõi phục vụ hoạt động quản lý chương trình quay số trực tuyến. Các chức năng được phân chia theo vai trò Khách truy cập (Guest), Người dùng (USER), Người tổ chức chương trình (ORGANIZER), Đơn vị quay thưởng (DRAW_OPERATOR) và Quản trị viên (ADMIN).

Các chức năng được xây dựng theo quy trình nghiệp vụ xuyên suốt, từ đăng ký và xác thực tài khoản, quản lý chương trình và giải thưởng, quản lý số dự thưởng, đặt và giữ vé, tạo đơn hàng, thanh toán mô phỏng đến tiếp nhận kết quả quay thưởng thực tế, xác định người trúng thưởng, quản lý trao thưởng và kiểm toán hệ thống.

**Bảng 5.1. Danh sách các Use Case cốt lõi đã triển khai**

| Mã UC | Tên Use Case | Vai trò | Trạng thái |
|---|---|---|---|
| UC-01 | Đăng ký, xác minh OTP, đăng nhập và quản lý tài khoản | Guest, USER, ORGANIZER, DRAW_OPERATOR, ADMIN | Hoàn thành |
| UC-02 | Xem danh sách chương trình và tra cứu thông tin giải thưởng | Guest, USER | Hoàn thành |
| UC-03 | Tạo, chỉnh sửa, quản lý chương trình, giải thưởng và số dự thưởng; gửi chương trình để duyệt | ORGANIZER | Hoàn thành |
| UC-04 | Quản trị chương trình, kiểm duyệt và phê duyệt chương trình | ADMIN | Hoàn thành |
| UC-05 | Chọn số, giữ vé và tạo/hủy đơn hàng | USER | Hoàn thành |
| UC-06 | Thanh toán đơn hàng mô phỏng bằng mã QR VietQR | USER | Hoàn thành |
| UC-07 | Tiếp nhận, nhập và kiểm tra kết quả quay thưởng thực tế | DRAW_OPERATOR | Hoàn thành |
| UC-08 | Lưu trữ, công bố và tra cứu kết quả quay thưởng | DRAW_OPERATOR, Guest, USER, ADMIN | Hoàn thành |
| UC-09 | Tra cứu người trúng thưởng và quản lý tiến độ trao giải | DRAW_OPERATOR, ADMIN | Hoàn thành |
| UC-10 | Quản lý lịch sử đơn hàng, vé và hoạt động hệ thống | USER, ADMIN, ORGANIZER, DRAW_OPERATOR | Hoàn thành |
| UC-11 | Theo dõi nhật ký kiểm toán và truy vết lịch sử thao tác | ADMIN | Hoàn thành |

Các Use Case trên hỗ trợ các nhóm vai trò thực hiện chức năng được phân công:

- **USER:** Đăng ký, đăng nhập, xem chương trình, chọn và giữ số dự thưởng, tạo đơn hàng, thanh toán mô phỏng, tra cứu lịch sử và xem kết quả quay thưởng.
- **ORGANIZER:** Tạo và quản lý chương trình, khai báo giải thưởng, quản lý số dự thưởng, cập nhật nội dung và gửi chương trình để ADMIN kiểm duyệt.
- **DRAW_OPERATOR:** Tiếp nhận kết quả từ hoạt động quay thưởng thực tế bên ngoài, nhập kết quả vào hệ thống, kiểm tra điều kiện vé, xác định người trúng thưởng và theo dõi quá trình trao thưởng theo quyền được phân công.
- **ADMIN:** Quản lý tài khoản và chương trình, kiểm duyệt và phê duyệt chương trình, phân công đơn vị quay thưởng, theo dõi hoạt động và kiểm tra nhật ký hệ thống.

Đối với chức năng thanh toán, hệ thống sử dụng mã QR VietQR phục vụ quy trình thanh toán mô phỏng, không trực tiếp xử lý giao dịch ngân hàng thực tế.

Đối với nghiệp vụ quay thưởng, LuckyDraw không tự sinh số trúng thưởng trong quy trình tiếp nhận kết quả phát sóng. Hoạt động quay thưởng được thực hiện bên ngoài hệ thống; sau đó, DRAW_OPERATOR nhập các số đã công bố. Backend kiểm tra chương trình, quyền thực hiện, số lượng giải và dữ liệu vé/đơn hàng trước khi lưu kết quả. Kết quả được lưu cùng thông tin người trúng thưởng nếu số được nhập khớp với vé đã bán thuộc đơn hàng đã xác nhận. Trường hợp số được nhập không khớp với vé đủ điều kiện, hệ thống vẫn lưu kết quả đó nhưng ghi nhận là không có người trúng thưởng.

Sau khi lưu kết quả, backend chuyển chương trình sang trạng thái `completed`; kết quả đã lưu có thể được tra cứu qua các giao diện tương ứng. Vì vậy, nội dung báo cáo không mô tả đây là một bước xác nhận hoặc công bố riêng sau khi nhập kết quả.

## 5.2.2. Các chức năng triển khai một phần và chưa hoàn thành

Bên cạnh các chức năng cốt lõi đã triển khai, hệ thống vẫn còn một số chức năng đang được hoàn thiện hoặc chưa được triển khai đầy đủ.

**Bảng 5.2. Các chức năng triển khai một phần và chưa hoàn thành**

| Mã UC | Tên chức năng | Trạng thái | Thực tế trong mã nguồn |
|---|---|---|---|
| UC-12 | Trung tâm thông báo và gửi thông báo trúng thưởng tự động | Triển khai một phần | Trang NotificationsPage (`/thong-bao`) tổng hợp thông báo từ dữ liệu chương trình và đơn hàng trong state phía Frontend. Hệ thống chưa có bảng notifications, API riêng hoặc cơ chế gửi email/push tự động khi người dùng trúng thưởng. |
| UC-13 | Phân hệ dành cho vai trò Kiểm toán viên (AUDITOR) | Chưa hoàn thành | Cơ sở dữ liệu có khai báo vai trò AUDITOR trong bảng roles, nhưng chưa có middleware phân quyền và giao diện nghiệp vụ riêng dành cho vai trò này. Vai trò này chưa thuộc nhóm vai trò được sử dụng trong các luồng chính. |
| UC-14 | Hoàn tiền tự động và kiểm thử giao diện trình duyệt tự động | Chưa hoàn thành | Trạng thái `refunded` đã được khai báo ở cơ sở dữ liệu nhưng chưa có quy trình hoàn tiền tự động. Dự án chưa triển khai kiểm thử trình duyệt tự động bằng Playwright hoặc Cypress. |

Đối với UC-12, chức năng thông báo hiện mới tổng hợp và hiển thị thông tin ở giao diện. Để hoàn thiện, hệ thống cần bổ sung cơ chế lưu trữ thông báo, API quản lý thông báo và xử lý gửi thông báo khi có sự kiện phù hợp, chẳng hạn khi kết quả quay thưởng được công bố.

Đối với UC-13, vai trò AUDITOR mới được khai báo trong dữ liệu vai trò, chưa có quy trình nghiệp vụ và chức năng riêng. Vì vậy, các luồng nghiệp vụ chính hiện sử dụng bốn vai trò USER, ORGANIZER, DRAW_OPERATOR và ADMIN.

Đối với UC-14, chức năng hoàn tiền và kiểm thử giao diện tự động chưa nằm trong phạm vi hoàn thiện của phiên bản hiện tại.

## 5.2.3. Hệ thống giao diện tương ứng với Use Case và vị trí chèn hình minh họa

Để minh họa kết quả triển khai, các giao diện được phân nhóm theo Use Case và tuyến đường truy cập tương ứng. Hình ảnh minh họa cần được chụp trực tiếp từ phiên bản hệ thống đang chạy.

**Bảng 5.3. Giao diện hệ thống và vị trí chèn hình minh họa**

| Nhóm UC | Tuyến đường (Route) | Component giao diện | Hình minh họa đề xuất |
|---|---|---|---|
| UC-01 | `/dang-nhap`, `/tai-khoan` | LoginPage.tsx, ProfilePage.tsx | Hình 5.1. Giao diện đăng nhập, đăng ký, xác minh OTP và cập nhật thông tin tài khoản. |
| UC-02 | `/`, `/chuong-trinh`, `/chuong-trinh/:programId` | HomePage.tsx, ProgramsPage.tsx, ProgramDetailPage.tsx | Hình 5.2. Trang chủ, danh sách chương trình và chi tiết chương trình với thông tin giải thưởng. |
| UC-03 | `/quan-tri/chuong-trinh`, `/quan-tri/chuong-trinh/tao-moi`, `/quan-tri/chuong-trinh/:programId/chinh-sua`, `/quan-tri/kho-ve`, `/quan-tri/don-hang-nha-to-chuc` | AdminProgramsPage.tsx, AdminProgramCreatePage.tsx, AdminProgramEditPage.tsx, AdminInventoryPage.tsx, OrganizerOrdersPage.tsx | Hình 5.3. Giao diện tạo và quản lý chương trình, khai báo giải thưởng, tải lên hình ảnh/video và quản lý số dự thưởng. |
| UC-04 | `/quan-tri`, `/quan-tri/chuong-trinh`, `/quan-tri/tai-khoan` | AdminDashboardPage.tsx, AdminProgramsPage.tsx, AdminUsersPage.tsx | Hình 5.4. Bảng điều khiển quản trị, quản lý tài khoản và kiểm duyệt chương trình. |
| UC-05 | `/chuong-trinh/:programId/chon-so`, `/don/:orderId/xac-nhan` | PickNumbersPage.tsx, OrderConfirmPage.tsx | Hình 5.5. Giao diện lựa chọn số dự thưởng, trạng thái giữ vé và xác nhận đơn hàng. |
| UC-06 | `/don/:orderId/thanh-toan` | PaymentPage.tsx | Hình 5.6. Giao diện thanh toán mô phỏng bằng mã QR VietQR và trạng thái giao dịch. |
| UC-07 | `/quan-tri/quay-so` | AdminDrawConsolePage.tsx | Hình 5.7. Giao diện nhập kết quả quay thưởng thực tế và kiểm tra dữ liệu kết quả. |
| UC-08 | `/ket-qua`, `/ket-qua/:programId`, `/xac-minh/:programId` | ResultsPage.tsx, ResultDetailPage.tsx, VerifyPage.tsx | Hình 5.8. Giao diện tra cứu kết quả quay thưởng và xác minh kết quả theo chức năng hiện có. |
| UC-09 | `/nguoi-thang`, `/quan-tri/nguoi-thang` | WinnersPage.tsx, OperatorDashboardPage.tsx | Hình 5.9. Giao diện tra cứu người trúng thưởng và theo dõi tiến độ xử lý, trao thưởng. |
| UC-10, UC-12 | `/ve-cua-toi`, `/don-hang`, `/giai-thuong`, `/thong-bao` | MyTicketsPage.tsx, MyOrdersPage.tsx, PrizesPage.tsx, NotificationsPage.tsx | Hình 5.10. Giao diện quản lý vé, lịch sử đơn hàng, giải thưởng cá nhân và trung tâm thông báo. |
| UC-11 | `/quan-tri/nhat-ky` | AdminAuditPage.tsx | Hình 5.11. Giao diện nhật ký kiểm toán và tra cứu lịch sử thao tác hệ thống. |

Tên tuyến đường và component trong bảng được đối chiếu với cấu hình định tuyến của Frontend. Trước khi nộp báo cáo, cần chèn ảnh chụp thực tế, bổ sung chú thích hình theo quy định trình bày của đồ án và kiểm tra lại số thứ tự hình trong toàn bộ chương.
