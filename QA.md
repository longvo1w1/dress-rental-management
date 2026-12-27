# Kiểm tra nghiệp vụ ngày 28/12/2026

Mốc trước thay đổi là 34f52c9. Đã đối chiếu Issue #1, CONVERSION.md, README.md, báo cáo trước và yêu cầu ngày 28/12.

| Phát hiện | Thay đổi và kiểm tra |
|---|---|
| Mỗi lần chỉ nhập được một chiếc, danh mục cố định | Tạo số lượng theo size và màu trong transaction. Tạo 2 S, 3 M, 1 L rồi giữ một M, còn hai M trong cùng khoảng. Chạy lại migration hai lần. Đổi tên và ngừng danh mục giữ lịch sử |
| Màn hình kho dài và thiếu lịch từng chiếc | Bảng, lưới, lịch ngày, 7 ngày và tháng trong Kho. Bộ lọc nâng cao thu gọn. Lịch tháng cuộn đến ngày đang xem |
| Mất lựa chọn khi thay mẫu và có thể ghi tiền theo giá mới | Xác nhận đổi mẫu, giữ phụ kiện. API từ chối thiếu xác nhận thanh toán hoặc tổng tiền không khớp. Chống trùng bằng giao dịch có khóa ghi và chỉ mục bút toán |
| Giặt và sửa cùng hoàn thành sau một lần bấm | Tách việc theo món và người hoàn thành. Chặn giao khi còn việc. Kiểm tra từng món tại thời điểm bàn giao |
| Có thể hoàn cọc dù còn hàng thiếu hoặc hỏng | Tách xử lý sự cố khỏi kiểm tra, yêu cầu ghi cách xử lý và quyền hoàn cọc. Không áp phí tự động |
| Điều hướng KPI chưa lọc, thiếu lịch sử và báo cáo theo món | Liên kết theo việc và khách hàng. Báo cáo dùng giá lúc thuê, doanh thu theo ngày thu, tỷ lệ ngày có lịch. Tỷ lệ này không đo thời gian sử dụng thực tế theo giờ |

- Lint, typecheck và build đạt. Vitest đạt 246/246 trong 25 tệp, gồm bộ hồi quy HR và quyền. Lần chạy đầu phát hiện fixture kiểm thử gọi chuẩn bị phụ kiện lặp, đã kiểm tra lần lặp bị từ chối 409 và chạy lại toàn bộ.
- Chrome với dữ liệu giả ở 390, 768 và 1440 px đã kiểm tra tạo biến thể, album, sắp ảnh, thử lại, kiểm tra lịch, lập đơn kèm túi, tiền thuê, giặt, sửa, giao nhận, hoàn cọc và báo cáo. Thêm lượt kiểm tra quản lý danh mục, mã tự sinh, tải lại và lọc giá trên 390 px.
- 60 lượt chụp trang không có lỗi trình duyệt hoặc tràn ngang được bộ kiểm tra ghi nhận. Tổng 90 ảnh trong .local/qa/screenshots/. Các màn hình HR ở trạng thái dữ liệu thử, không thay cho nghiệm thu bảng lương thật.
- MongoDB QA sau lượt chạy không có ảnh hoặc hàng đợi xóa còn lại, không có dòng trùng theo đơn và loại tiền. Backend biên dịch trả 200 ở /api/readiness và 401 với kho chưa đăng nhập.
- Render CLI xác nhận Blueprint hợp lệ. Đã kiểm tra cấu hình sinh cho Vercel có rewrite API trước SPA. Nhóm Hobby không phù hợp vận hành thương mại. Thiếu quyền quản lý Atlas và khóa Cloudinary. Chưa deploy, chưa kiểm thử trên hosting. Không dùng dữ liệu thật.
- Phạm vi còn thiếu gồm xác minh upload thật, camera thiết bị thật, kiểm tra sau sleep của Render, phân quyền runtime Atlas, rà từng endpoint ít dùng và các chính sách chưa duyệt. Giữ chặn giá đúng 300.000đ và nhiều trang phục chính.

# Kiểm tra ảnh và nghiệp vụ ngày 27/12/2026

Nguồn đồng bộ bằng fast-forward đến 770306dc9f402ca6f66e818dddfb9e7880e8e5d5. Không thay đổi ứng dụng thể thao.

