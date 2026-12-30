# Hướng dẫn quản lý chính sách thuê

1. Kiểm tra chi nhánh trên thanh đầu trang. Mở **Cài đặt → Chính sách cho thuê** tại `/settings/rental-policies`. Đọc số phiên bản và thời điểm áp dụng.
2. Chọn nhóm giá thuê, cọc, phụ thu, khuyến mãi, phụ kiện hoặc vận chuyển. Trên điện thoại dùng danh sách chọn phía trên biểu mẫu. Với phụ thu, phân biệt **Thuê thêm** đã đặt trước với **Trả trễ** khi nhận lại hàng. Giữ tùy chọn tính theo từng món ở trạng thái tắt cho cả ba nhóm phí váy nếu muốn tính theo đơn.
3. Chọn **Tính thử giá**. Đặt số váy, giá, ngày, phụ kiện và vùng. Chọn **Không áp dụng** nếu không đủ điều kiện ưu đãi nhiều váy. So sánh trước và sau. Thao tác này không đặt hàng, giữ kho hoặc sử dụng lượt coupon.
4. Viết ghi chú nêu lý do rồi **Lưu nháp**. Chọn **So sánh** để kiểm tra các mục đã đổi. Nháp chưa tác động đến giao dịch. Nếu có người sửa cùng phiên bản, tải lại lịch sử và đối chiếu trước khi nhập lại.
5. Mở nháp. Để trống ngày để **Áp dụng ngay** hoặc nhập ngày giờ Việt Nam và chọn **Hẹn ngày áp dụng**. Xác nhận lại. Khi đến hạn, máy chủ chọn phiên bản theo thời điểm yêu cầu, kể cả sau khi khởi động lại. Tải lại trang đang mở để xem phiên bản mới. Báo giá cũ cần tính lại trước khi chốt.
6. Muốn quay lại giá cũ, trong lịch sử chọn **Khôi phục thành nháp**, kiểm tra lại và phát hành. Phiên bản đã lưu vẫn còn trong lịch sử.

## Quyền và xử lý ngoại lệ

ADMIN và SUPER_ADMIN có đầy đủ quyền chính sách. MANAGER mặc định xem và tính thử. STAFF không được chỉnh sửa. Có thể phân quyền riêng theo các hành động view, create, update, publish, history, simulate và reconcile thuộc pricing_policies.

Mở **Chờ đối soát** tại `/finance/pending-fees`. Kiểm tra đơn, món, người nhận trả và mốc giao nhận. Nhập lý do rồi chọn miễn hoặc xác nhận khoản phải thu. Xác nhận chưa ghi thu tiền. Mở đơn để ghi nhận khoản khách thực trả và hoàn cọc sau khi hết khoản chờ. Đối chiếu riêng tiền thuê, thu phụ phí, cọc đã nhận và cọc hoàn.
