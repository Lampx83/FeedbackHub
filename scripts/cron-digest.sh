#!/bin/sh
# Gửi tin tóm tắt buổi sáng (thông báo đẩy) cho các thiết bị đã đăng ký. Chạy từ cron của máy chủ, ví dụ:
#   0 7 * * *  /home/codelab/apps/FeedbackHub/scripts/cron-digest.sh >> /home/codelab/apps/FeedbackHub/cron-digest.log 2>&1
# Khoá HUB_CRON_SECRET đọc từ biến môi trường BÊN TRONG container, nên không nằm trong crontab hay dòng lệnh.
set -eu
cd "$(dirname "$0")/.."
echo "[$(date '+%Y-%m-%d %H:%M:%S')] digest"
docker compose exec -T app node -e '
const u = `http://127.0.0.1:${process.env.PORT || 3000}${process.env.HUB_BASE_PATH || ""}/api/cron/digest`;
fetch(u, { method: "POST", headers: { authorization: `Bearer ${process.env.HUB_CRON_SECRET || ""}` } })
  .then(async (r) => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })
  .catch((e) => { console.error(e.message); process.exit(1); });
'
