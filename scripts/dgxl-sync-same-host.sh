#!/bin/bash
#
# Đồng bộ phần còn thiếu từ DGXL sang dự án "dgxl" của hub, khi hai CSDL chạy trên CÙNG một máy chủ
# (container dgxl-db-1 và feedbackhub-db-1). Bổ sung cho scripts/migrate-from-dgxl.mjs:
#   - góp ý (ImprovementRequest) chưa có trên hub, kèm tin nhắn và sự kiện của chúng;
#   - trí nhớ dự án của agent (ProjectMemory → Memory), giữ id, thời điểm tạo và cờ active.
# Chỉ THÊM (ON CONFLICT DO NOTHING theo id), không sửa hay xoá gì ở cả hai bên; chạy lại an toàn.
# Văn bản đi thẳng từ CSDL này sang CSDL kia trong máy chủ, không ra khỏi máy.
#
#   bash scripts/dgxl-sync-same-host.sh            # chạy thử: chỉ đếm phần sẽ thêm
#   bash scripts/dgxl-sync-same-host.sh --apply    # thêm thật
set -euo pipefail

SRC=${DGXL_DB_CONTAINER:-dgxl-db-1}
DST=${HUB_DB_CONTAINER:-feedbackhub-db-1}
SLUG=${HUB_PROJECT:-dgxl}
APPLY=0; [ "${1:-}" = "--apply" ] && APPLY=1

src() { docker exec -i "$SRC" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1'; }
dst() { docker exec -i "$DST" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1'; }

PID=$(echo "select id from \"Project\" where slug='$SLUG';" | dst)
[ -n "$PID" ] || { echo "Hub chưa có dự án '$SLUG'." >&2; exit 1; }

# id đã có trên hub (góp ý và trí nhớ) → danh sách loại trừ cho bên DGXL
HAVE_FB=$(echo "select coalesce(string_agg(quote_literal(id), ','), '''''') from \"Feedback\" where \"projectId\"='$PID';" | dst)
HAVE_MEM=$(echo "select coalesce(string_agg(quote_literal(id), ','), '''''') from \"Memory\" where \"projectId\"='$PID';" | dst)

SQL=$(cat <<EOF
select format('insert into "Feedback" (id,"projectId",kind,type,title,body,status,"reporterId","reporterName","adminNote","pagePath",scope,"pageTarget",source,"refDensity","clarifyRounds","pickedAt","codeDoneAt","liveAt","agentRuns","costUsd","rolledBack","successCriteria","expectedString","verifyResult","verifiedAt","scopeViolation","userVerdict","userVerdictAt","planApproval","aiProvider","aiModel",votes,"createdAt","updatedAt") values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%s,%s,%L,%L,%L,%s,%s,%L::boolean,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%s,%L,%L) on conflict (id) do nothing;',
  r.id,'$PID',
  case r.type when 'add' then 'function' when 'change' then 'function' when 'edit' then 'content' when 'bug' then 'bug' when 'qa' then 'question' else 'other' end,
  r.type, left(coalesce(nullif(r.title,''),'(không tiêu đề)'),200), r.detail,
  case when r.status in ('pending','reviewing','deploying','awaiting_user','done','rejected') then r.status else 'pending' end,
  r."submittedByUserId", coalesce(r."submittedByName",'?'), r."adminNote", r."pagePath",
  case when r.scope='system' then 'system' else 'page' end, r."pageTarget", coalesce(r.source,'import'),
  r."refDensity", r."clarifyRounds", r."pickedAt", r."codeDoneAt", r."liveAt", r."agentRuns", r."costUsd", r."rolledBack",
  r."successCriteria", r."expectedString", r."verifyResult", r."verifiedAt", r."scopeViolation", r."userVerdict", r."userVerdictAt",
  r."planApproval", r."aiProvider", r."aiModel", r.votes, r."createdAt", r."updatedAt")
from "ImprovementRequest" r where r.id not in ($HAVE_FB) order by r."createdAt";
select format('insert into "Message" (id,"feedbackId",role,"authorName",body,kind,"createdAt") values (%L,%L,%L,%L,%L,%L,%L) on conflict (id) do nothing;',
  m.id, m."requestId", case m.role when 'ba' then 'user' when 'chat' then 'user' else m.role end, m."authorName", m.body, m.kind, m."createdAt")
from "ImprovementRequestMessage" m where m."requestId" not in ($HAVE_FB) order by m."createdAt";
select format('insert into "Event" (id,"feedbackId",kind,"fromStatus","toStatus",actor,"createdAt") values (%L,%L,%L,%L,%L,%L,%L) on conflict (id) do nothing;',
  e.id, e."requestId", e.kind, e."fromStatus", e."toStatus", e.actor, e."createdAt")
from "ImprovementEvent" e where e."requestId" not in ($HAVE_FB) order by e."createdAt";
select format('insert into "Memory" (id,"projectId",kind,title,body,active,"createdAt") values (%L,%L,%L,%L,%L,%L::boolean,%L) on conflict (id) do nothing;',
  p.id, '$PID', case when p.kind in ('decision','convention','pitfall') then p.kind else 'note' end, p.title, p.body, p.active, p."createdAt")
from "ProjectMemory" p where p.id not in ($HAVE_MEM) order by p."createdAt";
EOF
)

STMTS=$(echo "$SQL" | src)
n_fb=$(grep -c '^insert into "Feedback"' <<<"$STMTS" || true)
n_msg=$(grep -c '^insert into "Message"' <<<"$STMTS" || true)
n_ev=$(grep -c '^insert into "Event"' <<<"$STMTS" || true)
n_mem=$(grep -c '^insert into "Memory"' <<<"$STMTS" || true)
echo "Sẽ thêm: góp ý $n_fb, tin nhắn $n_msg, sự kiện $n_ev, trí nhớ $n_mem (dự án '$SLUG')."
[ "$APPLY" = 1 ] || { echo "Chạy thử: chưa ghi gì. Thêm --apply để ghi."; exit 0; }
{ echo "begin;"; echo "$STMTS"; echo "commit;"; } | dst >/dev/null
echo "Đã ghi xong."
