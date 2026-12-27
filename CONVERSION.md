# Đối chiếu trước chuyển đổi

| Yêu cầu | Bản e87ebf0 | Sai hoặc thiếu | Nguồn V2 | Cách xử lý |
|---|---|---|---|---|
| Khung ứng dụng | main.tsx và CSS mới | Mất layout, router, provider | web/app, web/shared, web/infrastructure | Dùng entry, layout, điều hướng và API client gốc |
| Tài khoản và quyền | Ba role cố định | Mất quyền động, quản trị và phiên gốc | server/app, security, features/rbac | Khôi phục middleware và danh mục quyền |
| Nhân sự | Hr.tsx và API rút gọn | Thiếu ngoại lệ công và duyệt lương | workforce, scheduling, payroll, attendance | Giữ luồng gốc và regression tests |
| Lịch thuê và kho | Danh sách sản phẩm | Thiếu quy trình tìm bằng ảnh trước khi nhập khách | bookings, inventory, court-control | Lịch trống theo khoảng giao đến trả, trạng thái từng món |
| Khách và đơn | Hồ sơ theo số điện thoại | Không sử dụng CRM gốc | customers, POS | Tìm theo số, đơn online hoặc trực tiếp, ghi sửa và giặt |
| Tiền và bảo mật | Sổ thu và ảnh riêng | Chưa gắn quyền động | finance, audit | Tách thuê, cọc, hoàn, khóa giao dịch và bảo vệ hai mặt CCCD |
| Giao trả | Kiểm tra từng món | Chưa có đối chiếu giao diện | operations, reports | Chuẩn bị, gửi tỉnh trước 2/3/4 ngày, giao, nhận, hoàn sau kiểm tra |
| Tổng quan | Dashboard riêng | Thiếu layout gốc | web/app/router | Công việc hôm nay và ngày mai, thu thuê và cọc giữ riêng |

Issue #1 và yêu cầu trực tiếp chưa cung cấp nguyên văn từng BR-01 đến BR-19. Không gán số suy đoán. Chưa chốt giá đúng 300.000đ, nhiều váy, thời hạn mặc định, phí hủy, trễ, hỏng, vận chuyển và các trường hợp CCCD khác.
