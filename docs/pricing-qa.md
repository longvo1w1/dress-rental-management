# Nghiệm thu giá thuê · 28/12/2026

Nhánh `feat/chouvie-premium-saas` từ `281cd872df7f5e85abd783c102397940be08a6b8`. Commit nghiệp vụ `1288a3b`, giao diện và E2E `a1fbc78`. [PR #4](https://github.com/longvo1w1/dress-rental-management/pull/4).

[Đối chiếu 19/19 quy tắc và ví dụ](pricing-policies.md) · [Hướng dẫn quản trị](pricing-policy-admin-guide.md)

## Kết quả trên QA độc lập

Chạy `npm run dev -- --pricing` tại http://127.0.0.1:5178 với MongoDB replica set loopback, database `policy_preview`. Dữ liệu giả, lưu ảnh local. Không dùng dữ liệu production.

| Phép kiểm tra | Kết quả |
|---|---|
| npm run lint, npm run typecheck, npm run build | Đạt |
| npm test -- --fileParallelism --maxWorkers=3 | 286/286, 28 tệp, gồm các bộ HR và phân quyền hiện có |
| npm run test:e2e -- --pricing | Đạt luồng cửa hàng ở 390, 768, 1366, 1440 và 1920px |
| node e2e/pricing.mjs | 17 tình huống, mỗi tình huống chụp 5 kích thước |
| node e2e/policies.mjs | 5 kích thước, kiểm tra biểu phí sai, lưu nháp, so sánh và tính thử. Đã chạy thêm --publish để thử phát hành rồi khôi phục trên QA trước khi chuyển mặc định thuê thêm sang theo đơn |
| node e2e/settlement.mjs | 7/7 tình huống lấy sớm, trễ và thu từng phần ở 5 kích thước. Đã kiểm tra phản hồi nhận trả và số dư trước khi ghi thu |
| node e2e/receipt.mjs | Đạt hóa đơn và coupon. PDF một trang có tên cửa hàng, 520.000 và 500.000, không có chữ CCCD |

Ảnh QA giữ tại máy trong `.local/qa/policies` với tên như `390-rates.png`, `1440-discount.png`, `1920-simulator.png`. Có 45 ảnh cho 8 nhóm và trang đối soát. Các ảnh giá và giao nhận ở `.local/qa/pricing` và `.local/qa/screenshots`. Không đưa dữ liệu chạy thử vào Git.

## Phạm vi API và dữ liệu

- Bộ policies-api kiểm tra quyền xem và ghi, tạo và sửa nháp, lỗi 400 cho cấu hình sai, xung đột 409 khi hai quản trị viên sửa, phát hành lặp, lịch hiệu lực, lịch sử, nhật ký, khôi phục và báo giá cũ. UI so sánh trực tiếp các phiên bản trả về từ history.
- Tính thử không đổi số bản ghi nghiệp vụ. Thử ba váy giá 350.000 khi tăng giảm giá từ 10% lên 15% cho kết quả 945.000 và 892.500. Kiểm tra đơn tỉnh có phí giao 38.000 riêng, lưu biểu phí cũ sau khi phát hành. Kiểm tra cọc tỉnh với 1–4 váy và thuê thêm chỉ tính một lần trên cả đơn.
- API đối soát chặn hoàn cọc khi còn phí, từ chối lý do trống và yêu cầu lặp. Sau khi ghi thu riêng, kiểm tra hoàn đúng 500.000. Không trừ cọc tự động.
- Khởi tạo lại hai lần trên DB thử nghiệm. Phiên bản 1.0 được thêm khi thiếu, có chỉ mục duy nhất theo chi nhánh. Quyền hệ thống được bổ sung một lần. Không chuyển đổi lại đơn Excel hoặc thay đổi dữ liệu production.

## Giới hạn nghiệm thu

Kiểm tra hẹn giờ bằng cách truy vấn thời điểm trước và sau hiệu lực. Chưa chạy chu kỳ sleep thật trên Render hoặc đối chiếu dữ liệu Excel thật. Chưa có backend và database cloud QA riêng được xác minh. Chưa deploy production.

Thời điểm thu cọc khi bàn giao và điều kiện hoàn sau khi nhận đủ, kiểm tra, xử lý sự cố và thanh toán vẫn là quy tắc cố định. Màn hình mô tả các điều kiện này. Chưa có phương án thay thế được xác nhận để cho phép thay đổi. VND, làm tròn một đồng và tính cả ngày đầu, ngày cuối theo quy tắc đã duyệt. Chênh lệch ngày do vận chuyển cần đối soát trách nhiệm.
