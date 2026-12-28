# RENT BY CHOUVIE — nghiệm thu tính giá

Mốc so sánh `0cadb3d5de10314139ac97e8070e165627eb7b08`. Chỉ kiểm thử trên dữ liệu giả. Chưa phê duyệt triển khai production.

## Chạy lại

`npm run dev -- --pricing` mở http://127.0.0.1:5177 với API 4104, MongoDB replica set trên loopback 27985 và database pricing_preview. Ảnh dùng MongoDB. Không dùng biến Cloudinary của cửa hàng. Đăng nhập bằng tài khoản QA của máy. URL này chỉ truy cập được trên máy chạy preview.

Chạy `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`. Để chạy riêng nhóm giá và API dùng `npm test -- tests/pricing.test.ts tests/rentals.test.ts`. Khi preview đang chạy, lần lượt chạy `npm run test:e2e -- --pricing`, `node e2e/pricing.mjs`, `node e2e/settlement.mjs`, `node e2e/receipt.mjs`. Script cuối dùng một đơn QA đã đóng. Script quyết toán chỉ thay đổi mốc ngày của đơn giả do chính nó tạo ở database pricing_preview.

## Mô hình và luồng

- `shared/pricing` nhận ngày địa phương, giá VND nguyên, lựa chọn ưu đãi và chính sách. Dùng BigInt khi nhân phần trăm. Không làm tròn số lẻ chưa duyệt. Ghép hai nhóm đông nhất trước, sắp ID để tái lập kết quả.
- `wardrobe.pricingType` và `borrowable` độc lập với danh mục. Khi khởi tạo chỉ gán nhóm còn thiếu theo Váy, Giày, Túi, Nón và Trang sức. Nhóm khác vào bộ lọc Cần kiểm tra nhóm giá. Không cập nhật giá đơn lịch sử.
- `POST /api/pricing/quote` nhận items, days, start, wear, due, region, choice và code tùy chọn. Trả về chi tiết, rule, issues và token. Không tạo giao dịch. Chọn NONE, TRIPLE hoặc COUPON. Số ngày phải nhập độc lập với vận chuyển.
- `POST /api/rentals` kiểm tra token và tổng trên báo giá mới trong transaction. Khóa các bản ghi sản phẩm, kiểm tra trùng lịch, chốt pricing, ghi rent và tăng lượt coupon cùng transaction. Nếu sai giá trả 409 và giao diện tải lại báo giá. Mã đơn UUID ngăn tạo hai lần.
- `GET/POST /api/coupons`, `PATCH /api/coupons/:id` dành cho quyền settings.update. rentalCoupons có unique theo branchId và code, revision kiểm soát chỉnh sửa, uses chỉ tăng khi đặt thành công. Danh sách đơn sử dụng lấy từ snapshot.
- `POST /api/rentals/:id/handover-quote` và `return-quote` kiểm tra mốc thực tế theo Asia/Ho_Chi_Minh. Bước return-quote nhận items. Bước handover và inspect xác minh lại phí và lịch. Tracking lưu theo ID chiếc. Đơn cũ không có pricing tiếp tục quy trình cũ, không tính lại phụ thu.
- `POST /api/rentals/:id/payments` thu phụ phí nhiều lần theo paymentId, số dư kỳ vọng, amount và method. rentalLedger giữ nguyên unique order/kind cho rent, deposit, refund. Surcharge dùng rentalId, unique _id, fees theo từng món và sự kiện. Thu phụ phí sớm trong handover, thu trễ sau inspect. Không cấn cọc. Refund đòi hỏi đã trả đủ, hết công nợ và xử lý xong sự cố. Lịch sử thao tác nằm trong audit rentals.
- `GET /api/rentals`, `GET /api/rental-ledger` cung cấp dữ liệu cho lịch, phiếu, báo cáo. Báo cáo doanh thu theo ngày thu, phụ thu là thành phần doanh thu. Không cộng thêm giá trị combo vào doanh thu. Không phân bổ tiền giảm toàn đơn theo món khi chưa duyệt.
- Cọc phụ thuộc chính sách chưa duyệt trả về rule null. Kho rentalCollateralApprovals chỉ đọc xác nhận khớp chi nhánh, nhóm, từng ID, giá, kỳ hạn, khu vực, lựa chọn và số tiền. Không seed chính sách. Xác nhận giả trong kiểm thử chỉ nằm ở replica tạm thời. Chưa có UI duyệt chính sách. Không sử dụng giao dịch thật để thử.

