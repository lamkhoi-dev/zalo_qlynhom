#!/usr/bin/env bash
# Chạy trên máy mình: build giao diện rồi chép mã nguồn lên máy chủ. Không chép dữ liệu (data/).
#   MAY_CHU=root@1.2.3.4 bash deploy/day-len.sh            # lần sau: cập nhật bản mới
# Lần đầu thì sau đó đăng nhập máy chủ chạy deploy/cai-may-chu.sh.
set -euo pipefail
: "${MAY_CHU:?Đặt MAY_CHU, ví dụ root@1.2.3.4}"
cd "$(dirname "$0")/.."
npm test
npm run build
rsync -az --delete --exclude node_modules --exclude data --exclude .git --exclude '*.log' ./ "$MAY_CHU:/opt/so-diem/"
ssh "$MAY_CHU" 'cd /opt/so-diem && npm ci --omit=dev --ignore-scripts && (systemctl is-enabled so-diem >/dev/null 2>&1 && systemctl restart so-diem || true)'
echo "Đã chép lên $MAY_CHU."
