# Ghi dữ liệu nghiên cứu và thí nghiệm trong sản phẩm

Tài liệu này dành cho **người vận hành hub và người làm nghiên cứu**. Nó mô tả cách hub phân nhánh thí nghiệm ngẫu nhiên cho vòng "góp ý → AI sửa → người gửi nghiệm thu", ghi những gì, và xuất dữ liệu ra sao. Mặc định **tắt**: dự án không có cấu hình `research` thì hub chạy như cũ, không ghi thêm gì.

## 1. Nguyên tắc

1. **Hub phân nhánh, máy không phân được.** Nhánh (`research.assigned`) được chốt lúc góp ý được tạo. Cách chia là tất định: `sha256(muối ‖ mã thí nghiệm ‖ đơn vị)`, nên tái lập được khi phân tích. Worker, MCP và agent **không** đổi được nhánh: API máy bỏ qua mọi trường `assigned`.
2. **Ghi riêng điều kiện người dùng thực nhận** (`research.received`). Agent có thể không làm theo. Ví dụ, được bảo "hỏi trước" mà vẫn sửa ngay. Vì vậy worker phân loại **hành vi quan sát được** (có commit không, kết thúc ở trạng thái nào, có tin chat của AI không), chứ không dựa vào lời agent tự khai. Phân tích theo ý định (ITT) dùng `assigned`. Phân tích theo thực nhận (per-protocol, CACE) dùng `received`.
3. **Kết cục do con người đặt.** Nghiệm thu `userVerdict` vẫn chỉ người gửi đặt được. Mỗi lần nghiệm thu, dù "đúng ý" hay "chưa đúng", giờ đều ghi một sự kiện `verdict` riêng (trước đây "đúng ý" không để lại sự kiện nào).
4. **Đồng ý và quyền từ chối.** Widget hiện một dòng thông báo kèm liên kết tới điều khoản nghiên cứu và nút **Không tham gia**. Người đã từ chối không bị phân nhánh nữa (họ nhận hành vi đối chứng) và **toàn bộ** góp ý của họ bị loại khỏi tệp xuất. Góp ý của họ vẫn được xử lý như thường.
5. **Người gửi không biết mình ở nhánh nào.** Các trường `research`, `aiModelRun`, `agentVersion`, `promptHash` không trả cho người gửi thường. Cấu hình công khai chỉ có `consentVersion` và `noticeUrl`.
6. **Ghi nghiên cứu hỏng không làm hỏng sản phẩm.** Lỗi khi ghi dữ liệu nghiên cứu bị nuốt, việc gửi và xử lý góp ý vẫn chạy bình thường.

## 2. Cấu hình (chỉ quản trị toàn hub)

`PUT /api/admin/projects/{slug}/research` với thân `{ "research": { … } }` (hoặc `null` để tắt):

```json
{
  "enabled": true,
  "consentVersion": "fh-research-v1",
  "noticeUrl": "https://limio.vn/dieu-khoan#nghien-cuu",
  "excludeRoles": ["hoc_sinh"],
  "experiments": [
    { "key": "clarify-v1", "arms": ["act_now", "ask_first"], "unit": "feedback", "kinds": ["function", "bug"],
      "salt": "<≥16 ký tự ngẫu nhiên>", "startAt": "2027-01-04T00:00:00+07:00", "endAt": "2027-05-15T00:00:00+07:00" },
    { "key": "explain-v1", "arms": ["standard", "structured"], "unit": "feedback",
      "salt": "<≥16 ký tự ngẫu nhiên khác>", "startAt": "2027-01-04T00:00:00+07:00", "endAt": "2027-05-15T00:00:00+07:00" }
  ]
}
```

- `arms[0]` là **đối chứng**, tức hành vi hiện có. `weights` là tuỳ chọn; không khai thì chia đều.
- `unit`: `feedback` nghĩa là mỗi góp ý bốc thăm riêng; `reporter` nghĩa là cùng một người luôn ở cùng một nhánh. Góp ý ẩn danh không vào thí nghiệm có `unit` là `reporter`.
- `kinds`: không khai thì áp cho mọi `kind` trừ `question`.
- Thí nghiệm khai sai (mã không hợp lệ, chỉ có 1 nhánh, muối ngắn…) làm lệnh `PUT` trả lỗi 400.
- **Không sửa một thí nghiệm đang chạy.** Muốn đổi thiết kế thì thêm thí nghiệm có mã mới (`clarify-v2`) và đặt `endAt` cho thí nghiệm cũ.

## 3. Hai thí nghiệm mặc định (chính sách của worker)

Chính sách nằm ở `worker/research.mjs` (`DEFAULT_POLICIES`). Có thể ghi đè bằng `research.policies` trong cấu hình worker. Đoạn chính sách được chèn vào `{{experimentPolicy}}` của prompt; prompt riêng không có placeholder này thì đoạn đó được nối vào cuối.

| Thí nghiệm | Nhánh | Can thiệp | Thực nhận (`how`, do worker quan sát) |
|---|---|---|---|
| `clarify-v1` | `act_now` (đối chứng) | prompt như cũ: rõ thì làm, mơ hồ thì hỏi | `code_without_asking`: lượt đầu có commit |
| | `ask_first` | lượt đầu **không sửa mã**: nói lại cách hiểu, nêu kế hoạch, hỏi đúng một câu xác nhận, rồi chờ | `asked_before_code`: lượt đầu kết thúc ở `awaiting_user`, không commit, có tin chat của AI |
| | | | `no_action`: lượt đầu từ chối, lỗi, hoặc xong mà không sửa |
| `explain-v1` | `standard` (đối chứng) | agent tự báo kết quả như cũ | `standard_sent` |
| | `structured` | tin báo kết quả có đủ 4 dòng: **Đã đổi: / Ở đâu: / Cách kiểm tra: / Chưa làm:** | `structured_sent`: có ít nhất một tin chứa ≥ 3 nhãn trên |

