# Chouvie · Đánh giá trước khi tích hợp

Bản gốc e60e49e trên deploy/chouvie-integration. Giữ nguyên xác thực, phân quyền V2, nhân sự, lương và quy tắc tiền cọc. Giá thuê đúng 300.000đ vẫn cần quyết định nghiệp vụ. Khi mở đơn mới, nút xác nhận bị khóa cho đến khi đủ thông tin. Thu cọc và hoàn cọc có dòng tiền riêng.

## Đánh giá giao diện và thao tác

Menu cũ phải mở nhóm mới thấy trang, bảng sản phẩm dày trên điện thoại, bộ lọc dài, nhiều chỉ số ngang cấp. Phiên bản mới ưu tiên ảnh, đưa lịch và công việc lên điều hướng chính, chia KPI và danh sách việc theo thời điểm. Đơn trên mobile có nút xử lý ngay trong từng hàng. Trạng thái giặt và sửa gắn với từng món, lưu người bắt đầu và người hoàn thành.

Số lần nhấn từ tổng quan, tài khoản quản trị, nhóm đóng, thiết lập mặc định, không tính cuộn hoặc nhập liệu.

| Đích | Trước | Sau |
| --- | ---: | ---: |
| Kho dạng lưới ảnh trên desktop | 3 | 1 |
| Lịch thuê trên desktop | 3 | 1 |
| Kho dạng lưới trên điện thoại | 4 | 1 |
| Tạo đơn từ nút tổng quan | 1 | 1 |

## Cơ sở thiết kế

- [Shopify](https://help.shopify.com/en/manual/products/variants) gợi ý nhóm size và màu. Chouvie duy trì mã riêng từng chiếc để tránh trùng lịch.
- [Booqable](https://booqable.com/features/) và [Rentman](https://rentman.io/equipment-scheduling) gợi ý đối chiếu tình trạng từng món với khoảng thuê. Lịch trên điện thoại chuyển sang danh sách theo ngày.
- [Linear](https://linear.app/docs/filters) và [Airbnb](https://www.airbnb.com/help/article/479) gợi ý tách thao tác thường dùng khỏi bộ lọc nâng cao.
- [Stripe](https://docs.stripe.com/dashboard/search) gợi ý tìm và mở trực tiếp đối tượng. [Square](https://squareup.com/us/en/point-of-sale) gợi ý đặt tóm tắt đơn cạnh khu chọn hàng.

Dùng lại Form, Field, Money, Modal, State, Toast, Pagination, PageTitle và các bộ chọn của V2. Bổ sung tìm kiếm, thông báo, điều hướng mobile, biến thể drawer, ảnh responsive, kiểu hàng công việc và trạng thái. Chưa chuẩn hóa mọi phần tử thành thư viện component riêng biệt.

## Kiểm thử lặp lại

Chỉ dùng database QA cô lập. Không lưu ảnh QA, khóa, dữ liệu hay file môi trường trong Git.

- npm run dev -- --qa khởi động QA. npm run build tạo dist/web.
- node e2e/premium.mjs --before cần bản dựng gốc tại .local/qa/premium/base. node e2e/premium.mjs chụp bản mới. node e2e/comparison.mjs tạo .local/qa/premium/comparison/index.html.
- npm run test:e2e -- --qa --cloud tải JPEG, PNG, WebP thật, kiểm tra và xóa ảnh. node e2e/premium-actions.mjs thực hiện kiểm tra kết nối, upload và xóa ảnh thử. Chỉ chạy với quyền dùng tài khoản ảnh thử được duyệt.
- Kiểm tra 320, 360, 390, 430, 768, 1024, 1366, 1440 và 1920 px. Ảnh QA có thể khác số liệu khi chạy E2E tạo thêm đơn. Dữ liệu khách và đơn là giả. Một số trang nhân sự chủ yếu có trạng thái trống. Kiểm tra tràn ngang toàn trang không chứng minh toàn bộ nội dung trong bảng đều vừa cột.
- Tìm toàn cục có debounce. Danh sách sản phẩm và đơn còn tải theo chi nhánh và phân trang phía trình duyệt. Chưa đo hiệu năng với kho lớn, chưa kiểm thử toàn bộ nút bằng thiết bị thật.

## Sau khi được duyệt

1. Trong secret manager của API, đặt CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY và CLOUDINARY_API_SECRET cùng đợt. Giữ nguyên RENTAL_IMAGE_KEY. Cấu hình Cloudinary đầy đủ được ưu tiên so với PRODUCT_IMAGE_STORE=encrypted-mongo. Không chuyển ảnh cũ. CCCD và bằng chứng vẫn được mã hóa riêng.
2. Kiểm tra kết nối và tải thử, đọc lại, xóa thử. Kiểm tra ảnh cũ và hàng đợi xóa. Khi cần quay về MongoDB mã hóa, giữ khả năng đọc các ảnh Cloudinary đã gắn với sản phẩm. Không bỏ khóa khi còn tài sản phụ thuộc.
3. Đối chiếu Atlas Network Access với toàn bộ CIDR trong mục Outbound của đúng dịch vụ theo [Render](https://render.com/docs/outbound-ip-addresses). Xác định các nguồn hợp lệ còn lại. Thêm trước, đợi trạng thái hoạt động và xác minh IP thực, thử kết nối mới từ Render. Chỉ gỡ quyền rộng sau khi duyệt, theo dõi lỗi kết nối, chuẩn bị khôi phục danh sách cũ. Chưa xác minh quyền 0.0.0.0/0.
4. Cần backend QA công khai riêng và môi trường Vercel phù hợp với mục đích thương mại trước khi triển khai preview. Rewrite hiện tại trỏ API production. Không dùng nó để nghiệm thu dữ liệu giả. Xem [điều khoản Vercel](https://vercel.com/legal/terms).
