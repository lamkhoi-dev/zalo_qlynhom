#!/usr/bin/env bash
# Cài lần đầu trên máy chủ Ubuntu 22.04/24.04 mới thuê. Chạy bằng root:
#   TEN_MIEN=so-diem.vidu.vn MAT_KHAU='...' bash cai-may-chu.sh
# Mã nguồn đã được chép sẵn vào /opt/so-diem (xem day-len.sh).
set -euo pipefail
: "${TEN_MIEN:?Đặt TEN_MIEN, ví dụ so-diem.vidu.vn}"
: "${MAT_KHAU:?Đặt MAT_KHAU cho trang quản lý (ít nhất 8 ký tự)}"

apt-get update
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

# Node 24
if ! node --version 2>/dev/null | grep -qE '^v(2[4-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

# Caddy
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

id sodiem >/dev/null 2>&1 || useradd --system --home /var/lib/so-diem --shell /usr/sbin/nologin sodiem
install -d -o sodiem -g sodiem -m 700 /var/lib/so-diem
cd /opt/so-diem
npm ci --omit=dev --ignore-scripts

umask 077
printf 'APP_PASSWORD=%s\n' "$MAT_KHAU" > /etc/so-diem.env
cp deploy/so-diem.service /etc/systemd/system/so-diem.service
sed "s/so-diem.example.vn/$TEN_MIEN/" deploy/Caddyfile > /etc/caddy/Caddyfile

systemctl daemon-reload
systemctl enable --now so-diem
systemctl reload caddy || systemctl restart caddy
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow 80,443/tcp >/dev/null 2>&1 || true

sleep 2
# Mật khẩu đã lưu (băm) vào dữ liệu ở lần chạy đầu: xoá bản rõ.
rm -f /etc/so-diem.env
echo "Xong. Mở https://$TEN_MIEN để đăng nhập."
