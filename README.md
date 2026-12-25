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

## Kiểm tra

Chạy `npm run lint`, `npm run typecheck`, `npm test` và `npm run build`. Với Chrome và ứng dụng đang chạy, dùng `npm run test:e2e` để tạo giao dịch giả.

Bộ ảnh đối chiếu chỉ dùng nội bộ. Cần bản tham chiếu đã tách cấu hình và dữ liệu tại `.local/reference` trên máy có quyền truy cập. Chạy `npm run dev -- --reference` ở terminal riêng, sau đó `node e2e/compare.mjs --reference` và `npm run visual`. Mở `.local/visual/index.html` để so sánh. Chênh lệch điểm ảnh bao gồm cả thay đổi chữ và dữ liệu.
