# Nội dung slide đồ án — LuckyDraw

> Nội dung dưới đây được viết ngắn gọn để đưa trực tiếp vào PowerPoint/Canva. Thay các phần trong ngoặc vuông bằng thông tin của nhóm và ảnh chụp giao diện thực tế.

## Slide 1 — Trang bìa

**LUCKYDRAW**  
Nền tảng quản lý chương trình quay số trực tuyến

- Sinh viên thực hiện: [Họ tên / Nhóm]
- Giảng viên hướng dẫn: [Họ tên]
- Lớp: [Tên lớp] · Năm học: [Năm học]

*Hình đề xuất: ảnh trang chủ hoặc logo LuckyDraw.*

## Slide 2 — Bối cảnh và vấn đề

- Việc tổ chức chương trình quay số cần quản lý chương trình, vé, đơn hàng và giải thưởng nhất quán.
- Người tham gia cần tra cứu được thông tin chương trình, vé đã mua và kết quả.
- Ban quản trị cần phân quyền, kiểm duyệt chương trình và lưu dấu các thao tác quan trọng.
- Quy trình rời rạc làm tăng nguy cơ nhầm lẫn, đặt trùng vé và khó truy vết khi có sự cố.

## Slide 3 — Mục tiêu và phạm vi

**Mục tiêu**
- Xây dựng website hỗ trợ quản lý quy trình từ tạo chương trình đến tra cứu kết quả.
- Phân quyền theo vai trò và lưu dữ liệu nghiệp vụ trên PostgreSQL.
- Hỗ trợ đặt vé, tạo đơn, thanh toán mô phỏng và quản lý kết quả quay thưởng.

**Phạm vi phiên bản hiện tại**
- Thanh toán QR VietQR ở mức mô phỏng, không xử lý giao dịch ngân hàng thật.
- Kết quả quay được thực hiện bên ngoài; DRAW_OPERATOR nhập số đã công bố vào hệ thống.
- Hệ thống đối chiếu kết quả nhập với vé đã thanh toán để xác định người trúng.

## Slide 4 — Người dùng và phân quyền

| Vai trò | Nhiệm vụ chính |
|---|---|
| USER | Xem chương trình, chọn số, đặt vé, thanh toán mô phỏng, xem vé và kết quả |
| ORGANIZER | Tạo và quản lý chương trình, giải thưởng, số dự thưởng; gửi chương trình duyệt |
| DRAW_OPERATOR | Xem chương trình được phân công, nhập kết quả quay và theo dõi trao thưởng |
| ADMIN | Quản lý tài khoản, kiểm duyệt chương trình, giám sát hoạt động và audit log |

*Hình đề xuất: sơ đồ phân quyền theo 4 vai trò.*

## Slide 5 — Quy trình nghiệp vụ chính

1. ORGANIZER tạo chương trình, giải thưởng và số dự thưởng.
2. ADMIN kiểm duyệt, phê duyệt hoặc từ chối chương trình.
3. USER chọn số, giữ vé và tạo đơn hàng.
4. USER thanh toán mô phỏng bằng mã QR VietQR.
5. Hoạt động quay diễn ra bên ngoài hệ thống; DRAW_OPERATOR nhập số được công bố.
6. Backend kiểm tra dữ liệu, lưu kết quả và thông tin người trúng nếu có vé hợp lệ.
7. Người dùng tra cứu kết quả; ADMIN/DRAW_OPERATOR theo dõi tiến độ trao thưởng.

*Hình đề xuất: sơ đồ luồng nghiệp vụ từ tạo chương trình đến tra cứu kết quả.*

## Slide 6 — Chức năng tiêu biểu

- **Tài khoản:** đăng ký USER, xác minh email OTP, đăng nhập và quản lý thông tin.
- **Chương trình:** xem danh sách/chi tiết; tạo, chỉnh sửa và gửi duyệt chương trình.
- **Đặt vé:** chọn số, giữ vé, tạo/hủy đơn và xem lịch sử.
- **Thanh toán:** hiển thị QR VietQR trong quy trình mô phỏng.
- **Quay thưởng:** nhập số đã công bố, đối chiếu vé hợp lệ và lưu kết quả.
- **Quản trị:** quản lý tài khoản/chương trình, theo dõi người trúng và xem nhật ký kiểm toán.

## Slide 7 — Kiến trúc và công nghệ

- **Frontend:** React, TypeScript, Vite.
- **Backend:** Node.js, Express, TypeScript; tổ chức xử lý theo controller/middleware.
- **Cơ sở dữ liệu:** PostgreSQL; khởi tạo và cập nhật cấu trúc bằng SQL scripts/migrations.
- **Xác thực:** JWT; kiểm tra quyền ở backend theo vai trò.
- **Dịch vụ hỗ trợ:** Gmail SMTP gửi OTP; Cloudinary lưu ảnh/video chương trình.

