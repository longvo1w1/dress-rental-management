# Chouvie · Rà soát nghiệp vụ ngày 31/12/2026

## Phạm vi và bằng chứng

Nhánh fix/chouvie-rental-business-complete xuất phát từ 406d804ab4ec8668d492cdd4efee708ae73d944b. Khi bắt đầu, nhánh nguồn GitHub và bản Render live có cùng SHA. Vercel trả bundle index-CcevuiXy.js của bản 406d804. Không thay đổi kho 79 Sports.

| Phản ánh | Kết quả điều tra và thay đổi |
|---|---|
| Váy 250.000đ qua năm | Giỏ hàng đọc giá niêm yết trực tiếp. Báo giá dùng ngày lịch ở Việt Nam. Chạy hàm pricing với kho Chouvie ở chế độ đọc cho cả sáu chiếc nhóm Váy có giá 250.000đ, chính sách 1.0 đều ra 230.000đ cho hai ngày 31/12–01/01. Tám chiếc khác cùng giá nằm ngoài nhóm Váy. Chưa xác định mã của đơn được phản ánh. Giỏ dùng net của từng dòng và ghi rõ giá niêm yết trên thẻ. |
| Đối soát trả HTML | Playwright gửi POST JSON rỗng, không cookie tới đường dẫn excel-review với UUID thử vô hiệu. Cả tên miền Vercel và Render trả HTTP 503 text/html, tiêu đề Service Suspended. Render báo billing. Lỗi xảy ra trước Express. Client trước đây gọi res.json() vô điều kiện. Bản sửa báo lỗi tiếng Việt và không trả thành công giả. Không có lưu lượng gốc để chứng minh mọi sự cố trước đó cùng nguyên nhân. |
| Cảnh báo ngày cũ | Dòng được phản ánh đã lưu đúng ngày nhưng giữ nguyên review của Excel. Bảy bản đã lưu có thêm thông tin người và thời điểm sửa, không thể dùng nguyên đối tượng đó với schema strict. Tách trường đầu vào và tính lại cảnh báo từ nội dung hiện tại. Đơn chưa giao không cần ngày trả thực tế hoặc ngày mặc. |
| Cọc | Trước đây chỉ ghi khi giao. Bổ sung chứng từ ngay khi đặt hoặc trong chi tiết, khóa ghi trùng bằng giao dịch MongoDB và kiểm tra sổ. Tách tiền cọc, tiền thuê và phụ phí. |
| Lịch | Thời điểm giữ kho trước đây đồng nhất ngày bắt đầu tính tiền tại cửa hàng. Tách ngày giữ kho và ngày tính tiền. Kiểm tra xung đột, quyền, số tiền và phiên bản báo giá trong giao dịch. |
| Nhận hàng | Đơn có chính sách dùng báo giá theo ngày thực tế và theo từng món. Bổ sung ngày hẹn, cọc đang giữ, hiệu lực miễn phí, sửa giờ có quyền. Chặn đóng khi còn hàng hỏng, thiếu, nợ phụ phí hoặc chờ đối soát. Đơn Excel thiếu chính sách chỉ cảnh báo trễ, chưa có căn cứ tự ghi tiền. |
| Nhân viên | Bổ sung lịch sử trong giao dịch, lấy danh tính từ phiên đăng nhập. Ghi mã nhân viên và ID user của hồ sơ V2, thời gian, loại sự kiện và các giá trị nghiệp vụ trước/sau. Không gán lại người phụ trách lịch sử. |
| UI | Ngày lấy và hẹn trả nằm ngoài phần bổ sung. Ảnh Chrome phát hiện định dạng ngày bản địa chồng lên ngày Việt Nam. Đã sửa và chụp lại. Hiển thị cảnh báo chỉnh sửa riêng với giặt trên đơn, lịch, dashboard và lịch của sản phẩm. |

## Tệp chính

- shared/pricing/config.ts, duration.ts, settlement.ts và shared/rentals.ts xử lý chính sách, ngày, phụ phí, tiền giữ và dữ liệu đơn.
- server/modules/pricing gồm service, policies, events và simulate. server/modules/rentals gồm orders, context, schedule và review.
- shared/rental-review.ts, web/infrastructure/api.ts, web/features/rentals, policies, wardrobe/Availability.tsx và customers/Customers.tsx.
- scripts/excel-identity.ts, tests/business-2027.test.ts, tests/policies-api.test.ts, e2e/business-visual.mjs, evening-deposit.mjs và rental.mjs. scripts/local.ts nâng giới hạn đăng nhập riêng cho replica QA pricing.

## Excel và khôi phục

Dry-run chỉ đọc 899 đơn. 366 đủ điều kiện thêm nhãn nguồn CCCD, 7 đã sửa thủ công được bỏ qua và 385 không khớp mẫu chắc chắn. 141 dòng còn lại khớp mẫu tiền CK/TM. Danh sách ID cần kiểm tra nằm tại .local/excel-unknown.json, không công khai. Số đơn production cập nhật bằng migration là 0.

Hàm migrateIdentity(client, db, branchId, mode) mặc định dry-run. Khi dùng apply, sao lưu giá trị gốc trong excelIdentityBackupV1 và chỉ thêm excelGuarantee nếu chưa có, trong cùng giao dịch. Không đổi tiền, ảnh, lịch hoặc Excel gốc. rollback chỉ gỡ đúng nhãn có bản sao khớp và chưa sửa thủ công. Đã thử chạy lặp và hoàn tác trên replica tách biệt. UI đọc được thông tin gốc mà không cần chạy migration.

## Giới hạn

Chưa tự động tính phí trễ cho lịch sử thiếu snapshot. Chưa thêm luồng đổi món cho đơn đã chốt, hủy đơn hoặc tự trừ cọc. Chưa có chính sách duyệt khấu trừ, cho nợ, giá vận chuyển theo hãng và giờ cắt chuyến. Ghi người phụ trách sửa dạng văn bản. Kiểm tra Chrome ở các kích thước giả lập chưa thay thế kiểm tra bàn phím thật trên iOS và Android. Cloudinary production chưa được kiểm tra ghi. Không có thao tác ghi trên kho, khách, đơn hay sổ tiền production.

Xem [cấu hình quản trị](chouvie-admin-policies.md) và [kết quả kiểm thử, triển khai](chouvie-production-qa.md).
