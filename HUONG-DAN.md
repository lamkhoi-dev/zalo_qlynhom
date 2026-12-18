# Hướng dẫn dùng tool sổ điểm

Dành cho người quản lý nhóm. Trang **Hướng dẫn** trong web có cùng nội dung, kèm nút chép tin ghim.

## 1. Làm một lần lúc bắt đầu

1. Tạo đủ các nhóm Zalo, thêm nick tool vào từng nhóm.
2. Trưởng nhóm cho nick tool làm **phó nhóm**. Không có quyền này thì tool không gỡ được tin bậy của người khác.
3. Mở trang quản lý, đăng nhập. Vào **Kết nối Zalo**, bấm lấy mã QR, mở Zalo của nick tool trên điện thoại quét mã.
4. Chọn các nhóm cần canh, bấm **Bắt đầu canh**. Mỗi nhóm hiện rõ nick tool đã là phó nhóm hay chưa.
5. Vào **Cài đặt**:
   - Giờ chốt mỗi ngày, có tự chốt hay không.
   - Báo cho ai (chỉ người âm, hay tất cả) và báo bằng cách nào (nhắn riêng, tin nhóm, cả hai).
   - Giá 1 điểm (để 0 nếu không quy ra tiền), người âm trả cho ai.
   - Người quản lý: nhận tin thử và tin tổng kết.
   - Từ cấm.
6. Ghim tin luật (mục 2) vào từng nhóm.
7. Bật **Cho tool gửi tin và gỡ tin**. Vào **Tin báo**, bấm **Gửi thử cho quản lý** để chắc tool nhắn được.

## 2. Tin ghim cho thành viên

```
LUẬT GHI ĐIỂM (tool tự tính, không cần ai ghi sổ)
1. Đăng lịch: ghi giá và điểm (0 đến 5). Ví dụ: Đón T2 về Mỹ Đình 300k 0,5
2. Muốn nhận: trả lời (bấm giữ tin > Trả lời) vào tin lịch: ok
3. Người đăng chốt: trả lời vào câu "ok" của người nhận: ok ib
   Chỉ khi có "ok ib" mới tính: người đăng cộng điểm, người nhận trừ điểm.
4. Lịch huỷ: người nhận trả lời vào câu "ok ib": lịch huỷ. Người đăng trả lời lại: ok huỷ. Lúc đó mới hoàn điểm.
   Người đăng tự huỷ: trả lời vào tin lịch: huỷ
5. Không đi được: người nhận trả lời: trả lịch. Người đăng trả lời: ok. Lịch mở lại cho người khác.
6. Mỗi ngày tính lại từ 0, chốt lúc 23:00. Ai âm điểm sẽ được tool nhắn riêng.
7. Tin có từ ngữ không phù hợp sẽ bị gỡ.
```

(Giờ chốt trong tin lấy theo Cài đặt khi chép từ trang Hướng dẫn.)

## 3. Việc hằng ngày

| Mục | Làm gì |
|---|---|
| Cần xem | Tin tool không chắc: không rõ điểm, người nhận báo huỷ mà người giao chưa trả lời, "ok ib" không rõ cho ai… Bấm một nút là xong. |
| Bảng điểm | Điểm từng người trong ngày, bấm tên để xem từng lịch. Cộng, trừ tay khi cần. Chốt sớm bằng tay. |
| Cuốc | Mọi lịch trong ngày, sửa điểm hoặc người nhận. |
| Kết số | Ai trả bao nhiêu, gợi ý ai chuyển cho ai; bấm **Đã trả** / **Đã nhận** khi xong. |
| Thống kê | Theo khoảng ngày; tải file Excel danh sách lịch hoặc điểm theo người. |
| Tin báo | Tin tool đã gửi lúc chốt; tin gửi không được thì bấm **Gửi lại**. Tab Tin có từ cấm: tin đã gỡ, chưa gỡ. |
| Lâu không giao | Ai lâu ngày không giao lịch (số ngày đổi trong Cài đặt). |

## 4. Tool hiểu tin thế nào

- Điểm chỉ tính khi **người đăng lịch** trả lời "ok ib". Người khác nói "ok ib" không tính.
- Người đăng "ok ib" vào chính tin lịch: có @tên hoặc chỉ một người xin nhận thì giao người đó; nhiều người mà không @ ai thì đưa vào Cần xem.
- "@Tên ok" không bấm trả lời: tool gắn vào lịch đang mở duy nhất của người đó trong 30 phút; không chắc thì không đoán.
- Người đăng thu hồi tin lịch là huỷ lịch, thu hồi câu "ok ib" là bỏ giao. Người nhận thu hồi câu "ok" sau khi đã được "ok ib" thì điểm vẫn giữ (báo Cần xem).
- Tin có từ bậy vẫn được tính nghĩa như thường (ví dụ "lịch huỷ"), rồi mới bị gỡ. Mặc định không gỡ tin của trưởng/phó nhóm. Zalo chỉ cho gỡ tin trong 24 giờ.
- Sửa lịch của ngày đã chốt: bảng điểm báo "khác với số đã báo", bấm **Soạn lại tin báo theo số mới** để gửi bản "(Cập nhật)".

## 5. Gửi tin

- Tool gửi từng tin cách nhau vài giây, tối đa 15 tin một phút, để Zalo không khoá nick.
- Rớt mạng thì tự thử lại sau 1, 5, 15 phút. Zalo không cho nhắn riêng (người lạ chặn tin) thì tool báo vào nhóm, có @ người đó.
- Máy chủ tắt đúng lúc đang gửi: tin đó ghi "Không rõ đã tới chưa", tool không tự gửi lại để khỏi trùng. Xem rồi bấm Gửi lại nếu cần.

## 6. Khi có sự cố

- Thanh đỏ **Zalo đang mất kết nối**: vào Kết nối Zalo bấm **Nối lại**. Nick tool bị mở ở Zalo Web nơi khác thì đóng chỗ đó trước.
- Đổi sang nick tool khác: Đăng xuất nick cũ, quét QR nick mới, chọn lại nhóm. Tool tự nhận ra thành viên cũ, điểm không bị tách đôi.
- Giữ dữ liệu: Cài đặt → **Tải bản sao lưu**. Máy chủ cũng tự sao lưu mỗi đêm, giữ 14 bản.
- Quên mật khẩu: trên máy chủ, dừng dịch vụ, xoá dòng `password` trong bảng `secrets`, chạy lại với `APP_PASSWORD` mới.