`received` của `explain-v1` chỉ được ghi khi thay đổi **thật sự được giao** (báo `done`). Dựng thử, kiểm chứng hoặc triển khai hỏng thì người gửi không nhận được lời giải thích nào. Việc người gửi **mở xem** luồng được ghi thành sự kiện `exposure` (widget gọi `POST /api/v1/feedback/{id}/seen`).

## 3b. Hai điều kiện bắt buộc trước khi chạy thí nghiệm

- **Worker phải đặt `branchRelease: "hold"`** khi giao kiểu `branch`. Theo mặc định cũ (`done`), worker đặt `done` ngay khi thay đổi mới nằm ở nhánh chờ duyệt, nên widget hỏi người gửi "đã lên hệ thống, có đúng ý không?" quá sớm và kết cục chính bị sai. Với `hold`, góp ý ở trạng thái `deploying` ("chờ phát hành", không quay lại hàng đợi). Người phụ trách merge, triển khai, rồi tự đặt `done` (trên bảng điều khiển, hoặc `hub_set_status` qua MCP). Chỉ lúc đó mới ghi `liveAt` và widget mới mời nghiệm thu. Tệp xuất có `first_deploying_at` và `min_to_first_deploying` để tách thời gian AI làm khỏi thời gian chờ phát hành.
- **Khi Claude làm tay qua MCP**, `hub_get_feedback` hiện "Cách làm riêng cho góp ý này" theo nhánh, nên can thiệp vẫn tới được người làm. Tuy vậy, chỉ worker quan sát được điều kiện thực nhận (`received`). Cột `handled_by` (`worker` / `manual` / `mixed`) cho phép phân tích chính chỉ dùng các góp ý do worker xử lý.

## 4. Những gì được ghi

| Nơi | Trường / sự kiện | Ý nghĩa |
|---|---|---|
| `Feedback.research` | `consentVersion`, `excluded`, `assigned`, `received{arm,how,at}` | Điều khoản đang áp dụng, lý do bị loại (`opted_out` / `excluded_role` / `anonymous`), nhánh được phân, điều kiện thực nhận |
| `Feedback.aiModelRun` | | Mô hình **thật** của lượt gần nhất, đọc từ `modelUsage` trong đầu ra JSON của `claude -p`. Khác `aiModel` là mô hình được yêu cầu |
| `Feedback.agentVersion`, `promptHash` | | Phiên bản CLI của agent; băm của mẫu prompt cộng chính sách |
| `Event assigned` | `{consentVersion, assigned, excluded}` | Lúc phân nhánh |
| `Event run` | `{models[], agentVersion, promptHash, durationMs, numTurns, inputTokens, outputTokens, cacheReadTokens, costUsd, exit, committed, policy}` | Mỗi lượt chạy agent. Không lưu nội dung prompt hay kết quả |
| `Event received` | `{key, arm, how, assigned}` | Lần thực nhận đầu tiên của từng thí nghiệm |
| `Event exposure` | `{status, lastMessageId}` | Người gửi mở xem luồng. Chỉ ghi khi trạng thái hoặc tin nhắn mới nhất đã đổi |
| `Event verdict` | `{verdict, fromStatus}` | Mỗi lần nghiệm thu |
| `Event status` | (có sẵn) | Mốc thời gian của **từng** trạng thái, kể cả khi góp ý bị mở lại nhiều lần |
| `ResearchOptOut` | `projectId, reporterId` | Người đã từ chối |

## 5. Xuất dữ liệu

`GET /api/admin/research/export?project=<slug>&format=csv|json&from=&to=&all=1` (chỉ quản trị toàn hub) trả **một dòng cho mỗi góp ý**. Tệp xuất **không có** tiêu đề, nội dung, tên hay email. Người gửi được thay bằng bí danh `HMAC(AUTH_SECRET, projectId ‖ reporterId)`, 16 ký tự hex. Các cột:

`feedback_id, reporter, reporter_role, kind, source, scope, ref_density, consent_version, excluded, assigned, received, status_now, created_at, first_picked_at, first_awaiting_at, first_done_at, last_done_at, min_to_first_pick, min_to_first_done, clarify_rounds, reopens, rolled_back, verify_result, scope_violation, first_verdict, first_verdict_at, last_verdict, min_done_to_first_verdict, viewed_after_done, agent_runs, cost_usd, model_requested, model_run, models_all_runs, agent_version, prompt_hash, msgs_user, msgs_ai_chat`.

Những dòng bị loại khỏi tệp xuất:
- người đã từ chối;
- vai trò thuộc `excludeRoles`;
- góp ý có `source` là `import` hoặc `system`;
- góp ý tạo trước khi bật nghiên cứu, trừ khi thêm `all=1`.

## 6. Kiểm thử

```bash
npm run test:unit                                   # logic thuần (hub + worker), không cần DB
DATABASE_URL=…/fh_research_it npx prisma migrate deploy
DATABASE_URL=…/fh_research_it npx tsx scripts/research-it.ts   # tích hợp: gọi thẳng route trên CSDL THỬ
```