*Hình đề xuất: sơ đồ USER → React frontend → Express API → PostgreSQL; API kết nối Gmail SMTP và Cloudinary.*

## Slide 8 — Đặt vé và bảo đảm nhất quán

- Người dùng chọn số còn khả dụng và tạo yêu cầu giữ vé.
- Backend quản lý thao tác vé và đơn hàng bằng dữ liệu PostgreSQL.
- Cơ chế khóa giao dịch khi giữ vé giúp hạn chế hai người cùng đặt thành công một số.
- Sau thanh toán mô phỏng, vé và trạng thái đơn hàng được cập nhật để tra cứu.

*Hình đề xuất: màn hình chọn số cùng chú giải trạng thái vé; không đưa số liệu tải hoặc hiệu năng nếu chưa đo kiểm.*

## Slide 9 — Kết quả quay và kiểm toán

- Hệ thống **không tự sinh số trúng thưởng** trong luồng quay thực tế.
- DRAW_OPERATOR nhập số được công bố từ hoạt động quay bên ngoài.
- Backend kiểm tra quyền, trạng thái chương trình, số lượng giải và dữ liệu vé/đơn đã thanh toán.
- Nếu số nhập khớp vé hợp lệ, hệ thống ghi nhận người trúng; nếu không, ghi nhận giải không có người trúng.
- Kết quả và nhật ký thao tác được lưu để hỗ trợ tra cứu, truy vết.

*Hình đề xuất: giao diện nhập kết quả, trang kết quả và audit log.*

## Slide 10 — Bảo mật và kiểm soát

- Backend xác thực JWT và phân quyền theo vai trò; không chỉ dựa vào việc ẩn trang ở frontend.
- Mật khẩu được băm trước khi lưu.
- OTP đổi/khôi phục thông tin tài khoản được lưu dưới dạng hash, hết hạn sau 10 phút, giới hạn gửi lại 60 giây và tối đa 5 lần nhập sai.
- Tài khoản chưa xác minh email hoặc chưa hoàn thiện hồ sơ bị chặn khỏi luồng tạo đơn.
- Các thao tác quản trị/quay thưởng có nhật ký phục vụ kiểm tra.

## Slide 11 — Kết quả và giới hạn

**Đã triển khai**
- Các luồng cốt lõi: tài khoản, chương trình, đặt vé, đơn hàng, thanh toán mô phỏng, nhập/tra cứu kết quả.
- Phân quyền USER, ORGANIZER, DRAW_OPERATOR và ADMIN.
- Quản lý người trúng/trao thưởng và nhật ký kiểm toán.

**Còn hạn chế**
- Thông báo mới được tổng hợp ở giao diện; chưa có hệ thống lưu trữ và gửi thông báo tự động.
- Chưa có quy trình hoàn tiền tự động.
- Vai trò AUDITOR chưa có phân hệ nghiệp vụ riêng.
- Chưa triển khai kiểm thử giao diện tự động bằng Playwright/Cypress.

## Slide 12 — Hướng phát triển và kết luận

**Hướng phát triển**
- Hoàn thiện thông báo và bổ sung kiểm thử tự động.
- Xây dựng quy trình hoàn tiền, khiếu nại và phân hệ AUDITOR.
- Tăng cường khả năng xác minh độc lập quy trình quay thưởng.
- Bổ sung kiểm thử tải và đánh giá hiệu năng bằng số liệu thực nghiệm.

**Kết luận**
- LuckyDraw hiện thực hóa các luồng chính của một nền tảng quản lý quay số trực tuyến.
- Phân quyền, kiểm soát dữ liệu vé và lưu vết thao tác là nền tảng cho khả năng quản lý, tra cứu và cải tiến tiếp theo.

## Slide 13 — Demo và hỏi đáp

**Kịch bản demo đề xuất**
1. Đăng nhập và xem danh sách chương trình.
2. Mở chi tiết chương trình, chọn số và tạo đơn.
3. Minh họa màn hình thanh toán QR mô phỏng.
4. Trình diễn khu vực quản trị và quy trình nhập kết quả quay.
5. Tra cứu kết quả/người trúng và xem nhật ký kiểm toán.

**Xin cảm ơn!**  
*Câu hỏi và trao đổi*

## Ghi chú chuẩn bị

- Chèn ảnh chụp từ phiên bản đang chạy, tránh dùng hình minh họa có số liệu giả như số người dùng, doanh thu hoặc hiệu năng.
- Không trình bày thanh toán như giao dịch thật hoặc mô tả hệ thống tự quay số.
- Thay thông tin bìa; kiểm tra chính tả, tên vai trò và độ dễ đọc trước khi thuyết trình.
