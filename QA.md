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
