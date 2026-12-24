# Quản lý thuê váy

Ứng dụng thử nghiệm cho cửa hàng. React, Vite, Express và PostgreSQL. Chưa dùng hồ sơ thật. Không nhập dữ liệu từ hệ thống khác.

## Chạy local

1. Cài Node.js 22.12+ và PostgreSQL. Tạo database mới có tiền tố `dress_`. Dùng `dress_test` trên 127.0.0.1 nếu chạy kiểm thử tích hợp.
2. Chạy `npm ci`, chép `.env.example` thành `.env`. Đặt SHOP_DATABASE_URL theo tài khoản tạo bảng của database mới. FRONTEND_URL phải khớp chính xác origin giao diện.
3. Đặt BOOTSTRAP_PASSWORD ngẫu nhiên dài ít nhất 12 ký tự. Tạo IDENTITY_ENCRYPTION_KEY bằng `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Giữ khóa riêng và ổn định để giải mã ảnh.
4. Chạy `npm run setup` một lần trên database trống. Lệnh chạy server/001.sql và tạo tài khoản admin. Chuyển SHOP_DATABASE_URL sang tài khoản runtime riêng. Xóa BOOTSTRAP_PASSWORD khỏi môi trường chạy sau khởi tạo, trừ môi trường kiểm thử giả.
5. Chạy `npm run dev`. Mở http://127.0.0.1:5173, API chạy trên loopback cổng 4000. Vào Nhân sự để tạo quản lý và nhân viên. Thêm sản phẩm trong Sản phẩm.

Ví dụ quyền cho role dress_runtime đã tạo riêng, chạy bằng chủ schema trong đúng database mới.

```sql
GRANT USAGE ON SCHEMA public TO dress_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dress_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dress_runtime;
REVOKE UPDATE, DELETE ON history, ledger FROM dress_runtime;
```

## Kiểm tra

Chạy `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:api`, `npm run test:e2e` theo thứ tự. Hai lệnh cuối ghi dữ liệu giả vào dress_test, cần mật khẩu admin kiểm thử. E2E dùng Google Chrome và bản build web mới nhất.

## API

Các POST cần Origin trùng FRONTEND_URL. Phiên đăng nhập dùng cookie HttpOnly. Quản trị có thể chọn chi nhánh bằng X-Branch.

| Phương thức và đường dẫn | Tác vụ |
|---|---|
| POST /api/login, /api/logout | Mở và hủy phiên |
| GET /api/shop | Danh mục, khách, đơn, khoản thu, nhân sự và nhật ký theo quyền |
| POST /api/rental/{action} | product, condition, availability, reserve, prepare, handover, inspect, refund, cash |
| POST /api/hr/{action} | branch, employee, profile, shift, enter, exit, correct, submit, return, approve, lock |
| POST /api/photo/{action}/{id}/{kind} | upload, cover, remove. Dùng mã đối tượng để tải lên, mã ảnh để quản lý |
| GET /api/photo/{id} | Xem ảnh theo quyền, không cache |

Ảnh JPEG, PNG hoặc WebP tối đa 8 MB được chuẩn hóa thành JPEG và mã hóa AES-256-GCM trong PostgreSQL. Quản trị xem và xóa CCCD có nhật ký. Không tự xóa theo lịch. Đưa ảnh lên đầu để sắp thứ tự, ảnh đầu là ảnh bìa. Chưa tích hợp Cloudinary.

## Phạm vi

Tái sử dụng chính sách chấm công, công theo lịch, làm tròn tiền, lịch lương, xác thực, thông báo và định dạng giờ từ source local. Thay lớp lưu trữ, API, giao diện nghiệp vụ và chuyển quy tắc thuê của MVP sang giao dịch PostgreSQL. Không có bảng, route hoặc worker thể thao.

Ba vai trò cố định. Nhân viên ghi đơn và giao nhận. Quản lý thêm hàng, ghi thu chi, hoàn cọc, phân ca, điều chỉnh công và gửi lương. Quản trị quản lý tài khoản, chi nhánh, trả lại, duyệt và khóa lương. Đơn giá giờ được chụp lúc tạo ca. Tăng ca nhập theo phút khi điều chỉnh có lý do. Chưa hỗ trợ ca qua đêm, cấu hình quyền tùy biến hoặc toàn bộ cơ chế xét ngoại lệ của hệ thống gốc.

Chưa có bảng gốc đánh số BR-01 đến BR-19. Đối chiếu theo mô tả ở Issue #1 và yêu cầu cửa hàng. Chặn giá váy đúng 300.000đ và đơn không có đúng một váy. Không gán kỳ thuê mặc định. Chưa có API hủy, tính phí trễ, hư hỏng, vận chuyển hay quy tắc CCCD bổ sung. Đơn tỉnh áp dụng cọc bằng giá trị váy. Khi giao phải xác nhận đủ các món và tiền cọc. Hoàn cọc là thao tác riêng sau kiểm tra. Không tính cọc vào doanh thu.

Cần xác nhận quy trình ngoại lệ, quyền truy cập dữ liệu và chính sách giữ ảnh trước khi vận hành thực tế.
