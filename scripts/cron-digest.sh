#!/bin/sh
# Mỗi sáng: (1) nhắc người gửi lâu chưa trả lời ở các dự án đã bật, (2) gửi tin tóm tắt (thông báo đẩy) cho các thiết bị đã đăng ký.
# Bước 1 hỏng không chặn bước 2. Chạy từ cron của máy chủ, ví dụ:
#   0 7 * * *  /home/codelab/apps/FeedbackHub/scripts/cron-digest.sh >> /home/codelab/apps/FeedbackHub/cron-digest.log 2>&1
# Khoá HUB_CRON_SECRET đọc từ biến môi trường BÊN TRONG container, nên không nằm trong crontab hay dòng lệnh.
set -eu
cd "$(dirname "$0")/.."
echo "[$(date '+%Y-%m-%d %H:%M:%S')] digest"
docker compose exec -T app node -e '
const base = `http://127.0.0.1:${process.env.PORT || 3000}${process.env.HUB_BASE_PATH || ""}/api/cron/`;
const run = (name) =>
  fetch(base + name, { method: "POST", headers: { authorization: `Bearer ${process.env.HUB_CRON_SECRET || ""}` } })
    .then(async (r) => { console.log(name, r.status, await r.text()); return r.ok; })
    .catch((e) => { console.error(name, e.message); return false; });
run("followup").then(async (a) => { const b = await run("digest"); process.exit(a && b ? 0 : 1); });
'
