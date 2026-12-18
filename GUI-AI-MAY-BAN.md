# Tin nhắn gửi AI ở máy bàn

Anh chép phần dưới đường kẻ, dán vào Claude Code trên máy bàn.

---

Em tiếp quản tool sổ điểm nhóm Zalo đang chạy trên MacBook của anh, rồi treo chạy 24/24 trên máy này cho khách dùng thử. Làm theo thứ tự sau.

**1. Lấy mã nguồn và cài đặt**

Cần Node.js 26 (tối thiểu 24), Git và ngrok. Máy nào thiếu thì báo anh cài.

```
git clone https://github.com/lamkhoi-dev/zalo_qlynhom.git
cd zalo_qlynhom
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
```

Kết quả đúng là 82 test qua. Đọc `README.md` và `HUONG-DAN.md` để hiểu tool.

**2. Mở gói dữ liệu**

Dữ liệu không nằm trong repo, vì có phiên đăng nhập Zalo của khách và tin nhắn của nhóm. Anh sẽ chép riêng một file `du-lieu.goi` vào thư mục dự án và đưa mật khẩu mở gói.

```
node chuyen-may/goi-du-lieu.mjs mo du-lieu.goi
```

Mở xong sẽ có:
- `data/khach-test/`: sổ điểm, cài đặt và phiên Zalo của bản khách đang dùng.
- `plan/`: yêu cầu của khách, kế hoạch, bảng test. Đọc hết `plan/04-chuyen-sang-may-ban.md` trước khi chạy.

Không commit `data/`, `plan/`, file `.goi` hay mật khẩu lên git.

**3. Chờ anh xác nhận MacBook đã tắt tool**

Chưa có xác nhận thì **chưa chạy bước 4**. Hai máy cùng dùng một nick Zalo thì Zalo đá một bên ra, và tin báo điểm có thể gửi hai lần.

**4. Chạy bản của khách**

Windows (PowerShell):
```
$env:PORT="4320"; $env:BEHIND_PROXY="1"; $env:DATA_DIR="data/khach-test"; npm start
```

Mac:
```
PORT=4320 BEHIND_PROXY=1 DATA_DIR=data/khach-test npm start
```

Mật khẩu web giữ nguyên như cũ, đã nằm trong dữ liệu. Khi chạy lại, tool tự lấy bù tin bị lỡ, tối đa 7 ngày.

**5. Mở link cho khách**

Dùng đúng tài khoản ngrok cũ của anh thì giữ được link cũ. Anh tự chạy `ngrok config add-authtoken <mã>`, sau đó em chạy lệnh dưới, link cũ ghi trong `plan/04`:

```
ngrok http 4320 --url <link cũ>
```

**6. Kiểm tra rồi báo anh**

- Đăng nhập web được qua link.
- Trang **Kết nối Zalo** báo đang nối, các nhóm đang canh đều sẵn sàng.
- Trang **Tin nhóm** có tin mới chạy vào.
- Nếu báo "Đăng nhập thất bại" thì phiên Zalo không dùng được ở máy mới: khách phải quét QR lại ở trang **Kết nối Zalo**. Dữ liệu cũ vẫn còn.

**7. Treo 24/24**

- Đặt máy không ngủ.
- Cho tool và ngrok tự chạy lại khi máy khởi động lại hoặc khi bị tắt ngang. Báo anh cách làm trước khi cài.
- Không ai được mở Zalo Web bằng nick đang nối với tool, vì Zalo sẽ đá tool ra.

**Lưu ý:** công tắc gửi tin và gỡ tin của bản khách **đang bật**, nên tool nhắn tin và gỡ tin thật trong nhóm Zalo. Đừng tự bấm gửi, gỡ hay chốt điểm để thử.

**Luật làm việc với anh**

- Yêu cầu mới nào cũng lập kế hoạch trước, báo anh, chờ anh nói rõ "làm đi" hoặc "ok làm" rồi mới sửa code.
- "Lên plan", "nghiên cứu rồi báo" là chỉ báo cáo, không làm luôn.
- Đọc code, chạy thử để tìm hiểu, viết file kế hoạch thì làm ngay được.
- Deploy lên máy chủ thật phải chờ anh nói rõ "deploy" hoặc "đẩy lên".
- Trả lời bằng tiếng Việt, xưng "em", gọi "anh".
