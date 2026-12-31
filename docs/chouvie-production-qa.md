# Chouvie · Kiểm thử và phát hành 31/12/2026

[PR dự thảo số 5](https://github.com/longvo1w1/dress-rental-management/pull/5) vào feat/chouvie-premium-saas. Mã kiểm thử tại 04c47e3c67a6421190ede8e4e25bbdbd632366a5. Các commit 0c6f3ca xử lý Excel, 9409f04 xử lý máy chủ và quy tắc, 5528ceb cập nhật giao diện.

## Kết quả

74 PASS, 0 FAIL, 1 BLOCKED theo 75 trường hợp trong yêu cầu. PASS áp dụng cho phạm vi nêu ở từng dòng, không chứng nhận production. Bộ Vitest đầy đủ đạt 311/311 trong 30 tệp. Sau thay đổi cuối về giới hạn hoàn cọc, lịch sử và kiểm tra đồng thời, chạy lại 66/66 trong 5 tệp liên quan. Không cộng hai số này. Lint, typecheck, build TypeScript server và Vite đều trả mã 0.

Chrome local dùng replica policy_preview. Luồng cửa hàng chạy 390, 768, 1366, 1440 và 1920px. Báo giá 17 kịch bản. Đối soát desktop/mobile, dịch vụ, mô phỏng và lịch lấy tối chạy riêng. Bộ chụp tạo đơn so sánh bundle 406d804 và giao diện mới ở 360, 375, 390, 414, 430, 768, 1024, 1366, 1440, 1920px. Lần chạy đồng thời có timeout mở trang đăng nhập, chạy lại riêng đạt cả 10. Đã sửa lỗi ngày chồng, bộ chọn E2E trùng nhãn nước đầu và giới hạn phiên QA. Kiểm tra ảnh trong .local/business/before, .local/business/after, .local/business/evening.png và .local/qa. Không đưa ảnh hoặc dữ liệu khách thật vào Git. Một số bộ chọn ngày giờ gốc của trình duyệt vẫn phụ thuộc ngôn ngữ máy.

| Mã | Kịch bản | Kết quả | Bằng chứng |
|---|---|---|---|
| TC01 | Váy 250k thuê 1 ngày = 210k. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC02 | Váy 250k thuê 2 ngày = 230k. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC03 | Váy 250k thuê 3 ngày = 250k. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC04 | Thuê 31/12/2026 đến 01/01/2027 = 230k. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC05 | Thuê qua tháng tính đúng. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC06 | Thuê qua năm tính đúng. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC07 | Ba váy 250k thuê 2 ngày = 621k. | PASS | business-2027.test.ts · giá 250.000đ và giao năm |
| TC08 | Ba váy kèm túi không giảm 10%. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC09 | Ba váy kèm túi vẫn được miễn trễ váy. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC10 | Coupon không cộng dồn giảm 10%. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC11 | Giày + túi = 100k. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC12 | Túi + túi = 140k. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC13 | Một váy và 2 trang sức miễn phí đúng. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC14 | Trang sức thuê lẻ = 20k/món. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC15 | Phụ kiện trả trễ 2 ngày = 10k/món. | PASS | pricing.test.ts, policies.test.ts và e2e/pricing.mjs |
| TC16 | Thuê 01/01, lấy tối 31/12 từ 20h, giữ nguyên số ngày tính tiền. | PASS | e2e/evening-deposit.mjs · lịch 31/12 và đơn 01/01 |
| TC17 | Đơn xuất hiện lịch chuẩn bị ngày 31/12. | PASS | e2e/evening-deposit.mjs · lịch 31/12 và đơn 01/01 |
| TC18 | Không tick thì không tự miễn phí. | PASS | business-2027.test.ts · không chọn miễn |
| TC19 | Không cho đặt trùng lịch lấy sớm. | PASS | policies-api.test.ts · đặt trùng ngày giữ sớm bị từ chối |
| TC20 | Kiểm tra thời điểm ngay trước và tại mốc 20h. | PASS | business-2027.test.ts · 19:59:59 và 20:00:00 |
| TC21 | Nhận cọc ngay khi chốt. | PASS | e2e/evening-deposit.mjs · tiền thuê 310.000đ, cọc 500.000đ |
| TC22 | Nhận cọc khi giao đồ. | PASS | e2e/rental.mjs · nhận cọc khi giao |
| TC23 | Không nhận cọc hai lần. | PASS | policies-api.test.ts và e2e/rental.mjs · sổ riêng, từ chối hoàn vượt và hoàn lần hai |
| TC24 | Không tính cọc vào doanh thu. | PASS | policies-api.test.ts và e2e/rental.mjs · sổ riêng, từ chối hoàn vượt và hoàn lần hai |
| TC25 | Hoàn cọc đúng số tiền. | PASS | policies-api.test.ts và e2e/rental.mjs · sổ riêng, từ chối hoàn vượt và hoàn lần hai |
| TC26 | Không hoàn vượt số tiền đã nhận. | PASS | policies-api.test.ts và e2e/rental.mjs · sổ riêng, từ chối hoàn vượt và hoàn lần hai |
| TC27 | Kiểm tra mốc 299k, 300k và 301k. | PASS | business-2027.test.ts · theo giá niêm yết |
| TC28 | CCCD hai mặt được ghi nhận đúng. | PASS | rentals.test.ts và e2e/services.mjs · kiểm tra ảnh hai mặt |
| TC29 | Đã thanh toán tiền thuê vẫn phát sinh phí trễ. | PASS | business-2027.test.ts và rentals.test.ts · tính phí sau khi đã thu thuê |
| TC30 | Trả trễ 1 ngày = 20k. | PASS | business-2027.test.ts và rentals.test.ts · tính phí sau khi đã thu thuê |
| TC31 | Trả trễ 3 ngày = 60k. | PASS | business-2027.test.ts và rentals.test.ts · tính phí sau khi đã thu thuê |
| TC32 | Trả trễ 4 ngày = 70k. | PASS | business-2027.test.ts và rentals.test.ts · tính phí sau khi đã thu thuê |
| TC33 | Miễn phí đến hết ngày 5 đúng điều kiện. | PASS | pricing.test.ts · nhận ngày 10, miễn tới 14, tính từ 15 |
| TC34 | Ngày 6 bắt đầu tính phí đúng. | PASS | pricing.test.ts · nhận ngày 10, miễn tới 14, tính từ 15 |
| TC35 | Không thu trùng khi gửi request hai lần. | PASS | rentals.test.ts · nhận từng món, thu từng phần, thử gửi lại, chặn hoàn khi còn thiếu |
| TC36 | Phụ kiện trễ tính riêng từng món. | PASS | rentals.test.ts · nhận từng món, thu từng phần, thử gửi lại, chặn hoàn khi còn thiếu |
| TC37 | Nhận lại sản phẩm khi còn công nợ. | PASS | rentals.test.ts · nhận từng món, thu từng phần, thử gửi lại, chặn hoàn khi còn thiếu |
| TC38 | Không tất toán khi chưa xử lý khoản còn thiếu. | PASS | rentals.test.ts · nhận từng món, thu từng phần, thử gửi lại, chặn hoàn khi còn thiếu |
| TC39 | Đổi lịch hợp lệ. | PASS | policies-api.test.ts · lịch trùng, báo giá cũ và bút toán chênh lệch |
| TC40 | Đổi lịch trùng sản phẩm bị chặn. | PASS | policies-api.test.ts · lịch trùng, báo giá cũ và bút toán chênh lệch |
| TC41 | Đổi lịch không tự xung đột với chính đơn. | PASS | policies-api.test.ts · lịch trùng, báo giá cũ và bút toán chênh lệch |
| TC42 | Đổi lịch hiển thị chênh lệch. | PASS | policies-api.test.ts · lịch trùng, báo giá cũ và bút toán chênh lệch |
| TC43 | Đổi lịch giữ nguyên lịch sử thanh toán. | PASS | policies-api.test.ts · lịch trùng, báo giá cũ và bút toán chênh lệch |
| TC44 | Hai nhân viên đổi lịch đồng thời không double booking. | PASS | policies-api.test.ts · hai tài khoản sửa đồng thời, HTTP 200 và 409 |
| TC45 | Lưu đối soát không trả HTML. | PASS | policies-api.test.ts và e2e/review-order.mjs · API local trả JSON, production xem TC75 |
| TC46 | Lưu đơn chưa giao không cần ngày trả thực tế. | PASS | policies-api.test.ts · lưu hai lần qua năm, bỏ cảnh báo cũ |
| TC47 | Sửa ngày qua năm thành công. | PASS | policies-api.test.ts · lưu hai lần qua năm, bỏ cảnh báo cũ |
| TC48 | Cập nhật validation sau khi sửa. | PASS | policies-api.test.ts · lưu hai lần qua năm, bỏ cảnh báo cũ |
| TC49 | Mapping "Ảnh" thành CCCD hai mặt. | PASS | business-2027.test.ts và policies-api.test.ts · nhãn nguồn riêng, không sinh ảnh hoặc tiền |
| TC50 | Không biến "Ảnh" thành tiền cọc. | PASS | business-2027.test.ts và policies-api.test.ts · nhãn nguồn riêng, không sinh ảnh hoặc tiền |
| TC51 | Không ghi nhận đã upload file giả. | PASS | business-2027.test.ts và policies-api.test.ts · nhãn nguồn riêng, không sinh ảnh hoặc tiền |
| TC52 | Không thay đổi tiền gốc khi chỉ sửa ngày. | PASS | policies-api.test.ts · giữ 250.000đ, không tạo bút toán |
| TC53 | Migration chạy lại không tạo dữ liệu trùng. | PASS | policies-api.test.ts · dry-run, áp dụng hai lần và rollback |
| TC54 | Đơn cần sửa có cảnh báo đỏ. | PASS | e2e/evening-deposit.mjs · ảnh lịch QA |
| TC55 | Hoàn thành sửa bỏ cảnh báo. | PASS | policies-api.test.ts · hoàn thành sửa, giặt vẫn chờ |
| TC56 | Hoàn thành sửa không tự hoàn thành giặt. | PASS | policies-api.test.ts · hoàn thành sửa, giặt vẫn chờ |
| TC57 | Người tạo, người giao, người nhận khác nhau. | PASS | policies-api.test.ts · ba ID riêng, bỏ qua actorId ở client |
| TC58 | Audit lưu đúng tài khoản và thời gian. | PASS | policies-api.test.ts · ba ID riêng, bỏ qua actorId ở client |
| TC59 | Admin thay đổi giảm 1 ngày từ 40k thành 50k. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC60 | Đơn mới áp dụng chính sách mới. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC61 | Đơn cũ giữ giá ban đầu. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC62 | Nhân viên không được sửa chính sách. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC63 | Thử tính giá không tạo đơn thật. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC64 | Khôi phục phiên bản chính sách. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC65 | Cập nhật chính sách không cần deploy lại. | PASS | policies-api.test.ts và e2e/policies.mjs · công bố, mô phỏng, phân quyền và khôi phục |
| TC66 | HR. | PASS | Vitest hồi quy và e2e/rental.mjs · môi trường local |
| TC67 | Payroll. | PASS | Vitest hồi quy và e2e/rental.mjs · môi trường local |
| TC68 | Workforce. | PASS | Vitest hồi quy và e2e/rental.mjs · môi trường local |
| TC69 | RBAC. | PASS | Vitest hồi quy và e2e/rental.mjs · môi trường local |
| TC70 | Authentication. | PASS | Vitest hồi quy và e2e/rental.mjs · môi trường local |
| TC71 | Upload hình ảnh. | PASS | rentals.test.ts và e2e/rental.mjs · ảnh QA qua MongoDB, không xác nhận ghi Cloudinary production |
| TC72 | Inventory. | PASS | e2e/rental.mjs · kiểm tra tồn và báo cáo tách cọc |
| TC73 | Báo cáo doanh thu và tiền cọc. | PASS | e2e/rental.mjs · kiểm tra tồn và báo cáo tách cọc |
| TC74 | Mobile end-to-end. | PASS | e2e/rental.mjs · 390px từ tạo đến hoàn cọc, cả trả từng phần |
| TC75 | Production API smoke test sau deploy. | BLOCKED | Render tạm dừng do billing. Chưa triển khai hoặc smoke sau triển khai. |

## Trạng thái phát hành và rollback

[Chouvie](https://chouvie-lite.vercel.app) vẫn dùng frontend trước thay đổi. [Readiness](https://dress-rental-api.onrender.com/api/readiness) bị chặn với HTTP 503 HTML. Render báo suspended do billing trên dress-rental-api. Không thay đổi gói, tài khoản, cơ sở dữ liệu hay cấu hình hosting. Không phát hành riêng frontend khi chưa thể xác minh máy chủ. Chưa kiểm tra được đăng nhập, báo giá trực tuyến, chính sách, lưu đối soát hoặc mobile sau deploy.

Sau khi chủ tài khoản xử lý billing, đối chiếu lại SHA nguồn và phiên bản production. Triển khai Render trước, chờ readiness JSON 200 và kiểm tra đăng nhập, chính sách cùng báo giá chỉ đọc. Sau đó mới triển khai dist/web với rewrite API hiện có trên chouvie-lite, kiểm tra bundle, API JSON, console và mobile. Mọi kiểm tra ghi phải dùng môi trường riêng.

Nếu cần lùi bản phát hành, dừng tạo đơn mới và kiểm tra các đơn nhận cọc trước hoặc giữ kho sớm. Bản cũ không hiểu hai trường này. Khôi phục giao diện Vercel trước, giữ API tương thích với các đơn đã tạo. Chỉ quay lại API 406d804 khi không còn đơn phụ thuộc, nếu có ưu tiên bản vá tương thích. Không khôi phục đè database hoặc xóa sổ. Migration Excel tách biệt và không bắt buộc, xem báo cáo nghiệp vụ.