| Phạm vi | Kết quả |
|---|---|
| Lint, TypeScript, build | Đạt |
| Vitest | 25 tệp, 244 kiểm thử đạt. Bao gồm HR, RBAC, API, MongoDB replica set và kiểm thử ảnh |
| Giả lập Cloudinary | Đạt các trường hợp tải PNG, đọc qua đường dẫn ký, xoá, kết nối lỗi khi xoá và thử dọn lại |
| Windows DPAPI | Lưu và đọc lại hai giá trị ngẫu nhiên bằng hai tiến trình, thư mục tạm riêng |
| Chrome E2E với MongoDB | Đạt 390, 768 và 1440 px. Ảnh JPEG, PNG, WebP tạo bằng Sharp. Giả lập gián đoạn một upload, thử lại, kiểm tra một sản phẩm, đổi thứ tự và ảnh bìa, sửa sản phẩm, tải lại, chọn ngày và túi đi kèm, thu tiền, sửa và giặt, bàn giao, kiểm từng món, hoàn cọc, đối chiếu ba bút toán và mở báo cáo |
| Dọn ảnh trong dress_qa | 3 đơn, 9 bút toán, 0 tài liệu ảnh và 0 yêu cầu xóa chờ xử lý sau kiểm thử |
| Ảnh màn hình | 60 lượt kiểm tra trang ở ba kích thước và các bước nghiệp vụ trong .local/qa/screenshots/. Không đưa ảnh lên Git |
| Cloudinary thật | Bị chặn do chưa có API Key và API Secret trên máy. Chưa xác thực tài khoản, Dynamic folders, Media Library, public_id, signed delivery, upload hay xóa thực tế |

Lần chạy lặp gặp giới hạn đăng nhập HTTP 429. Đã chuyển bài E2E sang một phiên cho ba kích thước và chạy lại trong hồ sơ QA riêng, giữ nguyên chính sách xác thực. Kiểm thử trên Chrome giả lập viewport chưa xác minh camera trên điện thoại vật lý. Một số màn hình HR là trạng thái trống. Các chính sách chưa duyệt trong CONVERSION.md vẫn giữ nguyên.

# Kiểm tra local ngày 25/12/2026

Nguồn được chọn là V2 local 03d26e0. Không xác nhận đây là phiên bản đang chạy production. Cả hai ứng dụng dùng dữ liệu thử, MongoDB và phiên riêng.

- Bộ hồi quy chọn từ V2 trước chuyển đổi đạt 242 kiểm thử. Sau chuyển đổi, 25 tệp đạt 243/243, gồm API, quyền, lịch, công, tăng ca, duyệt lương và test mới cho thuê váy. Fixture quyền thể thao đã đổi sang quyền phù hợp. Đây không phải toàn bộ test thể thao.
- Chạy lại 41 kiểm thử API, thuê váy và xuất lương sau khi tách cookie và sửa tiêu đề. Lint, typecheck và build đạt sau sửa giao diện.
- Chrome chạy thành công luồng tạo sản phẩm, đơn thuê, giao, nhận và hoàn cọc. Test API kiểm tra đặt trùng, cọc, ảnh CCCD, gửi tỉnh, quyền và hoàn trùng.
- Đã sửa lỗi bộ đếm khi chốt lương, quyền hoàn cọc, thông báo và CSS ẩn lịch hôm nay, ngày mai. Chrome kiểm tra hiển thị hai tiêu đề trên cả hai kích thước.
- 26 cặp ảnh nằm trong .local/visual/index.html. Không phát hiện tràn ngang hoặc lỗi request được theo dõi. Bỏ qua truy vấn phiên /auth/me trước đăng nhập. Nhiều màn hình nhân sự ở trạng thái trống. Tỷ lệ khác biệt không chứng minh mọi thao tác tương đương.

| Màn hình | Chiều rộng (px) | Điểm ảnh khác (%) |
|---|---:|---:|
| login | 1440 | 0.64 |
| dashboard | 1440 | 7.83 |
| sidebar | 1440 | 7.83 |
| employees | 1440 | 0.81 |
| schedule | 1440 | 0.70 |
| attendance | 1440 | 0.76 |
| payroll | 1440 | 1.25 |
| customers | 1440 | 5.06 |
| products | 1440 | 6.88 |
| orders | 1440 | 6.50 |
| finance | 1440 | 5.51 |
| reports | 1440 | 7.33 |
| settings | 1440 | 2.92 |
| login | 390 | 14.66 |
| dashboard | 390 | 9.37 |
| mobile-navigation | 390 | 11.05 |
| employees | 390 | 0.31 |
| schedule | 390 | 0.86 |
| attendance | 390 | 0.22 |
| payroll | 390 | 1.82 |
| customers | 390 | 5.16 |
| products | 390 | 13.80 |
| orders | 390 | 12.32 |
| finance | 390 | 7.96 |
| reports | 390 | 13.17 |
| settings | 390 | 0.47 |

## Chưa nghiệm thu

Xem CONVERSION.md. Chưa có toàn văn 19 quy tắc. Chặn đơn đúng 300.000đ và đơn nhiều váy để tránh tự chọn chính sách. Chưa kiểm thử bằng dữ liệu thật, chưa triển khai production.