## Bảng đối chiếu

Các mã ảnh bên dưới là tên sau tiền tố chiều rộng trong `.local/qa/pricing/`. Ảnh thao tác ở `.local/qa/screenshots/`. Ảnh và PDF giữ trên máy. Dấu — chỉ trường hợp không có kiểm thử riêng ở lớp đó.

| Quy tắc | Mong đợi | Thực tế | API | UI | Trạng thái | Bằng chứng |
|---|---|---|---|---|---|---|
| BR01 TC01–03,36 | Váy 350k, 1/2/3 ngày | 310/330/350k | quote | 5 cỡ | Đạt | one, two, three |
| BR02 TC04–06,37 | Sớm 1/3/4 ngày, chặn trùng | 20/60/70k, trùng trả 409 | handover | 5 cỡ | Đạt | early1, early3, early4 |
| BR03 TC07 | Váy trễ 5 ngày | 80k, thêm giày 25k | return-quote | 5 cỡ | Đạt | late5 |
| BR04 TC08–10 | Ba váy 3/2 ngày, ba váy kèm giày | 945/891/1120k | quote | 5 cỡ | Đạt | triple, short-triple, with-shoe |
| BR05 TC21–22,34–35 | Đến ngày 5 miễn váy, giày vẫn trễ | 0 và 10k, không đổi lịch | cảnh báo đơn sau | — | Đạt ở engine | pricing.test.ts, rentals.test.ts |
| BR06 TC11–15 | Cặp khác loại 100k, cùng loại 140k, ba loại 170k | Đúng, thử 216 tổ hợp | quote | 5 cỡ | Đạt | combo, bag-hat, shoe-hat, two-bags, combo-extra |
| BR07 TC16–17 | Mượn hai món với váy, thuê lẻ ba món | 0 và 60k | quote | 5 cỡ | Đạt | borrow, jewels |
| BR08 TC18–20 | Trễ hai ngày một/hai phụ kiện | 10/20k | inspect | phí theo món | Đạt | pricing.test.ts, late2 |
| BR09 TC31 | Trả riêng, cấm trả hai lần | món đã trả không tính thêm, trùng 409 | inspect, refund | 390 | Đạt | 390-partial-return, rentals.test.ts |
| BR10 TC23–26 | Không cộng dồn, 50k, 15%, chặn âm | 1000k, 280k, 340k trên 400k, 0 | quote, coupons | 5 cỡ, 15% trên 350k | Đạt | coupon, fixed, percent, cap |
| BR11 TC27–30,32–33 | Từ chối giá cũ, không thu trùng, cọc riêng | 409 khi cũ, thu 4k + 6k đúng 2 bút toán | payments | 5 cỡ | Đạt | balance2, balance5, rentals.test.ts |
| TC38–40 | Qua năm, năm nhuận, không cộng vận chuyển | UTC+7, 2 ngày qua 29/02, 2 ngày thuê vẫn 330k | gửi tỉnh | — | Đạt | pricing.test.ts, rentals.test.ts |
| Phiếu và hoàn cọc | In được và không có CCCD | PDF có tiền thuê và cọc | refund | Chrome | Đạt | receipt.pdf, receipt.mjs |

## Chờ quyết định

- Cọc đúng 300k, khi giá qua ngưỡng sau giảm, nhiều váy và chỉ phụ kiện. Cho xem báo giá, chưa chốt khi thiếu căn cứ cọc.
- Giá trên 3 ngày, cách suy ra thời hạn từ lịch, làm tròn phần trăm, cộng dồn nhiều combo. Không tự động chọn ưu đãi.
- Hạn mức trang sức khi nhiều váy, món thứ ba, phí trễ món mượn. Không nhân quyền lợi theo số váy.
- Phụ thu nhiều váy, miễn từ bốn váy, bậc phí sau ngày năm, phí vận chuyển tỉnh, kết hợp sớm và trễ. Món trả mà phí chưa duyệt vẫn ghi nhận nhận hàng, giữ chờ đối soát và chưa hoàn cọc. Chưa có luồng duyệt lại khoản treo.
- Báo cáo từng món chờ duyệt cách phân bổ combo và giảm toàn đơn. Phiếu PDF dùng chức năng lưu PDF của trình duyệt.
- Không có backend hoặc MongoDB QA công khai đã xác minh. Chưa phát hành bản Preview cloud và chưa đổi production.
