# Tham chiếu API

Cơ sở: `https://<hub>/api/v1`. Mọi phản hồi là JSON; lỗi có dạng `{ "error": "thông điệp tiếng Việt", ...thêm }` kèm mã HTTP đúng nghĩa (`400` dữ liệu sai, `401` chưa xác thực, `403` không đủ quyền, `404`, `409` xung đột, `413`/`415` tệp, `429` gửi quá nhanh).

Khái niệm (token, khoá máy, trạng thái, quyền) xem [SPEC.md](SPEC.md). Dưới đây `$HUB` là địa chỉ hub, `$TOKEN` là token người dùng, `$KEY` là khoá máy.

- [1. API người dùng cuối](#1-api-người-dùng-cuối-token-người-dùng)
- [2. API máy (worker / operator)](#2-api-máy-worker--operator)
- [3. API quản trị bảng điều khiển](#3-api-quản-trị-bảng-điều-khiển-cookie)

CORS: các route của mục 1 trả `Access-Control-Allow-Origin` khi `Origin` của yêu cầu nằm trong `allowedOrigins` của dự án. Mục 2 và 3 **không** mở CORS (chỉ gọi từ máy chủ).

---

## 1. API người dùng cuối (token người dùng)

### `GET /config?project=<slug>` — công khai

Cấu hình công khai cho widget. Không chứa khoá hay webhook.

```json
{ "slug": "my-app", "name": "Ứng dụng của tôi", "mode": "collect", "anonymousSubmit": false,
  "types": [{ "id": "function", "label": "Đề xuất chức năng", "kind": "function" },
            { "id": "cai-tien", "label": "Yêu cầu cải tiến", "kind": "function", "roles": ["ADMIN"] }],  // roles: tuỳ chọn, rỗng = mọi người
  "features": { "scopePicker": true, "elementPicker": true, "voice": true, "attachments": true,
                "planApproval": false, "successCriteria": false, "screenshot": "optional", "models": [],
                "textSelection": false, "selectionScope": "", "selectionRoles": [], "hidePaths": [],
                "typePicker": "select", "defaultType": "", "titleField": true, "bodyField": "optional", "contactFields": "optional",
                "history": "below", "intro": "", "afterSend": "stay", "showPath": true, "pushPrompt": true,
                "devices": "all", "visibleRoles": [], "showPaths": [], "pageRules": [] },
  "theme": { "primary": "#1d4ed8", "position": "bottom-right" } }
```

### `POST /feedback` — gửi góp ý

```bash
curl -X POST $HUB/api/v1/feedback \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{
    "type": "content",
    "title": "Câu 12 sai đáp án",
    "body": "Đáp án đúng là \"Hà Nội\", không phải \"Huế\".",
    "pagePath": "/quiz/12",
    "pageTarget": "main > h2 | Câu 12",
    "contentRef": "question:12",
    "suggestion": { "before": "Huế", "after": "Hà Nội" },
    "source": "widget"
  }'
```

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `title` | chuỗi 4–200 | **Bắt buộc** |
| `body` | chuỗi ≤ 20 000 | |
| `kind` | `function`\|`content`\|`bug`\|`question`\|`other` | Mặc định suy ra từ `type`, không có thì `other` |
| `type` | chuỗi | Phải nằm trong danh sách loại của dự án, không thì `400` |
| `pagePath` | chuỗi ≤ 200 | Đường dẫn nội bộ: bắt đầu bằng đúng một `/`; không khoảng trắng, `<`, `>`, dấu nháy, `\` |
| `pageUrl` | URL | |
| `scope` | `page`\|`system` | Mặc định `page`. `system` = việc chung toàn hệ thống (client nên không gửi `pagePath`/`pageTarget`) |
| `pageTarget` | chuỗi ≤ 500 | `"<selector> \| <chữ>"` |
| `suggestion` | `{before, after}` | Mỗi ô ≤ 2000 |
| `contentRef` | chuỗi ≤ 200 | |
| `extra` | object | Dữ liệu riêng của ứng dụng |
| `source` | chuỗi `^[a-z0-9_-]{1,20}$` | Đường vào, để phân tích (vd. `widget`, `fab`). Mặc định `api` |
| `successCriteria` | chuỗi ≤ 300 | |
| `requirePlan` | bool | Yêu cầu duyệt kế hoạch trước khi AI sửa |
| `aiProvider` | `^[a-z0-9_-]{1,20}$` | Worker chỉ chấp nhận nhà cung cấp nằm trong danh sách **cục bộ** của nó |
| `aiModel` | chuỗi | Phải nằm trong `features.models` của dự án |
| `allowDuplicate` | bool | Gửi dù đã có góp ý giống hệt đang mở |
| `name`, `email` | chuỗi | Chỉ dùng khi gửi ẩn danh |

Trả `200 { "ok": true, "feedback": { … } }`. Trùng ⇒ `409 { "error": "…", "duplicateOf": { "id", "title", "status" } }`.

Gửi ẩn danh (dự án bật `anonymousSubmit`): bỏ header `Authorization`, thêm `X-Hub-Project: <slug>`.

### `GET /feedback` — danh sách

Quản trị dự án thấy tất cả; người khác chỉ thấy của mình. Lọc: `status`, `kind`, `contentRef`. Trả `{ items, stats, isAdmin }` (`stats` = số góp ý theo trạng thái).

Người không phải quản trị dự án nhận bản **đã lược** các trường vận hành nội bộ (`costUsd`, `agentRuns`, `claimedBy/At`, `scopeViolation`, `approvedBy`, `reporterEmail`, `rolledBack`, `stopRequestedAt`); quản trị dự án thấy đủ.

`GET /feedback?summary=1` ⇒ `{ "awaitingIds": ["…"] }`: id các góp ý **của chính người gọi** đang chờ họ trả lời (để hiện số đỏ trên nút nổi).

### `GET /feedback/{id}` — chi tiết

`{ "feedback": { …, "messages": [ … ] }, "attachments": [ { id, fileName, mimeType, sizeBytes, createdAt } ] }`. Chỉ người gửi hoặc quản trị dự án; còn lại `403`.

### `PATCH /feedback/{id}` — người gửi/quản trị cập nhật

Phải có **ít nhất một** trường:

| Trường | Ai | Hiệu lực |
|---|---|---|
| `message` (chuỗi) | người gửi, quản trị | Thêm tin nhắn. Nếu đang `awaiting_user` ⇒ tự về `pending` |
| `userVerdict` (`accepted`\|`rejected`) | **chỉ chính người gửi** | Nghiệm thu; chỉ khi góp ý `done` (`409` nếu chưa). `rejected` ⇒ mở lại (`pending`) |
| `planApproval` (`"approved"`) | **chỉ chính người gửi** | Duyệt kế hoạch ⇒ `pending`; `409` nếu không có kế hoạch đang chờ duyệt |
| `stop` (`true`) | người gửi, quản trị | Dừng. `409` nếu không còn `pending`/`reviewing` |
| `status` | **chỉ quản trị dự án** | `pending`\|`reviewing`\|`awaiting_user`\|`done`\|`rejected` (không có `deploying`) |

### `POST /feedback/{id}/seen` — người gửi đã mở xem (nghiên cứu)
Widget gọi khi hiện luồng trao đổi. Chỉ ghi sự kiện `exposure` khi dự án bật nghiên cứu, người gọi chính là người gửi, và trạng thái/tin mới nhất đã đổi kể từ lần ghi trước. Luôn trả `{ ok: true, recorded }`. Xem [RESEARCH.md](RESEARCH.md).

### `GET /research` · `POST /research { optOut }` — tham gia nghiên cứu
`GET` → `{ enabled, consentVersion, noticeUrl, optedOut }` (hoặc `{ enabled: false }`). `POST { "optOut": true|false }` từ chối / tham gia lại; góp ý vẫn được xử lý như thường.

### `/push` — thông báo đẩy cho người góp ý

Để người góp ý (sinh viên…) nhận thông báo trên điện thoại khi góp ý **của chính họ** có trả lời mới, hoàn thành hoặc không được thực hiện. Cần máy chủ có khoá VAPID (`HUB_VAPID_PUBLIC/PRIVATE`; không có thì `GET` trả `{ "enabled": false }` và `POST` trả `503`). Đăng ký thiết bị xảy ra ở trang **`/notify`** của hub (service worker phải cùng nguồn với hub; iPhone chỉ nhận khi hub được thêm vào Màn hình chính) — widget chỉ hiện trạng thái và mở trang đó. Quyền: mọi thao tác chỉ chạm tới đăng ký của **chính người trong token** (`uid` + dự án); không có đường nào theo endpoint trần.

Xác thực: token người dùng thường, **hoặc** token liên kết thông báo (xem bên dưới).

| Gọi | Kết quả |
|---|---|
| `GET /push` | `{ enabled, publicKey, devices }` — `devices` = số thiết bị đã đăng ký của người gọi |
| `POST /push { endpoint, keys: { p256dh, auth } }` | Đăng ký (hoặc đăng ký lại) một thiết bị. `endpoint` phải là `https` của dịch vụ đẩy trình duyệt đã biết (FCM, Mozilla, Apple, Windows) — nơi khác `400` (chống SSRF). Tối đa **5 thiết bị**/người/dự án (`400`). Cùng một thiết bị đổi người đăng nhập thì thuộc về người đăng ký sau cùng |
| `DELETE /push { endpoint }` | Huỷ thiết bị của chính mình. Luôn `200`, không tiết lộ endpoint có thuộc người khác hay không |
| `POST /push/link` | (token **thường**) → `{ token, expiresIn }`: **token liên kết thông báo**, `aud=feedback-hub-notify`, sống 23 giờ. Widget dùng để mở `https://HUB/notify?k=<token>`. Token này **chỉ** dùng được cho `/push` (không đọc/gửi được góp ý, không tự gia hạn) nên đưa lên thanh địa chỉ vẫn an toàn hơn token thường |

**Khi nào gửi:** quản trị viên hoặc AI đăng tin kiểu `chat` (không phải `progress`/`system`) vào góp ý, hoặc góp ý chuyển sang `done`/`rejected`. Không gửi cho: tin của chính người gửi, mục hỏi đáp (`kind=question`), góp ý trong thùng rác. Nội dung chỉ gồm tiêu đề góp ý của chính người nhận và ~110 ký tự đầu của câu trả lời. Thiết bị đã huỷ (`404/410`) bị dọn tự động.

**Mở đúng góp ý:** bấm thông báo mở `pageUrl` của góp ý (trang ứng dụng chủ nơi gửi) kèm `#fh-open=<id>`; widget trên trang đó tự mở ngăn kéo và nhảy tới đúng góp ý (rồi bỏ phần `#` khỏi thanh địa chỉ). Góp ý không có `pageUrl` thì mở trang `/notify` của hub.

### `POST /feedback/{id}/attachments` — đính kèm tệp

`multipart/form-data`, trường `file`. ≤ 10 MB, ≤ 12 tệp/góp ý; loại không được phép ⇒ `415`.

### `GET /attachments/{id}` — tải tệp

Token trong header **hoặc** `?t=<token>`. Chỉ người gửi/quản trị dự án.

---

## 2. API máy (worker / reader / operator)

Header: `Authorization: Bearer $KEY` (khoá `fhk_w_…`, `fhk_r_…` hoặc `fhk_o_…`). Khoá **operator** chọn dự án bằng `?project=<slug>`; khoá **worker** và **reader** (chỉ đọc) đã gắn sẵn một dự án (truyền `?project=` khác dự án của nó ⇒ `403`). Khoá **reader** chỉ được `GET`: mọi phương thức ghi (nhận việc, nhắn tin, đổi trạng thái, nhập) trả `403` — dùng cho AI/CLI của chủ dự án chỉ cần đọc góp ý.

### `GET /machine/projects`
Danh sách dự án kèm `counts` (số góp ý theo trạng thái). Operator thấy tất cả; worker chỉ thấy dự án của mình.

### `GET /machine/queue`
Hàng đợi của worker: góp ý `pending`/`reviewing` **không phải** `question`, xếp theo `priority` (`urgent` → `high` → `normal`/chưa đặt → `low`), cùng mức thì cũ trước, tối đa 50, kèm tệp đính kèm. `project.worker` = cấu hình AI-dev do quản trị dự án đặt (`features.worker`: `budgetUsd`, `timeoutSec`, `instructions`, `boundaries`); worker chỉ dùng để **thắt chặt** (min với trần cục bộ, cộng thêm ranh giới/hướng dẫn vào prompt), không nới được quyền. Không có trong cấu hình công khai của widget.

```json
{ "project": { "slug": "my-app", "name": "…", "mode": "execute", "deliver": "branch", "models": ["claude-opus-5-6", "claude-sonnet-5"],
               "worker": { "budgetUsd": null, "timeoutSec": null, "instructions": "", "boundaries": [] } },
  "items": [ { "id": "…", "title": "…", "body": "…", "status": "pending", "kind": "function", "attachments": [ … ] } ],
  "stopRequested": ["id-cần-cắt"] }
```

- Khoá **worker** + dự án ở `collect` ⇒ `items` và `stopRequested` **luôn rỗng** (worker thoát ngay, không tốn token).
- `?kind=question` ⇒ hàng đợi **Hỏi đáp** (`pending`, `kind=question`), độc lập với chế độ dự án.
- Gọi bằng khoá worker cập nhật `workerSeenAt`.
- Ứng dụng nhúng gọi bằng token người dùng **đã qua kiểm chữ ký** cập nhật `widgetSeenAt` và `widgetOrigin` (origin của lời gọi) — dấu hiệu “đã tích hợp” hiện ở Dự án; `GET /api/admin/projects` trả hai trường này.

**Duyệt chỉ có ở dự án “Làm ngay” (`mode: "execute"`).** Dự án “Chỉ thu nhận” (`collect`) không có tính năng này: `requireApproval`/`autoApproveRoles` đã lưu không có tác dụng (khoá AI thấy mọi góp ý), `PATCH { approved }` trả `409`, duyệt hàng loạt bỏ qua, `requirePlan` bị bỏ và cấu hình công khai trả `planApproval: false`; lọc `approval=` chỉ trả góp ý của dự án “Làm ngay”.

**Cổng duyệt.** Dự án “Làm ngay” bật `features.requireApproval` thì khoá **worker** và **reader** chỉ thấy góp ý **đã duyệt** (`approvedAt != null`): danh sách, hàng đợi (`stopRequested` cũng vậy) và mọi route theo id (đọc, nhận, nhắn tin, đổi trạng thái…) trả `403 "Góp ý này chưa được quản trị dự án duyệt"` với góp ý chưa duyệt. Khoá **operator** không bị chặn. Duyệt là quyết định của con người (xem §3); máy không có đường nào đặt `approvedAt`. Câu hỏi Hỏi đáp (`kind=question`) không qua cổng này, ở hàng đợi lẫn các route theo id; khoá worker cũng nhận được câu hỏi khi dự án ở `collect`.

**Người quyết định (admin, chỉ phiên đăng nhập / token cá nhân; khoá máy → 401).**
- `GET /api/admin/inbox[?project=slug]` → `{ counts: {approval, replied, check, stuck, stale, silent, total}, items: [{id, reason, title, kind, status, reporterName, createdAt, updatedAt, project, manage, detail?}] }`. Gom góp ý đang chờ một người ra tay, ràng theo dự án tài khoản được thấy: `approval` (chưa duyệt, dự án bật cổng), `check` (kiểm chứng trượt / sửa ngoài phạm vi / đã hoàn tác, 14 ngày gần đây), `replied` (người gửi vừa trả lời), `stuck` (đang làm hoặc đang cập nhật quá 2 giờ), `stale` (đã được phép nhưng chờ nhận quá 3 ngày), `silent` (chờ người gửi trả lời quá 7 ngày; chỉ để biết, **không** tính vào `total`). Mỗi góp ý chỉ hiện một lần, ở lý do khẩn nhất; tối đa 50 mỗi nhóm; `manage` cho biết tài khoản có quyền xử lý.
- `POST /api/admin/feedback { project, title, desired, criteria, kind?, priority?, context?, pagePath?, requirePlan? }` → `{ ok, feedback: {id, title, status, priority} }`. Người điều phối (BA) tạo **yêu cầu chỉnh sửa** trực tiếp, không qua widget. Cần quyền quản trị **dự án đó** (người chỉ xem 403, dự án không được gán 404; khoá máy 401). `desired` (hành vi mong muốn, ≥10 ký tự) và `criteria` (tiêu chí chấp nhận, ≥5 ký tự, lưu vào `successCriteria`) bắt buộc; `kind` mặc định `function`; `priority` = `low|normal|high|urgent` (mặc định `normal`, chỉ người quản trị thấy); `pagePath` chỉ nhận đường dẫn nội bộ. Nội dung lưu theo mẫu «Bối cảnh / Hành vi mong muốn». Nguồn `board`, người gửi là chính tài khoản tạo (vai trò `console`). **Tạo không đồng nghĩa với duyệt**: yêu cầu vẫn qua cổng duyệt của dự án.
- `POST /api/admin/feedback/bulk { ids: [≤100], approved: boolean }` → `{ changed, skipped: [{id, reason}] }`. Duyệt/bỏ duyệt nhiều góp ý; quyền kiểm **từng dự án** (cần quản trị dự án đó), góp ý ngoài quyền hoặc đã ở đúng trạng thái được liệt kê ở `skipped`, không làm hỏng cả lượt. Mỗi góp ý ghi một sự kiện `approval` (`detail.bulk = true`).
- Quy tắc tự duyệt (`features.autoApproveRoles`): người gửi có `role` khớp thì góp ý được duyệt ngay lúc tạo, `approvedBy = "tự động (quy tắc)"`, sự kiện `approval` mang `detail.rule`. Không áp cho góp ý `source` = `system`/`import`. Chỉ quản trị dự án đặt được; máy không đặt được.

### `GET /machine/feedback`
Liệt kê cho người xử lý tay. Lọc: `approved=1|0` (đã/chưa duyệt; worker/reader ở dự án bật cổng duyệt luôn chỉ thấy đã duyệt), `project`, `status` / `kind` / `source` (nhiều giá trị cách nhau dấu phẩy), `contentRef`, `ids` (danh sách id), `q` (tìm trong tiêu đề). Phân trang: `limit` (≤ 200), `offset`, `order` (`asc`\|`desc`, mặc định `asc`). Operator không kèm `project` ⇒ mọi dự án.

### `POST /machine/feedback`
Máy tự lập góp ý (vd. phiếu rà soát nợ kỹ thuật). Cần dự án xác định. Người gửi là `"system"` nên không nhận thông báo. Trường: `title`, `body?`, `kind?`, `type?`, `reporterName?`, `pagePath?`, `scope?`, `source?` (`system`\|`api`\|`import`), `requirePlan?`, `status?`.

### `GET /machine/feedback/{id}`
Chi tiết đầy đủ: góp ý, **toàn bộ** `messages`, `events`, `attachments`, kèm `project: { slug, mode, deliver }` và `similar: [{ id, title, kind, status, createdAt, score, lastReply }]` (tối đa 5 góp ý giống về chữ trong **cùng dự án**; chỉ là gợi ý, có thể không liên quan; khoá worker/reader ở dự án bật cổng duyệt chỉ thấy góp ý đã duyệt).

### `GET /machine/attention[?project=slug]`
Việc nên làm trước, gấp nhất trước (≤ 50): `{ total, items: [{ id, project, title, kind, status, reason, since, days, why }] }`. `reason`: `replied` (người gửi nhắn sau câu trả lời của mình, kể cả vào góp ý đã xong hoặc không thực hiện, trong 14 ngày), `urgent` (mức `urgent`/`high` chưa ai trả lời), `late` (chưa ai trả lời: lỗi/câu hỏi quá 1 ngày, còn lại quá 3 ngày). Phạm vi và cổng duyệt như các route đọc khác.

### `POST /machine/feedback/{id}/claim`
Nhận việc **nguyên tử**. `200` nếu nhận được (hoặc `{ "resumed": true }` nếu chính bên đó đang giữ — làm tiếp sau khi tiến trình chết); `409` nếu đã có bên khác nhận hoặc không còn `pending`; `409` nếu khoá worker mà dự án ở `collect`.

### `POST /machine/feedback/{id}/messages`
```json
{ "role": "ai", "kind": "progress", "authorName": "AI Agent", "body": "Đang tìm câu 12" }
```
`role`: `ai`\|`admin`\|`system` (mặc định `ai`); máy không viết được tin thay người gửi (`user` → `400`). `kind`: `chat`\|`progress`\|`system` (mặc định `chat`). Tin `chat` của `ai`/`admin` bắn webhook `feedback.reply`.

### `PATCH /machine/feedback/{id}/messages/{mid}` · `DELETE …/{mid}`
Sửa/xoá một tin **do máy ghi** (`role` `ai` hoặc `system`) — để bộ trả lời Hỏi đáp đẩy câu trả lời đang chạy dần vào cùng một tin. `PATCH { "body": "…" }`. Không bắn webhook; tin của người gửi/quản trị bị từ chối (`403`).

### `POST /machine/feedback/{id}/transition`
```json
{ "to": "done",
  "note": "Đã sửa đáp án câu 12",
  "message": { "role": "ai", "kind": "chat", "body": "Đã đổi đáp án câu 12 thành Hà Nội." },
  "fields": { "expectedString": "Hà Nội", "verifyResult": "pass", "addCostUsd": 0.5, "addAgentRuns": 1 } }
```
`to`: bất kỳ trong sáu trạng thái. `fields` (đều tuỳ chọn): `expectedString`, `verifyResult` (`pass`\|`fail`\|`skipped`), `scopeViolation`, `guardrail` (`{ kind, detail }`, `null` để xoá; kind ∈ scope\|protected\|build\|verify\|timeout\|interrupted\|diverged\|unsaved\|backup\|rollback\|error — lưu thành `guardrailKind/Detail/At`, người gửi không thấy, tự xoá khi worker nhận việc lại, và gửi thông báo đẩy/email/webhook `feedback.guardrail`), `rolledBack`, `codeDoneAt`, `addCostUsd`, `addAgentRuns`, `clearStop`. **Cố ý không có** `userVerdict` và `planApproval` — phán quyết của người, máy không đặt được (trường lạ bị bỏ qua). Thêm cho nghiên cứu: `fields.aiModelRun` (mô hình THẬT đã chạy), `fields.agentVersion`, `fields.promptHash`; `research` (tuỳ chọn, [RESEARCH.md](RESEARCH.md)): `run` (số liệu một lượt chạy → sự kiện `run`) và `received: [{ key, arm, how }]` (điều kiện thực nhận; chỉ cho thí nghiệm góp ý đã được phân, giữ lần đầu). Ghi nhận sai → `400` kèm `transitioned: true` (trạng thái VẪN đã đổi). Máy không đổi được nhánh đã phân.

### `POST /machine/feedback/{id}/attachments` · `GET /machine/feedback/{id}/attachments/{aid}`
Đính kèm tệp (multipart `file`) và tải tệp. AI **phải đọc** tệp đính kèm trước khi làm.

### `GET /machine/memory` · `POST /machine/memory`
Trí nhớ worker: 20 bản ghi `active` mới nhất; `POST { kind: decision|convention|pitfall|note, title, body }`.

### `POST /machine/heartbeat`
Worker báo còn sống. Trả `{ ok, mode, deliver }`.

### `POST /machine/import?project=<slug>` — chỉ operator
Nhập dữ liệu cũ (≤ 200 góp ý/lần) giữ nguyên `id`, thời gian, tin nhắn, sự kiện. Idempotent theo `id`: đã có (kể cả đang ở thùng rác) thì bỏ qua. Không bắn webhook. Trả `{ created, skipped }`. Xem [`docs/MIGRATION.md`](MIGRATION.md).

---

## 3. API quản trị bảng điều khiển (cookie)

Cookie `hub_session` (đăng nhập `POST /api/admin/login { email, password }`, hiệu lực 12 giờ). Dành cho giao diện bảng điều khiển; tự động hoá nên dùng khoá operator thay vì cookie. Tài khoản bị khoá (403 lúc đăng nhập) hoặc phiên cấp trước lúc đổi/đặt lại mật khẩu thì không còn hiệu lực (401).

**Phân quyền theo dự án** (kiểm ở mọi route, không chỉ giao diện):

| Vai trò | Phạm vi |
|---|---|
| Quản trị toàn hub (`superAdmin`) | Mọi dự án; tạo/xoá dự án; khoá operator; quản lý tài khoản |
| `manager` (Quản trị dự án) | Chỉ dự án được gán: xem + trả lời/đổi trạng thái góp ý, cài đặt, khoá worker/reader, khoá ký. **Không** xoá dự án |
| `analyst` (Điều phối yêu cầu / BA) | Chỉ dự án được gán: như `viewer`, thêm **tạo yêu cầu** (`POST /api/admin/feedback`) và **trả lời** (`PATCH` chỉ có `message`). **Không** duyệt/bỏ duyệt, đổi trạng thái (`PATCH` có `status`/`approved` → 403), duyệt hàng loạt, cài đặt, khoá; không thấy khoá |
| `tester` (Người kiểm thử) | Như `reviewer`, thêm ghi kết quả kiểm của chính mình (`PUT …/results`) |
| `reviewer` (Rà soát nghiệp vụ) | Như `viewer`, thêm trao đổi, trả lời điểm cần xác nhận ở bảng quy trình (`…/notes`), và đồng ý hay trả lại trong vòng rà soát được mời |
| `viewer` (Chỉ xem) | Chỉ dự án được gán: đọc góp ý và tệp đính kèm (ghi → 403; không thấy khoá) |

Dự án không được gán trả **404** (như không tồn tại). Danh sách `projects`/`feedback` chỉ gồm dự án được phép; `GET /projects` kèm `myRole`, `GET /feedback/{id}` kèm `canManage`.

| Route | Việc |
|---|---|
| `POST /api/admin/login` · `POST /api/admin/google` · `POST /api/admin/logout` · `GET /api/admin/me` | Phiên (`me` kèm `superAdmin`). `google { credential }`: ID token từ Google Identity Services, khớp email với tài khoản đã có (không tự tạo); `404` khi chưa đặt `HUB_GOOGLE_CLIENT_ID`, `401` khi token sai/tài khoản chưa có |
| `POST /api/admin/me/password` `{ current, next }` | Tự đổi mật khẩu (≥ 10 ký tự, phải đúng mật khẩu hiện tại, 5 lần/10 phút). Mọi phiên khác bị đăng xuất, phiên này được cấp lại |
| `GET/POST /api/admin/me/tokens` · `DELETE /api/admin/me/tokens/{id}` | **Token cá nhân** (`fhk_a_…`) cho CLI/script/Claude Code, thay mật khẩu. `POST { label, days?=90 (1–365) }` trả token **một lần**; `GET` chỉ liệt kê token còn hiệu lực (không lộ giá trị). Dùng: `Authorization: Bearer fhk_a_…` ở mọi route quản trị — **đúng quyền của chủ tài khoản** (viewer vẫn chỉ xem). Tin trả lời gửi bằng token (thường là Claude/AI làm tay) hiện tên **`AI Agent`**, không mượn tên chủ tài khoản; trả lời bằng phiên đăng nhập vẫn hiện tên người. Cấp/thu hồi/đổi mật khẩu **chỉ qua cookie đăng nhập**, token không làm được. Đổi/đặt lại mật khẩu hoặc khoá tài khoản thu hồi mọi token của người đó |
| `GET/POST /api/admin/users` | Chỉ quản trị toàn hub. Liệt kê / tạo tài khoản `{ email, name, password, superAdmin?=false, memberships?: [{ slug, role: "manager"\|"analyst"\|"tester"\|"reviewer"\|"viewer" }] }` |
| `PATCH/DELETE /api/admin/users/{id}` | Chỉ quản trị toàn hub. `PATCH` nhận `name`, `superAdmin`, `disabled`, `password` (đặt lại, đăng xuất người đó), `memberships` (thay toàn bộ). Không tự khoá/hạ quyền/xoá mình; hub luôn còn ≥ 1 quản trị toàn hub hoạt động |
| `GET/POST /api/admin/projects` | Liệt kê (theo phạm vi) / tạo dự án (chỉ quản trị toàn hub; trả `signingSecret` một lần) |
| `GET/PATCH/DELETE /api/admin/projects/{slug}` | Xem (`viewer` trở lên) / cấu hình (`manager`) / xoá (chỉ quản trị toàn hub, gửi `{ "confirm": "<slug>" }`) |
| `GET /api/admin/projects/{slug}/secret` · `POST …/rotate-secret` | Xem / đổi khoá ký token |
| `POST /api/admin/projects/{slug}/keys` `{ label, scope?: "worker" \| "reader" }` | Cấp khoá worker (mặc định) hoặc khoá chỉ đọc (hiện một lần) |
| `GET/POST /api/admin/keys` · `DELETE /api/admin/keys/{id}` | Khoá operator: liệt kê / cấp (chỉ quản trị toàn hub). `DELETE` thu hồi mọi khoá: khoá dự án do `manager` của dự án đó, khoá operator do quản trị toàn hub |
| `GET /api/admin/feedback` · `GET/PATCH /api/admin/feedback/{id}` | Bảng góp ý (lọc `project`, `status`, `kind`, `q`, `approval=approved\|pending`; `sort=new\|old\|updated`; `limit` 1–1000, mặc định 100; `format=csv` tải tối đa 5000 dòng theo cùng bộ lọc, UTF-8 có BOM, ô bắt đầu bằng `= + - @` được thêm `'` phía trước để chống CSV injection), chi tiết, trả lời/đổi trạng thái. `PATCH { approved: true\|false }` = duyệt / bỏ duyệt (cần quyền `manager`; ghi sự kiện `approval`, đặt `approvedAt`/`approvedBy`). `PATCH { planApproval: "approved" }` = duyệt kế hoạch AI đã trình, chỉ **chính người lập** yêu cầu và chỉ bằng phiên đăng nhập (token cá nhân → `403`) |
| `GET /api/admin/feedback/{id}/similar` | `{ items }`: góp ý tương tự cùng dự án (như `similar` ở API máy) |
| `PATCH /api/admin/feedback/{id}` (sửa nội dung) | Ngoài `status`/`message`/`approved`, quản trị dự án gửi được `title` (4–200), `body` (hoặc `null`), `kind`, `priority` (hoặc `null`) để sửa nội dung; mỗi lần sửa ghi sự kiện `edited` vào nhật ký góp ý và một dòng `feedback.edit` vào nhật ký hệ thống (`AuditLog`). BA / người chỉ xem → `403` |
| `DELETE /api/admin/feedback/{id}` | Chuyển góp ý vào **thùng rác** (`deletedAt`), chỉ quản trị dự án. Góp ý trong thùng rác ẩn khỏi mọi truy vấn thường — bảng góp ý, hộp "cần quyết định", thống kê, **API của worker/MCP** (ẩn ngay ở lớp Prisma, không phụ thuộc từng route). `409` nếu AI đang xử lý (worker giữ lượt trong 3 giờ gần đây) |
| `GET /api/admin/feedback/trash[?project=slug]` | Thùng rác của các dự án bạn quản trị (mới bỏ vào trước, ≤300), kèm `deletedAt`/`deletedBy`. Người chỉ xem / BA nhận danh sách rỗng |
| `POST /api/admin/feedback/trash { ids: [≤100], action: "trash"\|"restore"\|"purge" }` | Chọn nhiều: bỏ vào thùng rác / khôi phục / **xoá hẳn** (chỉ góp ý đã ở trong thùng rác; xoá cả trao đổi, nhật ký, tệp đính kèm — không hoàn tác). Quyền kiểm từng dự án; mục bị bỏ qua nằm ở `skipped[{id, reason}]`. Mỗi việc ghi `feedback.trash` / `feedback.restore` / `feedback.purge` vào `AuditLog` |

| `GET /api/admin/stats?days=30&project=<slug>` | Số liệu cho **Tổng quan** (`days` 7–180): `kpi` (đang mở, chờ người gửi, lỗi đang mở, mới tạo so kỳ trước, đã xong, thời gian xử lý trung bình, chờ duyệt), `series` theo ngày (giờ Việt Nam), `byStatus`, `byKind`, `byProject`, `attention`, `recent`. Luôn ràng theo dự án được phép; câu hỏi thuần không tính vào việc đang mở |
| `GET/POST /api/admin/projects/{slug}/process` · `PATCH/DELETE …/process/{id}` | Bảng quy trình (cần `features.processTable`, chưa bật → 404). `GET` trả `reviews` (nhãn rà soát theo quy trình: `open\|approved\|changed\|rejected`) và `processes` (bước, chức năng nối, trao đổi, `system`: `yes\|partial\|no\|unknown`). Ghi: BA trở lên. `DELETE` = lưu trữ |
| `POST …/steps` · `GET/PATCH/DELETE …/steps/{id}` | Bước: `actor`, `action`, `nextCodes[]`, `rejectTo`, `mark`, `functionIds[]`… `PATCH { move: "up"\|"down" }` đổi thứ tự. `GET` = lịch sử sửa |
| `POST …/notes` · `PATCH …/notes/{id} { answer }` | Trao đổi (`kind: comment\|question`) và trả lời điểm cần xác nhận. Từ `reviewer` trở lên; trả lời bằng token → 403 |
| `GET/POST …/reviews` | Vòng rà soát (cần `features.processTable`). `GET` trả `reviews` (tình trạng, tiến độ từng người), `people` (người mời được, chỉ BA thấy). `POST { name, processIds[], reviewerIds[], dueAt?, note? }` chụp bản hiện tại; quy trình đang ở vòng khác chưa chốt → 409. Ghi: BA trở lên, token → 403 |
| `GET/PATCH …/reviews/{id}` | `GET`: từng mục với `content` đã chụp, `state` (`agreed\|returned\|question\|pending`), `diff` so bản trước, `editing` khi bảng đã đổi mà chưa gửi lại. `PATCH`: `name`, `note`, `dueAt`, và một trong `addReviewer`, `removeReviewer`, `resend: true`, `close: true` |
| `POST …/reviews/{id}/decisions { items: [{ id, version }], verdict: "agree"\|"return", reason? }` | Quyết định của chính người rà soát trong danh sách (từ `reviewer` trở lên). `return` cần `reason`. Sai `version`, còn điểm cần xác nhận, hoặc vòng đã chốt → 409, không ghi mục nào. Token → 403 |
| `GET …/testing` | Kiểm thử (cần `features.testing`): `functions` (kịch bản, kết quả từng người, `status`, `recheck`, `staleStep`), `rounds`, `summary` |
| `POST …/functions` · `PATCH/DELETE …/functions/{id}` · `POST …/cases` · `PATCH/DELETE …/cases/{id}` | Danh mục chức năng và kịch bản. BA trở lên |
| `POST …/rounds { name, dueAt?, note? }` · `PATCH …/rounds/{id}` | Đợt kiểm. `closed`, `addTester { adminId }`, `linkTester { id, adminId\|null }` (gắn tên trong Excel với tài khoản; token → 403, người đã tự ghi kết quả → 409) |
| `PUT …/results` | Kết quả của **người đang đăng nhập**: `{ roundId, functionId, verdict: pass\|fail\|blocked, presence, note, …, createFeedback? }`. `blocked` phải có `note`. `createFeedback` khi chưa đạt: tạo góp ý (`source: "test"`) hoặc ghi thêm vào góp ý kiểm thử đang mở của chức năng. Token → 403; đợt đã đóng → 409 |
| `GET …/sheet?kind=process\|test[&round=id]` · `POST …/sheet` | Tải / nhập Excel. `POST` multipart `file` (≤ 8 MB), `kind`, `round` (tên đợt), `apply=1`; không có `apply` thì chỉ xem trước. Không xoá dữ liệu có sẵn; ô trống không đè giá trị trên hub. Ghi `kind=test` bằng token → 403 |
| `GET /api/admin/notifications` · `POST …/notifications/seen` | Chuông thông báo: góp ý mới + trả lời của người gửi (30 ngày), kèm số chưa đọc; `seen` đánh dấu đã đọc cho tài khoản |
| `GET/POST/DELETE /api/admin/push` | Thông báo đẩy của trình duyệt (Web Push, VAPID). `GET` → `{ enabled, publicKey, devices }`; `POST { endpoint, keys: {p256dh, auth} }` đăng ký thiết bị, `DELETE { endpoint }` huỷ (chỉ phiên đăng nhập; không dùng token cá nhân). Chỉ nhận endpoint HTTPS của dịch vụ đẩy trình duyệt đã biết (chống SSRF). Khi có góp ý mới/trả lời, hub đẩy tới mọi thiết bị của tài khoản **còn quyền** với dự án (kiểm lúc gửi), theo `notify.on` của dự án. `503` nếu máy chủ chưa có khoá VAPID |
| `POST /api/cron/digest` | Kích hoạt **tin tóm tắt buổi sáng** (thông báo đẩy tới mọi thiết bị đã đăng ký, mỗi người chỉ thấy số liệu dự án mình được xem; chỉ đọc dữ liệu). Xác thực bằng `Authorization: Bearer <HUB_CRON_SECRET>` (không dùng phiên hay token cá nhân). `404` nếu máy chủ chưa đặt `HUB_CRON_SECRET` (≥ 24 ký tự), `401` nếu khoá sai, `429` nếu thử quá nhiều. Trả `{ ok, admins, devices, sent, skipped? }`. Tin nêu trước tối đa 3 việc đang chờ phía mình và sự cố (webhook lỗi trong 24 giờ, worker im quá 6 giờ), rồi mới tới số liệu. Gọi từ cron qua `scripts/cron-digest.sh` |
| `POST /api/cron/followup[?dry=1]` | Nhắc người gửi lâu chưa trả lời / tạm đóng, chỉ ở dự án bật `features.followUp`. Cùng khoá `HUB_CRON_SECRET`; `dry=1` chỉ liệt kê. Trả `{ ok, results: [{ project, remind, close, items }] }`. `scripts/cron-digest.sh` gọi route này trước tin tóm tắt |
| `GET /manifest.webmanifest` | Manifest PWA (công khai): cho cài hub lên màn hình chính điện thoại; iPhone chỉ nhận thông báo đẩy khi mở hub từ biểu tượng đó (iOS 16.4+) |
| `GET/PUT /api/admin/projects/{slug}/research` | Chỉ quản trị toàn hub. Cấu hình nghiên cứu `{ research: {enabled, consentVersion, noticeUrl, excludeRoles, experiments[]} \| null }`; thí nghiệm khai sai → 400 ([RESEARCH.md](RESEARCH.md)) |
| `GET /api/admin/research/export?project=<slug>&format=csv\|json&from=&to=&all=1` | Chỉ quản trị toàn hub. Một dòng/góp ý, không nội dung/tên/email, người gửi là bí danh HMAC; loại người đã từ chối, `excludeRoles`, góp ý nhập/hệ thống |
| `POST /api/admin/projects/{slug}/notify-test` | Gửi thử email/webhook theo cấu hình thông báo của dự án (`manager`; 6 lần/5 phút) |

`PATCH /api/admin/projects/{slug}` nhận (đều tuỳ chọn): `name`, `allowedOrigins` (URL hoặc `"*"`), `submitRoles`, `adminRoles`, `anonymousSubmit`, `mode`, `deliver`, `types`, `features` (gồm `screenshot`: `off` | `optional` | `default` — ảnh chụp trang kèm góp ý; `textSelection`: bật bong bóng "Góp ý đoạn này" khi bôi đen chữ; `selectionScope`: bộ chọn CSS giới hạn vùng bôi đen, ≤ 200 ký tự, không chứa `<` `>`; `requireApproval`: bật cổng duyệt cho khoá AI; `autoApproveRoles`: các `role` (≤ 20) được tự duyệt ngay khi gửi, chỉ có tác dụng khi `requireApproval` bật; `followUp`: `{ enabled, remindDays: 3–90, closeDays: 10–365 \| null }` — tự nhắc người gửi, mặc định tắt, `closeDays` phải sau `remindDays` ít nhất 7 ngày, `null` = không tự đóng; `hidePaths`: tối đa 30 tiền tố đường dẫn bắt đầu bằng `/` mà widget ẩn mọi lối vào; các khoá cấu hình biểu mẫu và `pageRules`: bảng ở [INTEGRATION.md](INTEGRATION.md#mỗi-trang-một-cấu-hình); `features` trộn theo từng khoá, khoá không gửi giữ nguyên), `theme`, `webhookUrl` (webhook ký HMAC cũ; địa chỉ nội bộ chỉ quản trị toàn hub đặt được), `notify` (`{ on: "all"|"bugs"|"off", emails: [≤10], webhookUrl: https công cộng | null }` — thông báo khi có góp ý mới/trả lời; webhook nhận `text`, `content` cho Slack/Mattermost/Teams/Discord và các trường có cấu trúc). Email cần `HUB_SMTP_URL` ở máy chủ. `theme` được kiểm nghiêm ([THEMING.md](THEMING.md)); phản hồi kèm `warnings` nếu tương phản màu dưới 4,5:1.
