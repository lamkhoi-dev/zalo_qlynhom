# Hướng dẫn thử tool sổ điểm

**Link:** (anh gửi kèm) · **Mật khẩu:** (anh gửi kèm). Không có tên đăng nhập, chỉ nhập mật khẩu.
Lần đầu mở link sẽ gặp trang tiếng Anh của ngrok: bấm **Visit Site**.

## Cần chuẩn bị

- 1 nhóm Zalo để thử (nên là nhóm thử, chưa dùng nhóm thật).
- **Nick tool**: một nick Zalo phụ, đã vào nhóm và được trưởng nhóm cho làm **phó nhóm**.
- 2 nick thành viên: **A** (người đăng lịch) và **B** (người nhận lịch).
- Máy tính để mở web lúc quét mã QR (quét bằng Zalo trên điện thoại của nick tool). Các bước sau xem trên điện thoại được.

## 1. Kết nối

1. Mở link, nhập mật khẩu.
2. Trang **Kết nối Zalo**: bấm **Lấy mã QR**, mở Zalo của nick tool trên điện thoại, quét mã, bấm Đăng nhập.
3. Chọn nhóm thử, bấm **Bắt đầu canh**. Nhóm phải hiện "nick tool là phó nhóm".
4. **Cài đặt**:
   - Chọn "Quản lý là ai".
   - Nhập "Giá 1 điểm" (ví dụ 100000).
   - Bật **Cho tool gửi tin và gỡ tin**.
   - Bấm **Lưu cài đặt**.
5. **Tin báo và từ cấm** → **Gửi thử cho quản lý**: quản lý nhận được tin riêng từ nick tool.

## 2. Thử từng chức năng

| # | Làm trong nhóm Zalo | Đúng là |
|---|---|---|
| 1 | A đăng: `Đón T2 300k 0,5` | Trang **Cuốc** hiện lịch 0,5 điểm, "Chưa có ai nhận" |
| 2 | B bấm Trả lời vào tin của A: `ok` | Lịch hiện "B xin nhận, chờ người giao ok ib". **Chưa tính điểm** |
| 3 | A bấm Trả lời vào câu "ok" của B: `ok ib` | **Bảng điểm**: A +0,5, B −0,5 (trong vài giây, không cần tải lại) |
| 4 | B bấm Trả lời vào câu "ok ib": `lịch hủy` | Điểm **vẫn giữ**, lịch hiện "B báo lịch huỷ, chờ A xác nhận"; mục **Cần xem** có thêm một tin |
| 5 | A bấm Trả lời vào tin "lịch hủy" của B: `Ok huỷ` | Lịch Đã huỷ, hoàn điểm cả hai về 0 |
| 6 | Làm lại bước 1–3 với lịch mới, rồi B trả lời "ok ib": `trả lịch`, A trả lời: `ok` | Hoàn điểm, lịch mở lại cho người khác nhận |
| 7 | A đăng lịch, giao cho B (bước 1–3), rồi A bấm Trả lời vào chính tin lịch: `huỷ` | Huỷ ngay, hoàn điểm |
| 8 | A đăng lịch, giao cho B, rồi A **thu hồi** tin lịch | Huỷ, hoàn điểm |
| 9 | A đăng 3 kiểu: `Tiễn NB 250k sd 1` · `Đón T1 400k Freee` · `Hạ T2 về Lotte 300k` xuống dòng `0,25` | Điểm lần lượt 1 · 0 · 0,25 |
| 10 | B nhắn câu có từ cấm, ví dụ `vcl` | Tin biến mất khỏi nhóm; **Tin báo và từ cấm** → tab Tin có từ cấm ghi "Đã gỡ" |
| 11 | Web → **Bảng điểm** → **Chốt ngay** | Người có điểm nhận tin riêng báo điểm từ nick tool; xem trạng thái ở **Tin báo** |
| 12 | Web → **Kết số** | Mỗi người: số điểm, số tiền phải trả/được nhận, gợi ý ai chuyển cho ai; bấm **Đã trả** |
| 13 | Web → **Thống kê** | Tổng lịch, tổng điểm, tổng giá cuốc theo khoảng ngày; **Tải danh sách lịch** mở được bằng Excel |
| 14 | Web → **Lâu không giao** | Ai không giao lịch từ 4 ngày (đổi số ngày trong Cài đặt) |
| 15 | Web → **Cần xem** | Tin tool không chắc (thiếu điểm, điểm quá 5, báo huỷ chưa ai xác nhận…), bấm nút để xử lý |

## Lưu ý

- Tự chốt lúc 23:00 mỗi ngày (đổi trong Cài đặt). Mỗi ngày tính lại từ 0.
- Chỉ người đăng lịch trả lời "ok ib" mới tính điểm. Người nhận báo huỷ thì phải chờ người đăng xác nhận.
- Khi tool đang chạy, **không mở Zalo Web bằng nick tool**, Zalo sẽ ngắt kết nối.
- Đây là bản chạy thử: link tạm, sẽ đổi khi đưa lên máy chủ chính thức. Dữ liệu thử sẽ được xoá trước khi chạy thật.
