# Quản lý thuê váy

Bản chuyển đổi từ V2 local `03d26e0`. Xem [bảng đối chiếu](CONVERSION.md) và các quyết định nghiệp vụ còn thiếu.

## Chạy thử độc lập

Dùng Node.js 22 và npm. Lần đầu cần tải MongoDB 7.0.24 qua mongodb-memory-server.

```sh
npm ci
npm run dev
```

Mở http://127.0.0.1:5173 và dùng tài khoản thử `admin`. Mật khẩu ngẫu nhiên nằm trong `.local/shop.secret` tại lần tạo dữ liệu đầu tiên. API chạy ở cổng 4100. MongoDB chạy trên loopback cổng 27982 và giữ dữ liệu trong `.local/shop-db`. Chỉ dùng thông tin giả và ảnh thử. Không đưa thư mục .local vào Git hoặc chia sẻ khóa ảnh shop.key.

Tạo trang phục và phụ kiện trong kho, chọn khoảng ngày và tìm món qua ảnh. Tạo đơn tại quầy hoặc online, ghi nhận tiền thuê, chuẩn bị và giao hàng. Khi nhận lại, kiểm tra từng món trước khi hoàn cọc. Sổ tiền tách cọc khỏi doanh thu.

## Ảnh sản phẩm trên Cloudinary

Trên Windows, chạy `powershell -NoProfile -File .\scripts\start-cloudinary.ps1` từ thư mục dự án sau khi cài gói. Nhập Cloud name, API key và API secret riêng của cửa hàng khi được hỏi. Script chỉ đặt biến môi trường cho phiên chạy. Máy chủ dùng ba biến CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY và CLOUDINARY_API_SECRET. Không thêm tiền tố VITE_ hoặc lưu khóa trong Git. Dùng tài khoản Cloudinary bật Dynamic folders.

Ảnh sản phẩm mới được gửi dưới dạng authenticated vào dress-rental/products. Backend kiểm tra quyền trước khi trả ảnh. Ảnh cũ, CCCD và ảnh giao nhận vẫn dùng MongoDB mã hóa. Giữ nguyên RENTAL_IMAGE_KEY. Nếu thiếu cả ba biến, ảnh mới cũng dùng MongoDB. Nếu chỉ cấu hình một phần, ứng dụng báo lỗi. Cần cấu hình đúng tài khoản để xem ảnh đã lưu trên Cloudinary.

Kiểm tra bằng ảnh sản phẩm giả trong Kho trang phục. Mở lại ảnh, đổi ảnh đại diện, xóa rồi kiểm tra Media Library. Lỗi xóa tạm thời được đưa vào hàng đợi pendingProductImageDeletes và thử lại sau 5 phút. Ảnh tải lên chưa gắn thành công được dọn sau một giờ.

## Kiểm tra

Chạy `npm run lint`, `npm run typecheck`, `npm test` và `npm run build`. Với Chrome và ứng dụng đang chạy, dùng `npm run test:e2e` để tạo giao dịch giả.

Bộ ảnh đối chiếu chỉ dùng nội bộ. Cần bản tham chiếu đã tách cấu hình và dữ liệu tại `.local/reference` trên máy có quyền truy cập. Chạy `npm run dev -- --reference` ở terminal riêng, sau đó `node e2e/compare.mjs --reference` và `npm run visual`. Mở `.local/visual/index.html` để so sánh. Chênh lệch điểm ảnh bao gồm cả thay đổi chữ và dữ liệu.
