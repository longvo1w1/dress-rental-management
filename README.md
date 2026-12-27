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

Trên Windows, chạy `powershell -NoProfile -File .\scripts\start-cloudinary.ps1` từ thư mục dự án sau khi cài gói. Nhập Cloud name, API key và API secret riêng của cửa hàng khi được hỏi. Khóa được mã hóa bằng DPAPI CurrentUser trong `%LOCALAPPDATA%\DressRentalManagement\cloud.dpapi`. Dùng `-SaveOnly` nếu máy chủ đang chạy, sau đó khởi động lại. Các lần sau chạy `npm run dev` bằng cùng tài khoản Windows. Biến môi trường có sẵn được ưu tiên. Không thay đổi `.local/shop.key`. Máy chủ dùng ba biến CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY và CLOUDINARY_API_SECRET. Không thêm tiền tố VITE_ hoặc lưu khóa trong Git. Dùng tài khoản Cloudinary bật Dynamic folders.

Ảnh sản phẩm mới được gửi dưới dạng authenticated vào dress-rental/products. Backend kiểm tra quyền trước khi trả ảnh. Ảnh cũ, CCCD và ảnh giao nhận vẫn dùng MongoDB mã hóa. Giữ nguyên RENTAL_IMAGE_KEY. Nếu thiếu cả ba biến, ảnh mới cũng dùng MongoDB. Nếu chỉ cấu hình một phần, ứng dụng báo lỗi. Cần cấu hình đúng tài khoản để xem ảnh đã lưu trên Cloudinary.

Kiểm tra bằng ảnh sản phẩm giả trong Kho trang phục. Mở lại ảnh, đổi ảnh đại diện, xóa rồi kiểm tra Media Library. Lỗi xóa tạm thời được đưa vào hàng đợi pendingProductImageDeletes và thử lại sau 5 phút. Ảnh tải lên chưa gắn thành công được dọn sau một giờ.

## Kiểm tra

Chạy `npm run lint`, `npm run typecheck`, `npm test` và `npm run build`. Với Chrome và ứng dụng đang chạy, dùng `npm run test:e2e` để tạo giao dịch giả.

Bộ ảnh đối chiếu chỉ dùng nội bộ. Cần bản tham chiếu đã tách cấu hình và dữ liệu tại `.local/reference` trên máy có quyền truy cập. Chạy `npm run dev -- --reference` ở terminal riêng, sau đó `node e2e/compare.mjs --reference` và `npm run visual`. Mở `.local/visual/index.html` để so sánh. Chênh lệch điểm ảnh bao gồm cả thay đổi chữ và dữ liệu.

### Kiểm tra ảnh trên Windows

Để chạy thử riêng, mở terminal trong repo, chạy `npm run dev -- --qa`. Máy chủ QA dùng cổng 5175, API 4102, MongoDB riêng ở 27983 và khóa ảnh riêng. Không dùng dữ liệu thật. Mở terminal thứ hai tại cùng thư mục.

- `npm run test:e2e -- --qa` chạy nghiệp vụ bằng Chrome. Nếu chưa cấu hình Cloudinary thì chỉ kiểm tra MongoDB mã hóa.
- `node e2e/screenshots.mjs --qa` lưu ảnh vào `.local/qa/screenshots/`.
- `npm run test:e2e -- --qa --cloud` yêu cầu cấu hình thật. Khởi động lại máy chủ QA sau khi lưu DPAPI. Bài kiểm tra cần quyền đọc Admin API của tài khoản cửa hàng, xác thực ping, kiểm tra Media Library, đọc ảnh qua máy chủ và kiểm tra tài nguyên đã bị xóa. Nếu không có cấu hình, bài kiểm tra dừng trước khi tạo giao dịch.
- Các lượt kiểm thử tạo sản phẩm, khách, bút toán và đơn giả trong database đang chọn. Ảnh sản phẩm được dọn sau lượt chạy. Không chạy với hệ thống production.

Cloudinary chỉ nhận ảnh sản phẩm ở dạng JPEG, PNG hoặc WebP đã xử lý. CCCD, bàn giao, nhận trả và hư hỏng luôn lưu mã hóa trong MongoDB. Không đưa nội dung khóa, URL đã ký, ảnh hoặc database vào Git.

## Kho và lịch thuê

Mỗi chiếc có mã riêng. Khi thêm mẫu, chọn số chiếc của size đầu, sau đó thêm từng size, màu và số lượng. Các chiếc chung modelId dùng ảnh mẫu khi chưa có album riêng. Migration gán modelId bằng mã định danh hiện có cho các bản ghi cũ chưa có trường này. Mỗi lần khởi động chỉ cập nhật các bản ghi còn thiếu.

Quản trị danh mục dùng quyền settings.update. Ngừng danh mục ngăn tạo sản phẩm mới trong nhóm đó. Để ngừng cho thuê một chiếc, chọn trạng thái tương ứng khi không có đơn đang giữ chiếc đó. Tên và giá ở đơn đã thu tiền giữ theo thời điểm tạo.

Tạo đơn yêu cầu xác nhận đã thu tiền và gửi tổng tiền nguyên kèm danh sách mã từng chiếc. Khi giá thay đổi, máy chủ từ chối tổng cũ. Việc giặt, sửa và chuẩn bị phụ kiện được xác nhận riêng. Danh sách kiểm tra từng chiếc là bước cuối trước giao. Khi có món thiếu hoặc hỏng, người có quyền hoàn cọc cần ghi nhận kết quả xử lý trước khi xác nhận hoàn. Không tự khấu trừ phí.

## Triển khai

1. Tạo project Atlas riêng, tài khoản runtime chỉ có readWrite trên dress_rental_production. Giới hạn IP theo dải outbound của service, không mở truy cập toàn mạng. Cần replica set hỗ trợ transaction. Không dùng URI hay database thể thao.
2. Render Blueprint dùng render.yaml, Node 22, gói Free, health check /api/readiness và không tự deploy khi push. Chỉ triển khai commit đã kiểm tra. Nhập các biến sync=false ở kho bí mật của Render. FRONTEND_URL là origin HTTPS chính xác không có dấu / cuối. RENTAL_IMAGE_KEY là khóa độc lập 32 byte dạng 64 ký tự hex được lưu bền vững. Không thay khóa của database đã có ảnh.
3. Trên DB trống, dùng BOOTSTRAP_USER và BOOTSTRAP_PASSWORD ngẫu nhiên trong môi trường backend để tạo quản trị đầu tiên. Đổi mật khẩu ở lần đăng nhập đầu, xóa hai biến sau khi khởi tạo. Không seed dữ liệu mẫu. Khởi động chạy kiểm tra công việc lương, thông báo, công việc nội bộ và ảnh chờ xóa. Khi máy chủ ngủ không đảm bảo chạy đúng phút.
4. Chỉ khi có nhóm Vercel cho phép thương mại và đã kiểm tra tên miền backend thuộc đúng service, chạy `node scripts/vercel-config.mjs <origin-Render-HTTPS>` tại repo. File vercel.json sinh trên máy dùng rewrite API trước SPA. Dùng Vercel CLI từ thư mục này để áp dụng file sinh ra. Không đưa khóa backend vào Vercel. Kiểm tra lại đường dẫn trực tiếp, cookie Secure, refresh, proxy IP và quyền trên môi trường QA riêng trước khi vận hành.
