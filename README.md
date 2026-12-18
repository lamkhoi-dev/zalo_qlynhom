# Sổ điểm nhóm xe

Nối một nick Zalo, đọc tin trong các nhóm chạy xe được chọn, tự ghi điểm giao và nhận lịch, chốt điểm theo giờ,
nhắn báo điểm cho người âm, gỡ tin có từ cấm, kết số ra tiền.

Gửi tin và gỡ tin chỉ chạy khi bật **Cho tool gửi tin và gỡ tin** trong Cài đặt (mặc định tắt). Tắt thì tool chỉ đọc,
tin báo được soạn sẵn để xem trước.

## Chạy trên máy

Cần Node 24 trở lên (chạy thẳng TypeScript, đã thử trên Node 26).

    npm install
    npm run demo        # mở http://127.0.0.1:4310

Lần đầu mở sẽ vào trang **Kết nối Zalo**: lấy mã QR, quét bằng nick tool, chọn nhóm, bấm **Bắt đầu canh**.
Tool lấy luôn tin từ đầu ngày điểm hôm đó. Khi tool đang chạy, đừng mở Zalo Web bằng cùng nick.

Chưa đặt mật khẩu thì chỉ mở được từ chính máy này. Mở cho máy khác (điện thoại cùng Wi-Fi) thì phải có mật khẩu:

    HOST=0.0.0.0 APP_PASSWORD='mật khẩu từ 8 ký tự' npm start

Mật khẩu chỉ cần đặt lần đầu, sau đó đổi trên web (Cài đặt → Tài khoản). Đăng nhập một lần, máy nhớ 30 ngày.

## Đưa lên máy chủ

Xem `deploy/`: `day-len.sh` chép mã lên máy chủ, `cai-may-chu.sh` cài Node, Caddy (HTTPS tự động), dịch vụ systemd.
Dữ liệu ở `/var/lib/so-diem`, tự sao lưu mỗi đêm (giữ 14 bản) vào `/var/lib/so-diem/backup`.

## Khi nào tính điểm

1. Người giao đăng lịch có số điểm.
2. Người nhận trả lời vào lịch: "ok". Lúc này mới là xin nhận, **chưa tính**.
3. Người giao trả lời vào câu đó: "**ok ib**". Lúc này người giao được cộng, người nhận bị trừ.

Người giao chỉ trả lời "ok" thì chưa tính. "ok ib" lại cho người khác thì điểm chuyển sang người đó.
Người nhận báo "lịch huỷ" hoặc "trả lịch" thì điểm vẫn giữ, chờ người giao trả lời "ok huỷ" / "ok" (đổi được trong Cài đặt).
Chi tiết cho người quản lý: `HUONG-DAN.md` hoặc trang **Hướng dẫn** trong web.

## Cấu trúc

- `server/core/`: đọc điểm, đọc tin nhận/huỷ, tính ngày theo giờ chốt, quy ra tiền. Hàm thuần.
- `server/engine.ts`: mọi tin đều đi qua `ingest`. Sổ `ledger` chỉ ghi thêm, sửa sai bằng dòng bù.
- `server/zalo/connector.ts`: nối Zalo bằng zca-js (API không chính thức), chỉ đọc. Đăng nhập QR, tự nối lại, lấy bù tin khi rớt mạng.
- `server/zalo/sender.ts`: phần duy nhất ghi vào Zalo (gửi tin, gỡ tin), giãn cách và thử lại.
- `server/auth.ts`, `server/app.ts`: đăng nhập web, ghép API.
- `web/`: giao diện React.
- `data/so-diem.db`: dữ liệu (đổi bằng `DATA_DIR` / `DB_FILE`). Điểm lưu bằng số nguyên phần trăm: 0,5 điểm là 50.
- `data/zalo-session.json`: phiên đăng nhập Zalo, **giữ kín như mật khẩu**. Bấm Đăng xuất trong web thì file này bị xoá.

Kiểm tra: `npm test`, `npm run typecheck`. Danh sách test theo yêu cầu: `plan/03-test-case.md` (nằm trong gói dữ liệu, không có trên repo).

Chuyển sang máy khác: xem `GUI-AI-MAY-BAN.md`.
