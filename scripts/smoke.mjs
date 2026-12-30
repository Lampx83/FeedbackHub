#!/usr/bin/env node
/**
 * Kiểm thử đầu-cuối trên một hub đang chạy: toàn bộ vòng đời của một góp ý, phân quyền, claim nguyên tử,
 * webhook có chữ ký, chế độ thu nhận. Tạo một dự án tạm rồi xoá ở cuối.
 *   HUB=http://localhost:3100 HUB_ADMIN_EMAIL=… HUB_ADMIN_PASSWORD=… npm run smoke
 * Hub trong Docker: thêm SMOKE_HOOK_HOST=host.docker.internal
 */
import { createHmac } from "node:crypto";
import http from "node:http";
import { SignJWT } from "jose";

const HUB = process.env.HUB || "http://localhost:3100";
const EMAIL = process.env.HUB_ADMIN_EMAIL || "admin@example.com";
const PASS = process.env.HUB_ADMIN_PASSWORD || "admin123";
const slug = `smoke-${Date.now().toString(36)}`;
let passed = 0;
const failures = [];
const ok = (cond, name, extra = "") => {
  if (cond) passed++;
  else failures.push(`${name} ${extra}`);
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : " " + extra}`);
};

async function call(method, path, { token, key, body, cookie, headers = {} } = {}) {
  const res = await fetch(HUB + path, {
    method,
    headers: {
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, res };
}

const msgsOf0 = async (fid) => (await call("GET", `/api/v1/machine/feedback/${fid}`, { key: opKey })).data.feedback.messages;
let opKey;
const mint = async (secret, uid, name, role, ttl = "10m") =>
  new SignJWT({ prj: slug, uid, name, role })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("feedback-hub")
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(new TextEncoder().encode(secret));

// ── webhook receiver ─────────────────────────────────────────────────────────
const hooks = [];
let secret;
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    const sig = req.headers["x-hub-signature"];
    const want = "sha256=" + createHmac("sha256", secret || "").update(b).digest("hex");
    hooks.push({ event: req.headers["x-hub-event"], valid: sig === want, body: JSON.parse(b) });
    res.end("ok");
  });
});
// Hub chạy trong Docker không gọi được 127.0.0.1 của máy bạn: đặt SMOKE_HOOK_HOST=host.docker.internal.
const hookHost = process.env.SMOKE_HOOK_HOST || "127.0.0.1";
await new Promise((r) => server.listen(0, process.env.SMOKE_HOOK_HOST ? "0.0.0.0" : "127.0.0.1", r));
const hookUrl = `http://${hookHost}:${server.address().port}/hook`;

try {
  // ── quản trị: đăng nhập, tạo dự án ─────────────────────────────────────────
  const login = await call("POST", "/api/admin/login", { body: { email: EMAIL, password: PASS } });
  ok(login.status === 200, "đăng nhập quản trị", JSON.stringify(login.data));
  const cookie = login.res.headers.get("set-cookie")?.split(";")[0];
  const bad = await call("POST", "/api/admin/login", { body: { email: EMAIL, password: "sai-mat-khau" } });
  ok(bad.status === 401, "sai mật khẩu bị từ chối");
  // Đăng nhập Google: token rác không bao giờ vào được (404 nếu hub chưa bật, 401 nếu đã bật); không đặt cookie phiên.
  const gbad = await call("POST", "/api/admin/google", { body: { credential: "x".repeat(40) } });
  ok((gbad.status === 404 || gbad.status === 401) && !gbad.res.headers.get("set-cookie"), "đăng nhập Google: token sai bị từ chối, không cấp phiên", String(gbad.status));

  const created = await call("POST", "/api/admin/projects", {
    cookie,
    body: { slug, name: "Smoke test", allowedOrigins: ["http://app.test"], submitRoles: ["ADMIN", "STAFF"], adminRoles: ["ADMIN"] },
  });
  ok(created.status === 200 && created.data.signingSecret, "tạo dự án", JSON.stringify(created.data));
  secret = created.data.signingSecret;
  const patched = await call("PATCH", `/api/admin/projects/${slug}`, {
    cookie,
    body: {
      mode: "execute",
      webhookUrl: hookUrl,
      features: { models: [{ id: "claude-sonnet-5", label: "Sonnet 5" }], planApproval: true },
      theme: { primary: "#1d4ed8", primaryText: "#ffffff", position: "bottom-right", label: "Góp ý" },
    },
  });
  ok(patched.status === 200, "cấu hình dự án (execute, webhook, theme)", JSON.stringify(patched.data));
  const badTheme = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { theme: { primary: "url(javascript:alert(1))" } } });
  ok(badTheme.status === 400, "theme chứa giá trị nguy hiểm bị từ chối");

  const cfg = await call("GET", `/api/v1/config?project=${slug}`);
  ok(cfg.status === 200 && cfg.data.theme.primary === "#1d4ed8" && !JSON.stringify(cfg.data).includes(secret), "cấu hình công khai, không lộ khoá");

  const wk = await call("POST", `/api/admin/projects/${slug}/keys`, { cookie, body: { label: "worker-smoke" } });
  const op = await call("POST", "/api/admin/keys", { cookie, body: { label: "operator-smoke" } });
  opKey = op.data.key;
  ok(wk.data.key?.startsWith("fhk_w_") && op.data.key?.startsWith("fhk_o_"), "cấp khoá worker và operator");

  // ── người dùng cuối ───────────────────────────────────────────────────────
  const staff = await mint(secret, "u-staff", "Nguyễn Văn A", "STAFF");
  const admin = await mint(secret, "u-admin", "Trần Thị B", "ADMIN");
  const guest = await mint(secret, "u-guest", "Khách", "GUEST");
  const forged = await mint("khoa-gia-khoa-gia-khoa-gia-1234", "u-x", "X", "ADMIN");

  // Dấu hiệu tích hợp: chỉ token đã qua kiểm chữ ký mới đánh dấu "đã tích hợp"; token giả thì không.
  const before = (await call("GET", "/api/admin/projects", { cookie })).data.projects?.find((p) => p.slug === slug);
  ok(before && before.widgetSeenAt === null, "dự án mới chưa có dấu hiệu tích hợp");
  await call("GET", "/api/v1/feedback", { token: staff, headers: { Origin: "https://app.smoke.test" } });
  await new Promise((r) => setTimeout(r, 400));
  const after = (await call("GET", "/api/admin/projects", { cookie })).data.projects?.find((p) => p.slug === slug);
  ok(after && after.widgetSeenAt && after.widgetOrigin === "https://app.smoke.test", "token hợp lệ đánh dấu đã tích hợp kèm origin của ứng dụng");
  ok((await call("POST", "/api/v1/feedback", { token: forged, body: { title: "Token giả mạo" } })).status === 401, "token ký sai khoá bị từ chối");
  ok((await call("POST", "/api/v1/feedback", { token: guest, body: { title: "Vai trò không được phép" } })).status === 403, "vai trò ngoài submitRoles bị từ chối");
  const expired = await mint(secret, "u-staff", "A", "STAFF", "-5m");
  ok((await call("POST", "/api/v1/feedback", { token: expired, body: { title: "Token hết hạn" } })).status === 401, "token hết hạn bị từ chối");

  const body1 = {
    type: "content", title: "Câu 12 sai đáp án", body: 'Đáp án đúng là "Hà Nội", không phải "Huế".',
    pagePath: "/quiz/12", pageTarget: "main > h2 | Câu 12", contentRef: "question:12",
    suggestion: { before: "Huế", after: "Hà Nội" }, source: "widget", requirePlan: true, aiModel: "claude-sonnet-5",
  };
  const c1 = await call("POST", "/api/v1/feedback", { token: staff, body: body1 });
  ok(c1.status === 200 && c1.data.feedback.status === "pending" && c1.data.feedback.refDensity === 3, "gửi góp ý (refDensity=3)", JSON.stringify(c1.data));
  const id = c1.data.feedback?.id;
  ok(c1.data.feedback?.kind === "content", "loại riêng ánh xạ về kind chuẩn");
  ok((await call("POST", "/api/v1/feedback", { token: staff, body: { ...body1, aiModel: "gpt-9" } })).status === 400, "mô hình ngoài danh sách bị từ chối");
  const dup = await call("POST", "/api/v1/feedback", { token: staff, body: body1 });
  ok(dup.status === 409 && dup.data.duplicateOf?.id === id, "chặn gửi trùng, trả góp ý cũ");
  ok((await call("POST", "/api/v1/feedback", { token: staff, body: { ...body1, allowDuplicate: true } })).status === 200, "vẫn gửi bản mới khi chọn allowDuplicate");

  const fd = new FormData();
  fd.append("file", new File([Uint8Array.from([137, 80, 78, 71])], "anh.png", { type: "image/png" }));
  const up = await call("POST", `/api/v1/feedback/${id}/attachments`, { token: staff, body: fd });
  ok(up.status === 200, "đính kèm ảnh", JSON.stringify(up.data));
  const fdBad = new FormData();
  fdBad.append("file", new File(["x"], "virus.exe", { type: "application/x-msdownload" }));
  ok((await call("POST", `/api/v1/feedback/${id}/attachments`, { token: staff, body: fdBad })).status === 415, "loại tệp lạ bị từ chối");
  const dl = await call("GET", `/api/v1/attachments/${up.data.attachment.id}?t=${staff}`);
  ok(dl.status === 200, "tải tệp bằng ?t=token");
  const other = await mint(secret, "u-other", "Người khác", "STAFF");
  ok((await call("GET", `/api/v1/attachments/${up.data.attachment.id}?t=${other}`)).status === 403, "người khác không tải được tệp");

  const mine = await call("GET", "/api/v1/feedback", { token: staff });
  ok(mine.data.items.length === 2 && mine.data.isAdmin === false, "người gửi chỉ thấy của mình");
  ok((await call("GET", "/api/v1/feedback", { token: other })).data.items.length === 0, "người khác không thấy góp ý của A");
  ok((await call("GET", `/api/v1/feedback/${id}`, { token: other })).status === 403, "xem chi tiết góp ý của người khác bị chặn");
  const adm = await call("GET", "/api/v1/feedback", { token: admin });
  ok(adm.data.items.length === 2 && adm.data.isAdmin === true, "quản trị dự án thấy tất cả");

  // ── worker ────────────────────────────────────────────────────────────────
  const W = wk.data.key;
  const q1 = await call("GET", "/api/v1/machine/queue", { key: W });
  ok(q1.status === 200 && q1.data.project.mode === "execute" && q1.data.items.length === 2 && q1.data.items[0].id === id, "worker thấy hàng đợi, cũ trước");
  ok((await call("GET", "/api/v1/machine/queue", { token: staff })).status === 401, "token người dùng không dùng được ở API máy");
  const claim = await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W });
  ok(claim.status === 200, "worker nhận việc");
  ok((await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: op.data.key, headers: {} })).status === 409, "nhận lần hai bởi bên khác → 409 (claim nguyên tử)");
  ok((await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W })).data.resumed === true, "bên đang giữ gọi lại → làm tiếp");
  await call("POST", `/api/v1/machine/feedback/${id}/messages`, { key: W, body: { kind: "progress", body: "Đang tìm câu 12" } });

  // người gửi bấm Dừng khi đang làm → chỉ đặt cờ
  const stop = await call("PATCH", `/api/v1/feedback/${id}`, { token: staff, body: { stop: true } });
  ok(stop.status === 200, "người gửi bấm Dừng khi AI đang làm");
  const q2 = await call("GET", "/api/v1/machine/queue", { key: W });
  ok(q2.data.stopRequested.includes(id), "worker thấy cờ dừng");

  // worker hỏi lại (awaiting_user) → webhook, rồi người gửi trả lời → về hàng đợi
  const ask = await call("POST", `/api/v1/machine/feedback/${id}/transition`, {
    key: W, body: { to: "awaiting_user", note: "Cần biết đáp án đúng", message: { body: "Đáp án đúng là gì ạ?" }, fields: { clearStop: true } },
  });
  ok(ask.status === 200 && ask.data.feedback.status === "awaiting_user" && ask.data.feedback.stopRequestedAt === null, "worker hỏi lại, xoá cờ dừng");
  await new Promise((r) => setTimeout(r, 400));
  ok(hooks.some((h) => h.event === "feedback.reply" && h.valid && h.body.feedback.reporterId === "u-staff"), "webhook feedback.reply có chữ ký hợp lệ");
  ok(hooks.some((h) => h.event === "feedback.status" && h.valid && h.body.feedback.status === "awaiting_user"), "webhook feedback.status khi chờ người gửi");
  const sum = await call("GET", "/api/v1/feedback?summary=1", { token: staff });
  ok(sum.data.awaitingIds.includes(id), "summary báo góp ý đang chờ mình trả lời");
  const reply = await call("PATCH", `/api/v1/feedback/${id}`, { token: staff, body: { message: "Hà Nội" } });
  ok(reply.status === 200 && (await call("GET", `/api/v1/feedback/${id}`, { token: staff })).data.feedback.status === "pending", "trả lời lúc chờ → tự về hàng đợi");
  ok((await call("GET", `/api/v1/feedback/${id}`, { token: staff })).data.feedback.clarifyRounds === 1, "đếm một vòng hỏi lại");

  // hàng rào an toàn: worker báo lý do bị chặn → hub lưu, người gửi không thấy, nhận việc lại thì xoá
  await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W });
  const badGuard = await call("POST", `/api/v1/machine/feedback/${id}/transition`, { key: W, body: { to: "reviewing", fields: { guardrail: { kind: "khong-co", detail: "x" } } } });
  ok(badGuard.status === 400, "guardrail với loại lạ bị từ chối (400)");
  const g1 = await call("POST", `/api/v1/machine/feedback/${id}/transition`, { key: W, body: { to: "pending", fields: { guardrail: { kind: "scope", detail: "Đụng tệp ngoài vùng cho phép: secret/a.txt" } } } });
  ok(g1.status === 200 && g1.data.feedback.guardrailKind === "scope" && /secret\/a\.txt/.test(g1.data.feedback.guardrailDetail) && g1.data.feedback.guardrailAt, "worker ghi hàng rào đã chặn (kind + chi tiết + giờ)");
  const gStaff = await call("GET", `/api/v1/feedback/${id}`, { token: staff });
  ok(gStaff.status === 200 && !("guardrailKind" in gStaff.data.feedback) && !("guardrailDetail" in gStaff.data.feedback), "người gửi không thấy trường hàng rào (nội bộ)");
  await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W });
  const g2 = await call("GET", `/api/v1/machine/feedback/${id}?project=${slug}`, { key: op.data.key });
  ok(g2.data.feedback?.guardrailKind === null, "nhận việc lại → xoá hàng rào cũ", JSON.stringify(g2.data).slice(0, 120));

  // làm xong
  await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W });
  const done = await call("POST", `/api/v1/machine/feedback/${id}/transition`, {
    key: W, body: { to: "done", note: "Đã sửa đáp án", fields: { expectedString: "Hà Nội", addCostUsd: 0.5, addAgentRuns: 1, verifyResult: "pass" } },
  });
  ok(done.status === 200 && done.data.feedback.liveAt && done.data.feedback.costUsd === 0.5, "worker đánh dấu hoàn thành, ghi chi phí");
  const forgedVerdict = await call("POST", `/api/v1/machine/feedback/${id}/transition`, { key: W, body: { to: "done", fields: { userVerdict: "accepted" } } });
  ok(forgedVerdict.status === 200 && forgedVerdict.data.feedback.userVerdict === null, "máy không tự nghiệm thu thay người gửi");

  const verdict = await call("PATCH", `/api/v1/feedback/${id}`, { token: staff, body: { userVerdict: "rejected" } });
  ok(verdict.status === 200 && (await call("GET", `/api/v1/feedback/${id}`, { token: staff })).data.feedback.status === "pending", "nghiệm thu «chưa đúng» → mở lại");
  ok((await call("PATCH", `/api/v1/feedback/${id}`, { token: staff, body: { status: "done" } })).status === 403, "người gửi không tự đổi trạng thái");

  // ── thu nhận (collect) ────────────────────────────────────────────────────
  await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { mode: "collect" } });
  const q3 = await call("GET", "/api/v1/machine/queue", { key: W });
  ok(q3.data.items.length === 0 && q3.data.project.mode === "collect", "chế độ thu nhận: hàng đợi worker luôn rỗng");
  const list = await call("GET", `/api/v1/machine/feedback?project=${slug}&status=pending&kind=content`, { key: op.data.key });
  ok(list.data.items.length === 2, "operator vẫn lấy được góp ý để làm tay");
  const claimCollect = await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: W });
  ok(claimCollect.status === 409, "worker không nhận việc khi dự án ở chế độ thu nhận");
  const manual = await call("POST", `/api/v1/machine/feedback/${id}/claim`, { key: op.data.key });
  ok(manual.status === 200, "operator (Claude làm tay) nhận được việc");
  const ev = await call("GET", `/api/v1/machine/feedback/${id}?project=${slug}`, { key: op.data.key });
  ok(ev.data.feedback.events.some((e) => e.actor === "ai_manual"), "sự kiện ghi actor=ai_manual");

  // ── Hỏi đáp ───────────────────────────────────────────────────────────────
  const qa = await call("POST", "/api/v1/feedback", { token: staff, body: { kind: "question", title: "Nộp phiếu ở đâu?" } });
  const qq = await call("GET", "/api/v1/machine/queue?kind=question", { key: W });
  ok(qq.data.items.some((i) => i.id === qa.data.feedback.id), "hàng đợi Hỏi đáp tách riêng, không phụ thuộc chế độ");

  // ── cách ly giữa các dự án + thu hồi khoá ─────────────────────────────────
  const other2 = await call("POST", "/api/admin/projects", { cookie, body: { slug: slug + "-b", name: "Dự án B" } });
  const wkB = await call("POST", `/api/admin/projects/${slug}-b/keys`, { cookie, body: { label: "wb" } });
  const cross = await call("GET", `/api/v1/machine/feedback/${id}`, { key: wkB.data.key });
  ok(cross.status === 403, "khoá worker dự án B không đọc được góp ý dự án A", `(nhận ${cross.status}: ${JSON.stringify(cross.data).slice(0, 120)}; tạo B=${other2.status} ${other2.data?.error ?? ""}; khoá B=${wkB.status})`);
  await call("DELETE", `/api/admin/keys/${(await call("GET", `/api/admin/projects/${slug}`, { cookie })).data.project.keys.find((k) => k.label === "worker-smoke").id}`, { cookie });
  ok((await call("GET", "/api/v1/machine/queue", { key: W })).status === 401, "khoá bị thu hồi dùng không được nữa");
  await call("DELETE", `/api/admin/projects/${slug}-b`, { cookie, body: { confirm: slug + "-b" } });
  void other2;

  // ── nhập dữ liệu cũ ───────────────────────────────────────────────────────
  const now = new Date().toISOString();
  const imp = { items: [{ id: `legacy-${slug}`, kind: "function", type: "add", title: "Thêm nút xuất Excel", status: "done", reporterId: "u-staff", reporterName: "Nguyễn Văn A", createdAt: now, updatedAt: now, messages: [{ role: "ai", body: "Đã làm", createdAt: now }] }] };
  const i1 = await call("POST", `/api/v1/machine/import?project=${slug}`, { key: op.data.key, body: imp });
  const i2 = await call("POST", `/api/v1/machine/import?project=${slug}`, { key: op.data.key, body: imp });
  ok(i1.data.created === 1 && i2.data.skipped === 1, "nhập dữ liệu cũ, chạy lại không nhân đôi", JSON.stringify([i1.status, i1.data, i2.data]));

  // ── ảnh chụp trang: cấu hình + ngữ cảnh trang lưu cùng góp ý ───────────────────
  const cfg0 = await call("GET", `/api/v1/config?project=${slug}`);
  ok(cfg0.data.features?.screenshot === "optional", "cấu hình công khai có features.screenshot (mặc định optional)", JSON.stringify(cfg0.data.features));
  const badShot = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { screenshot: "luon-luon" } } });
  ok(badShot.status === 400, "screenshot sai giá trị → 400");
  const okShot = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { screenshot: "default" } } });
  ok(okShot.status === 200 && (await call("GET", `/api/v1/config?project=${slug}`)).data.features.screenshot === "default", "admin đặt screenshot=default → widget nhận được");

  // ── lối vào: góp ý khi bôi đen chữ, trang ẩn lối vào (cấu hình trên hub, ứng dụng chủ không viết mã) ──
  ok(cfg0.data.features?.textSelection === false && Array.isArray(cfg0.data.features?.hidePaths), "mặc định tắt góp ý khi bôi đen; có hidePaths");
  const badHide = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { hidePaths: ["thi khong co gach"] } } });
  ok(badHide.status === 400, "hidePaths không bắt đầu bằng “/” → 400");
  const badScope = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { selectionScope: "<script>" } } });
  ok(badScope.status === 400, "selectionScope có ngoặc nhọn → 400");
  const okEntry = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { textSelection: true, selectionScope: "#lesson-content", selectionRoles: ["INSTRUCTOR"], hidePaths: ["/thi", "/exam-take"] } } });
  const cfgE = (await call("GET", `/api/v1/config?project=${slug}`)).data.features;
  ok(okEntry.status === 200 && cfgE.textSelection === true && cfgE.selectionScope === "#lesson-content" && cfgE.selectionRoles.join() === "INSTRUCTOR" && cfgE.hidePaths.join() === "/thi,/exam-take" && cfgE.screenshot === "default", "bật bôi đen + vùng + trang ẩn → widget nhận được, không mất tính năng khác", JSON.stringify(cfgE));
  // ── cấu hình widget theo từng dự án: kiểu hiển thị, ô trong biểu mẫu, quy tắc theo trang ──
  {
    const set = (body) => call("PATCH", `/api/admin/projects/${slug}`, { cookie, body });
    const pub = async () => (await call("GET", `/api/v1/config?project=${slug}`)).data;
    const f0 = cfg0.data.features;
    ok(f0.typePicker === "select" && f0.titleField === true && f0.bodyField === "optional" && f0.history === "below" && f0.afterSend === "stay" && f0.devices === "all" && f0.pageRules.length === 0 && f0.visibleRoles.length === 0, "mặc định widget giữ nguyên như trước khi có tuỳ chọn", JSON.stringify(f0));
    ok((await set({ theme: { display: "toan-man-hinh" } })).status === 400, "kiểu hiển thị lạ → 400");
    ok((await set({ features: { typePicker: "radio" } })).status === 400, "cách chọn loại lạ → 400");
    ok((await set({ features: { showPaths: ["bai-hoc"] } })).status === 400, "showPaths thiếu “/” → 400");
    ok((await set({ features: { pageRules: [{ path: "/a", theme: { primary: "#000000" } }] } })).status === 400, "quy tắc trang chỉ ghi đè được khoá cho phép → 400");
    ok((await set({ features: { pageRules: [{ path: "/a" }, { path: "/a/" }] } })).status === 400, "hai quy tắc trùng đường dẫn → 400");
    const themeBefore = (await pub()).theme;
    const rules = [{ path: "/khoa/*/thi", hide: true }, { path: "/bai-hoc", theme: { launcher: "tab" }, features: { textSelection: true, intro: "Góp ý về bài học" } }];
    const good = await set({ theme: { display: "dialog", size: "lg", launcher: "pill", backdrop: "off", side: "left" }, features: { typePicker: "buttons", titleField: false, bodyField: "required", history: "tab", afterSend: "close", contactFields: "off", intro: "Xin chào", devices: "desktop", visibleRoles: ["STAFF"], showPaths: ["/bai-hoc"], showPath: false, pushPrompt: false, pageRules: rules } });
    const c = await pub();
    ok(good.status === 200 && c.theme.display === "dialog" && c.theme.launcher === "pill" && c.theme.side === "left" && c.features.typePicker === "buttons" && c.features.titleField === false && c.features.history === "tab" && c.features.intro === "Xin chào" && c.features.pageRules.length === 2 && c.features.pageRules[0].path === "/khoa/*/thi" && c.features.pageRules[0].hide === true && c.features.pageRules[1].theme.launcher === "tab" && c.features.pageRules[1].features.intro === "Góp ý về bài học", "đặt kiểu hiển thị, biểu mẫu, quy tắc trang → widget nhận đủ", JSON.stringify(c));
    ok(c.features.hidePaths.length === 2 && c.features.worker === undefined && c.features.followUp === undefined, "không mất cấu hình khác, không lộ cấu hình nội bộ");
    const frame = await fetch(`${HUB}/widget-preview.html`);
    const page = await fetch(`${HUB}/login`);
    // Trang trí ngày lễ: chỉ ở trang của hub, không đi theo widget nhúng ở ứng dụng khác.
    const deco = await fetch(`${HUB}/le-hoi.js`);
    const decoOwn = await fetch(`${HUB}/le-hoi-rieng.js`);
    const loginHtml = await page.clone().text();
    const widgetFiles = (await Promise.all(["/widget.js", "/widget-preview.html"].map(async (u) => (await fetch(HUB + u)).text()))).join("");
    ok([deco, decoOwn].every((r) => r.status === 200 && /javascript/.test(r.headers.get("content-type") || "")), "le-hoi.js và le-hoi-rieng.js tải được khi chưa đăng nhập", `${deco.status} ${decoOwn.status}`);
    ok(/<script[^>]+le-hoi\.js/.test(loginHtml) && !widgetFiles.includes("le-hoi"), "trang trí có ở trang của hub, không có trong widget nhúng");
    // Màu lễ phải gắn trong <head> bằng script đồng bộ (không nháy màu gốc), và không đi theo widget.
    const head = loginHtml.slice(0, loginHtml.indexOf("</head>"));
    ok(head.includes('setAttribute("data-mua"') && !widgetFiles.includes("data-mua") && !/[{,]\s*trang:/.test(await decoOwn.clone().text()), "màu ngày lễ gắn trong <head> trước lần vẽ đầu, không có trong widget nhúng");
    // Bật Google thì HTML từ máy chủ đã chừa chỗ cho nút (khung đăng nhập không xê dịch); chưa bật thì không có gì.
    ok(loginHtml.includes("hoặc dùng email và mật khẩu") === (gbad.status === 401) && !loginHtml.includes("accounts.google.com/gsi"), "trang đăng nhập giữ sẵn chỗ cho nút Google ngay từ máy chủ");
    ok(frame.status === 200 && frame.headers.get("x-frame-options") === "SAMEORIGIN" && frame.headers.get("content-security-policy") === "frame-ancestors 'self'" && page.headers.get("x-frame-options") === "DENY", "chỉ trang xem trước widget được nhúng khung, và chỉ cùng nguồn");
    await set({ theme: themeBefore, features: { typePicker: "select", titleField: true, bodyField: "optional", history: "below", afterSend: "stay", contactFields: "optional", intro: "", devices: "all", visibleRoles: [], showPaths: [], showPath: true, pushPrompt: true, pageRules: [] } });
  }
  const ctxFb = await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Số liệu sai ở bảng điểm", scope: "page", source: "widget", pagePath: "/learn/abc/lessons/9?tab=diem", pageUrl: "https://app.example.com/learn/abc/lessons/9?tab=diem", contentRef: "lesson:9", extra: { pageTitle: "Bài 9", viewport: "390x800", course: "abc" } } });
  const ctxGet = await call("GET", `/api/v1/feedback/${ctxFb.data.feedback?.id}`, { token: staff });
  const cf = ctxGet.data.feedback ?? {};
  ok(cf.pageUrl?.includes("tab=diem") && cf.contentRef === "lesson:9" && cf.extra?.pageTitle === "Bài 9" && cf.extra?.course === "abc", "góp ý lưu đủ url đầy đủ, contentRef và extra", JSON.stringify(cf.extra));
  const shotUp = new FormData();
  shotUp.append("file", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "trang-chup.png");
  const shotRes = await call("POST", `/api/v1/feedback/${ctxFb.data.feedback?.id}/attachments`, { token: staff, body: shotUp });
  ok(shotRes.status === 200 || shotRes.status === 201, "tải lên trang-chup.png được chấp nhận", JSON.stringify(shotRes.data));

  // ── loại góp ý giới hạn theo vai trò (types[].roles): kiểm ở API, không chỉ ẩn ở widget ──
  const curTypes = (await call("GET", `/api/v1/config?project=${slug}`)).data.types;
  const withRoles = await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { types: [...curTypes, { id: "cai-tien", label: "Yêu cầu cải tiến", kind: "function", roles: ["ADMIN"] }] } });
  ok(withRoles.status === 200 && (await call("GET", `/api/v1/config?project=${slug}`)).data.types.find((t) => t.id === "cai-tien")?.roles?.join() === "ADMIN", "loại có roles lưu và hiện ở cấu hình công khai");
  ok((await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Nhân viên gửi loại chỉ dành cho ADMIN", type: "cai-tien" } })).status === 403, "vai trò ngoài roles của loại bị từ chối (403)");
  ok((await call("POST", "/api/v1/feedback", { token: admin, body: { title: "Quản trị gửi loại chỉ dành cho ADMIN", type: "cai-tien" } })).status === 200, "vai trò trong roles gửi được loại đó");
  ok((await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Nhân viên gửi loại thường", type: curTypes[0].id } })).status === 200, "loại không giới hạn vẫn gửi được bình thường")

  // ── khoá chỉ đọc theo dự án (reader): đọc được dự án mình, KHÔNG ghi được, KHÔNG thấy dự án khác ──
  const rk = await call("POST", `/api/admin/projects/${slug}/keys`, { cookie, body: { label: "reader-smoke", scope: "reader" } });
  ok(rk.data.key?.startsWith("fhk_r_"), "cấp khoá chỉ đọc (fhk_r_)");
  const R = rk.data.key;
  const rid = ctxFb.data.feedback?.id;
  const rGet = await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R });
  ok(rGet.status === 200 && rGet.data.feedback?.id === rid, "khoá chỉ đọc đọc được chi tiết góp ý của dự án mình");
  ok((await call("GET", "/api/v1/machine/feedback", { key: R })).status === 200, "khoá chỉ đọc liệt kê được góp ý");
  const rProj = await call("GET", "/api/v1/machine/projects", { key: R });
  ok(rProj.status === 200 && rProj.data.projects.length === 1 && rProj.data.projects[0].slug === slug, "khoá chỉ đọc chỉ thấy đúng một dự án", JSON.stringify(rProj.data).slice(0, 200));
  ok((await call("GET", "/api/v1/machine/queue?project=khong-phai-du-an-nay", { key: R })).status === 403, "khoá chỉ đọc không chọn được dự án khác");
  ok((await call("POST", `/api/v1/machine/feedback/${rid}/claim`, { key: R })).status === 403, "khoá chỉ đọc không nhận việc (403)");
  ok((await call("POST", `/api/v1/machine/feedback/${rid}/messages`, { key: R, body: { body: "thử ghi" } })).status === 403, "khoá chỉ đọc không nhắn tin (403)");
  ok((await call("POST", `/api/v1/machine/feedback/${rid}/transition`, { key: R, body: { to: "done" } })).status === 403, "khoá chỉ đọc không đổi trạng thái (403)");
  ok((await call("POST", `/api/v1/machine/import?project=${slug}`, { key: R, body: { items: [] } })).status === 403, "khoá chỉ đọc không nhập dữ liệu (403)")

  // ── tài khoản & vai trò theo dự án: người thường chỉ thấy/làm trong dự án được gán ──
  const tag = Date.now().toString(36);
  const slugB = `${slug}-b`;
  const PW = "Smoke-pass-12345";
  const ipH = () => ({ "x-forwarded-for": `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  const loginAs = async (email, password) => {
    const r = await call("POST", "/api/admin/login", { body: { email, password }, headers: ipH() });
    return { status: r.status, cookie: r.res.headers.get("set-cookie")?.split(";")[0], data: r.data };
  };
  ok((await call("POST", "/api/admin/projects", { cookie, body: { slug: slugB, name: "Smoke B" } })).status === 200, "tạo dự án B để thử cô lập");
  const mk = (email, name, memberships, extra = {}) => call("POST", "/api/admin/users", { cookie, body: { email, name, password: PW, memberships, ...extra } });
  const mgrEmail = `smoke-mgr-${tag}@example.com`, viewEmail = `smoke-view-${tag}@example.com`, otherEmail = `smoke-other-${tag}@example.com`;
  const mgrC = await mk(mgrEmail, "Quản trị dự án", [{ slug, role: "manager" }]);
  ok(mgrC.status === 201 && mgrC.data.user?.superAdmin === false && !JSON.stringify(mgrC.data).includes("passwordHash"), "tạo tài khoản thường (không phải quản trị toàn hub, không lộ băm)", JSON.stringify(mgrC.data).slice(0, 160));
  ok((await mk(mgrEmail, "Trùng", [])).status === 409, "email trùng bị từ chối (409)");
  ok((await call("POST", "/api/admin/users", { cookie, body: { email: `smoke-short-${tag}@example.com`, name: "Ngắn", password: "short" } })).status === 400, "mật khẩu ngắn bị từ chối (400)");
  ok((await mk(`smoke-bad-${tag}@example.com`, "Sai dự án", [{ slug: "khong-co-du-an", role: "viewer" }])).status === 400, "gán dự án không tồn tại bị từ chối (400)");
  const viewC = await mk(viewEmail, "Chỉ xem", [{ slug, role: "viewer" }]);
  const othC = await mk(otherEmail, "Quản trị dự án B", [{ slug: slugB, role: "manager" }]);
  ok(viewC.status === 201 && othC.status === 201, "tạo tài khoản chỉ xem và tài khoản dự án khác");

  const M = await loginAs(mgrEmail, PW), V = await loginAs(viewEmail, PW), O = await loginAs(otherEmail, PW);
  ok(M.status === 200 && V.status === 200 && O.status === 200, "tài khoản thường đăng nhập được");
  ok((await call("GET", "/api/admin/me", { cookie: M.cookie })).data.superAdmin === false, "/me báo không phải quản trị toàn hub");
  const mProjects = await call("GET", "/api/admin/projects", { cookie: M.cookie });
  ok(JSON.stringify(mProjects.data.projects.map((p) => p.slug)) === JSON.stringify([slug]) && mProjects.data.projects[0].myRole === "manager", "danh sách dự án chỉ gồm dự án được gán", JSON.stringify(mProjects.data).slice(0, 200));
  ok((await call("GET", `/api/admin/projects/${slug}`, { cookie: M.cookie })).status === 200, "quản trị dự án mở được dự án của mình");
  ok((await call("GET", `/api/admin/projects/${slugB}`, { cookie: M.cookie })).status === 404, "dự án không được gán trả 404 (không lộ sự tồn tại)");
  const mReq = await call("POST", "/api/admin/feedback", { cookie: M.cookie, body: { project: slug, title: `BA là quản trị dự án ${tag}`, desired: "Hành vi mong muốn đủ dài", criteria: "Tiêu chí kiểm được" } });
  ok(mReq.status === 200, "quản trị dự án (được gán) tạo được yêu cầu", JSON.stringify(mReq.data));
  ok((await call("PATCH", `/api/admin/projects/${slugB}`, { cookie: M.cookie, body: { name: "Chiếm quyền" } })).status === 404, "không sửa được dự án không được gán");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: M.cookie, body: { name: "Smoke đổi tên" } })).status === 200, "quản trị dự án sửa được cài đặt dự án mình");
  ok((await call("GET", `/api/admin/projects/${slug}/secret`, { cookie: M.cookie })).status === 200, "quản trị dự án xem được khoá ký của dự án mình");
  ok((await call("GET", `/api/admin/projects/${slugB}/secret`, { cookie: M.cookie })).status === 404, "không xem được khoá ký dự án khác");
  ok((await call("POST", "/api/admin/projects", { cookie: M.cookie, body: { slug: `x-${tag}`, name: "Tạo lậu" } })).status === 403, "người thường không tạo được dự án (403)");
  ok((await call("DELETE", `/api/admin/projects/${slug}`, { cookie: M.cookie, body: { confirm: slug } })).status === 403, "quản trị dự án không xoá được dự án (403)");
  ok((await call("GET", "/api/admin/keys", { cookie: M.cookie })).status === 403, "người thường không thấy khoá operator (403)");
  ok((await call("POST", "/api/admin/keys", { cookie: M.cookie, body: { label: "lau-operator" } })).status === 403, "người thường không cấp khoá operator (403)");
  ok((await call("GET", "/api/admin/users", { cookie: M.cookie })).status === 403, "người thường không xem danh sách tài khoản (403)");
  ok((await call("PATCH", `/api/admin/users/${mgrC.data.user.id}`, { cookie: M.cookie, body: { superAdmin: true } })).status === 403, "không tự nâng mình thành quản trị toàn hub (403)");

  const mList = await call("GET", "/api/admin/feedback", { cookie: M.cookie });
  ok(mList.status === 200 && mList.data.items.length > 0 && mList.data.items.every((i) => i.project.slug === slug), "bảng góp ý chỉ chứa dự án được gán");
  ok((await call("GET", `/api/admin/feedback?project=${slugB}`, { cookie: M.cookie })).data.items.length === 0, "lọc theo dự án không được gán trả rỗng");
  ok((await call("GET", `/api/admin/feedback/${rid}`, { cookie: O.cookie })).status === 404, "quản trị dự án B không đọc được góp ý của dự án khác (404)");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: O.cookie, body: { message: "chen ngang" } })).status === 404, "quản trị dự án B không trả lời góp ý dự án khác");
  const mDetail = await call("GET", `/api/admin/feedback/${rid}`, { cookie: M.cookie });
  ok(mDetail.status === 200 && mDetail.data.canManage === true, "quản trị dự án đọc được góp ý + canManage");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: M.cookie, body: { message: "Đã ghi nhận (smoke)" } })).status === 200, "quản trị dự án trả lời được góp ý");

  const keysNow = (await call("GET", `/api/admin/projects/${slug}`, { cookie })).data.project.keys;
  const rkId = keysNow.find((k) => k.label === "reader-smoke")?.id;
  ok(rkId && (await call("DELETE", `/api/admin/keys/${rkId}`, { cookie: O.cookie })).status === 404, "không thu hồi được khoá của dự án khác (404)");

  const vDetail = await call("GET", `/api/admin/feedback/${rid}`, { cookie: V.cookie });
  ok(vDetail.status === 200 && vDetail.data.canManage === false, "người chỉ xem đọc được góp ý, canManage=false");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: V.cookie, body: { message: "viet bay" } })).status === 403, "người chỉ xem không trả lời được (403)");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: V.cookie, body: { status: "done" } })).status === 403, "người chỉ xem không đổi trạng thái (403)");
  const vProj = await call("GET", `/api/admin/projects/${slug}`, { cookie: V.cookie });
  ok(vProj.status === 200 && vProj.data.project.keys.length === 0, "người chỉ xem không thấy danh sách khoá");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: V.cookie, body: { name: "Viết bậy" } })).status === 403, "người chỉ xem không sửa được cài đặt (403)");
  ok((await call("GET", `/api/admin/projects/${slug}/secret`, { cookie: V.cookie })).status === 403, "người chỉ xem không xem được khoá ký (403)");
  ok((await call("POST", `/api/admin/projects/${slug}/keys`, { cookie: V.cookie, body: { label: "lau-key", scope: "reader" } })).status === 403, "người chỉ xem không cấp khoá (403)");

  // Khoá / mở khoá / đặt lại mật khẩu
  const mid = mgrC.data.user.id;
  ok((await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { disabled: true } })).status === 200, "khoá tài khoản");
  ok((await call("GET", "/api/admin/me", { cookie: M.cookie })).status === 401, "phiên đang mở của tài khoản bị khoá mất hiệu lực ngay");
  ok((await loginAs(mgrEmail, PW)).status === 403, "tài khoản bị khoá không đăng nhập được (403)");
  ok((await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { disabled: false } })).status === 200 && (await loginAs(mgrEmail, PW)).status === 200, "mở khoá thì đăng nhập lại được");
  const NEWPW = "Smoke-reset-67890";
  ok((await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { password: NEWPW } })).status === 200, "quản trị đặt lại mật khẩu");
  ok((await loginAs(mgrEmail, PW)).status === 401 && (await loginAs(mgrEmail, NEWPW)).status === 200, "mật khẩu cũ hết dùng, mật khẩu mới đăng nhập được");
  ok((await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { password: "short" } })).status === 400, "đặt lại mật khẩu quá ngắn bị từ chối");
  const M2 = await loginAs(mgrEmail, NEWPW);

  // Tự đổi mật khẩu
  ok((await call("POST", "/api/admin/me/password", { cookie: M2.cookie, body: { current: "sai-mat-khau-hien-tai", next: "Smoke-self-24680" } })).status === 400, "đổi mật khẩu sai mật khẩu hiện tại bị từ chối");
  ok((await call("POST", "/api/admin/me/password", { cookie: M2.cookie, body: { current: NEWPW, next: "ngan" } })).status === 400, "mật khẩu mới quá ngắn bị từ chối");
  const SELFPW = "Smoke-self-24680";
  const chg = await call("POST", "/api/admin/me/password", { cookie: M2.cookie, body: { current: NEWPW, next: SELFPW } });
  const M3 = chg.res.headers.get("set-cookie")?.split(";")[0];
  ok(chg.status === 200 && M3, "tự đổi mật khẩu thành công và được cấp phiên mới");
  ok((await call("GET", "/api/admin/me", { cookie: M3 })).status === 200, "phiên mới sau khi đổi mật khẩu dùng được");
  ok((await loginAs(mgrEmail, NEWPW)).status === 401 && (await loginAs(mgrEmail, SELFPW)).status === 200, "đổi xong chỉ còn mật khẩu mới");

  // Thay danh sách dự án được gán, nâng/hạ quyền, bảo vệ quản trị cuối cùng
  ok((await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { memberships: [{ slug: slugB, role: "viewer" }] } })).status === 200, "thay danh sách dự án được gán");
  ok((await call("GET", `/api/admin/projects/${slug}`, { cookie: M3 })).status === 404, "gỡ gán thì mất quyền ngay (không cần đăng nhập lại)");
  const meSuper = (await call("GET", "/api/admin/users", { cookie })).data;
  ok((await call("PATCH", `/api/admin/users/${meSuper.selfId}`, { cookie, body: { superAdmin: false } })).status === 400, "không tự hạ quyền chính mình");
  ok((await call("PATCH", `/api/admin/users/${meSuper.selfId}`, { cookie, body: { disabled: true } })).status === 400, "không tự khoá chính mình");
  ok((await call("DELETE", `/api/admin/users/${meSuper.selfId}`, { cookie })).status === 400, "không tự xoá chính mình");
  ok((await call("PATCH", `/api/admin/users/${meSuper.selfId}`, { cookie, body: { password: "Smoke-own-pw-1234" } })).status === 400, "không đặt lại mật khẩu của chính mình qua trang quản lý");

  // ── cổng duyệt: khi bật, AI (reader/worker) chỉ thấy góp ý đã được con người duyệt ──
  const OPK = op.data.key;
  // Duyệt chỉ có ở dự án "Làm ngay" (đoạn trước đã chuyển dự án sang "Chỉ thu nhận").
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { mode: "execute", features: { requireApproval: true } } })).status === 200, "bật cổng duyệt cho dự án");
  const rList0 = await call("GET", "/api/v1/machine/feedback", { key: R });
  ok(rList0.status === 200 && rList0.data.items.length === 0, "cổng duyệt: khoá chỉ đọc không thấy góp ý chưa duyệt (danh sách)", JSON.stringify(rList0.data).slice(0, 120));
  ok((await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 403, "cổng duyệt: khoá chỉ đọc không mở được góp ý chưa duyệt theo mã (403)");
  ok((await call("GET", "/api/v1/machine/queue", { key: R })).data.items.length === 0, "cổng duyệt: hàng đợi không có góp ý chưa duyệt");
  const W2 = (await call("POST", `/api/admin/projects/${slug}/keys`, { cookie, body: { label: "worker-smoke-2" } })).data.key;
  const wClaim = await call("POST", `/api/v1/machine/feedback/${rid}/claim`, { key: W2 });
  ok(wClaim.status === 403, "cổng duyệt: worker không nhận được góp ý chưa duyệt (403)", `${wClaim.status} ${JSON.stringify(wClaim.data)}`);
  const opList = await call("GET", `/api/v1/machine/feedback?project=${slug}&approved=0`, { key: OPK });
  ok(opList.status === 200 && opList.data.items.some((i) => i.id === rid), "operator vẫn thấy góp ý chưa duyệt (lọc approved=0)");
  ok((await call("GET", `/api/v1/machine/feedback/${rid}`, { key: OPK })).status === 200, "operator mở được góp ý chưa duyệt");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: V.cookie, body: { approved: true } })).status === 403, "người chỉ xem không duyệt được (403)");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie: O.cookie, body: { approved: true } })).status === 404, "quản trị dự án khác không duyệt được góp ý này (404)");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie, body: { approved: true } })).status === 200, "quản trị duyệt góp ý");
  const apprDetail = await call("GET", `/api/admin/feedback/${rid}`, { cookie });
  ok(!!apprDetail.data.feedback.approvedAt && apprDetail.data.feedback.events.some((e) => e.kind === "approval" && e.detail?.approved === true), "duyệt được ghi vào nhật ký sự kiện");
  const rList1 = await call("GET", "/api/v1/machine/feedback", { key: R });
  ok(rList1.data.items.length === 1 && rList1.data.items[0].id === rid, "sau khi duyệt: khoá chỉ đọc thấy đúng góp ý đã duyệt");
  ok((await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 200, "sau khi duyệt: mở được theo mã");
  ok((await call("GET", `/api/admin/feedback?project=${slug}&approval=approved`, { cookie })).data.items.every((i) => i.id === rid), "bảng quản trị lọc đã duyệt");
  ok((await call("GET", `/api/admin/feedback?project=${slug}&approval=pending`, { cookie })).data.items.every((i) => i.id !== rid), "bảng quản trị lọc chưa duyệt không có góp ý đã duyệt");
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { cookie, body: { approved: false } })).status === 200 && (await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 403, "bỏ duyệt thì AI lại không thấy");
  // Chuyển sang "Chỉ thu nhận": không còn Duyệt — cổng không chặn, không đặt được, không nằm trong hàng chờ duyệt.
  await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { mode: "collect" } });
  ok((await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 200, "chỉ thu nhận: cổng duyệt đã lưu không còn tác dụng");
  const noAppr = await call("PATCH", `/api/admin/feedback/${rid}`, { cookie, body: { approved: true } });
  ok(noAppr.status === 409, "chỉ thu nhận: không duyệt được (409)", `${noAppr.status}`);
  const noBulk = await call("POST", "/api/admin/feedback/bulk", { cookie, body: { ids: [rid], approved: true } });
  ok(noBulk.data.changed === 0 && /chỉ thu nhận/.test(noBulk.data.skipped?.[0]?.reason ?? ""), "chỉ thu nhận: duyệt hàng loạt bị bỏ qua", JSON.stringify(noBulk.data));
  ok(!(await call("GET", `/api/admin/inbox?project=${slug}`, { cookie })).data.items.some((i) => i.reason === "approval"), "chỉ thu nhận: hộp thư không có nhóm chờ duyệt");
  ok((await call("GET", `/api/admin/feedback?project=${slug}&approval=pending`, { cookie })).data.items.length === 0, "chỉ thu nhận: lọc chưa duyệt không trả góp ý nào");
  ok((await call("GET", `/api/v1/config?project=${slug}`)).data.features?.planApproval === false, "chỉ thu nhận: widget không hiện ô duyệt kế hoạch");
  await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { mode: "execute" } });
  ok((await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 403, "chuyển lại Làm ngay: cổng duyệt đã lưu có hiệu lực lại");

  // ── "Cần bạn quyết định" + duyệt hàng loạt + quy tắc tự duyệt (người quyết, máy không được) ──
  const inbox0 = await call("GET", `/api/admin/inbox?project=${slug}`, { cookie });
  const inboxHit = inbox0.data.items?.find((i) => i.id === rid);
  ok(inbox0.status === 200 && inboxHit?.reason === "approval" && inboxHit.manage === true && inbox0.data.counts.approval >= 1, "hộp thư quyết định: góp ý chưa duyệt hiện ở nhóm “chờ duyệt”", JSON.stringify(inbox0.data).slice(0, 160));
  const inboxV = await call("GET", `/api/admin/inbox?project=${slug}`, { cookie: V.cookie });
  ok(inboxV.data.items?.find((i) => i.id === rid)?.manage === false, "hộp thư: người chỉ xem thấy nhưng không có quyền xử lý (manage=false)");
  ok(!(await call("GET", "/api/admin/inbox", { cookie: O.cookie })).data.items.some((i) => i.id === rid), "hộp thư: quản trị dự án khác không thấy góp ý của dự án này");
  ok((await call("GET", "/api/admin/inbox")).status === 401, "hộp thư cần đăng nhập (401)");
  ok((await call("GET", "/api/admin/inbox", { key: W2 })).status === 401, "khoá máy không đọc được hộp thư (401)");
  ok((await call("POST", "/api/admin/feedback/bulk", { key: W2, body: { ids: [rid], approved: true } })).status === 401, "khoá máy không duyệt hàng loạt được (401)");
  const bulkV = await call("POST", "/api/admin/feedback/bulk", { cookie: V.cookie, body: { ids: [rid], approved: true } });
  ok(bulkV.status === 200 && bulkV.data.changed === 0 && bulkV.data.skipped[0]?.reason === "không đủ quyền", "duyệt hàng loạt: người chỉ xem bị bỏ qua, không duyệt được", JSON.stringify(bulkV.data));
  const bulkO = await call("POST", "/api/admin/feedback/bulk", { cookie: O.cookie, body: { ids: [rid], approved: true } });
  ok(bulkO.data.changed === 0, "duyệt hàng loạt: quản trị dự án khác không duyệt được");
  ok((await call("POST", "/api/admin/feedback/bulk", { cookie, body: { ids: [], approved: true } })).status === 400, "duyệt hàng loạt: danh sách rỗng bị từ chối (400)");
  // Tạo yêu cầu chỉnh sửa từ bảng quản trị (BA): cần quyền quản trị DỰ ÁN, tiêu chí chấp nhận bắt buộc, vẫn qua cổng duyệt.
  const reqBody = { project: slug, title: `Yêu cầu của BA ${tag}`, context: "Hiện chưa xuất được báo cáo", desired: "Có nút Xuất ra Excel ở trang báo cáo", criteria: "Bấm Xuất → tải về file .xlsx đủ cột A–F", priority: "high", pagePath: "/reports/weekly" };
  const baReq = await call("POST", "/api/admin/feedback", { cookie, body: reqBody });
  ok(baReq.status === 200 && baReq.data.feedback?.priority === "high", "BA tạo yêu cầu từ bảng quản trị", JSON.stringify(baReq.data));
  const baFb = (await call("GET", `/api/admin/feedback/${baReq.data.feedback?.id}`, { cookie })).data.feedback;
  ok(baFb?.source === "board" && baFb.status === "pending" && baFb.kind === "function" && baFb.successCriteria.includes("xlsx") && baFb.body.includes("Bối cảnh:") && baFb.body.includes("Hành vi mong muốn:") && baFb.pagePath === "/reports/weekly" && baFb.reporterRole === "console", "yêu cầu của BA: đủ mẫu, nguồn board, chờ xử lý", JSON.stringify(baFb).slice(0, 200));
  ok(!baFb.approvedAt, "yêu cầu của BA không tự được duyệt (tạo ≠ duyệt)");
  ok((await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, criteria: "" } })).status === 400, "yêu cầu của BA thiếu tiêu chí chấp nhận bị từ chối (400)");
  ok((await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, pagePath: "//evil.example.com" } })).status === 400, "yêu cầu của BA: đường dẫn ngoài bị từ chối (400)");
  ok((await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, priority: "sieu-khan" } })).status === 400, "yêu cầu của BA: mức ưu tiên lạ bị từ chối (400)");
  ok((await call("POST", "/api/admin/feedback", { cookie: V.cookie, body: reqBody })).status === 403, "người chỉ xem không tạo được yêu cầu (403)");
  ok((await call("POST", "/api/admin/feedback", { cookie: O.cookie, body: reqBody })).status === 404, "quản trị dự án khác không tạo được yêu cầu (404)");
  ok((await call("POST", "/api/admin/feedback", { body: reqBody })).status === 401, "tạo yêu cầu cần đăng nhập (401)");
  ok((await call("POST", "/api/admin/feedback", { key: W2, body: reqBody })).status === 401, "khoá máy không tạo được yêu cầu của BA (401)");
  // Vai trò BA (analyst): xem + tạo yêu cầu + trả lời; KHÔNG duyệt, đổi trạng thái, cài đặt, khoá.
  const baEmail = `smoke-ba-${tag}@example.com`;
  ok((await mk(baEmail, "BA thử", [{ slug, role: "analyst" }])).status === 201, "tạo tài khoản vai trò BA (analyst)");
  const BA = await loginAs(baEmail, PW);
  const baId = baReq.data.feedback?.id;
  const baMine = await call("POST", "/api/admin/feedback", { cookie: BA.cookie, body: { ...reqBody, title: `BA tự tạo ${tag}` } });
  ok(baMine.status === 200, "BA tạo được yêu cầu", JSON.stringify(baMine.data));
  const baDetail = await call("GET", `/api/admin/feedback/${baId}`, { cookie: BA.cookie });
  ok(baDetail.data.canWrite === true && baDetail.data.canManage === false, "BA: ghi được nhưng không có quyền quản trị (canWrite/canManage)");
  ok((await call("PATCH", `/api/admin/feedback/${baId}`, { cookie: BA.cookie, body: { message: "BA trả lời thử" } })).status === 200, "BA trả lời được");
  ok((await call("PATCH", `/api/admin/feedback/${baId}`, { cookie: BA.cookie, body: { approved: true } })).status === 403, "BA không duyệt được (403)");
  ok((await call("PATCH", `/api/admin/feedback/${baId}`, { cookie: BA.cookie, body: { status: "done" } })).status === 403, "BA không đổi trạng thái được (403)");
  ok((await call("PATCH", `/api/admin/feedback/${baId}`, { cookie: BA.cookie, body: { message: "kèm duyệt lén", approved: true } })).status === 403, "BA gói lời nhắn kèm duyệt vẫn bị từ chối (403)");
  ok(!(await call("GET", `/api/admin/feedback/${baId}`, { cookie })).data.feedback.approvedAt, "sau các lần BA thử, yêu cầu vẫn chưa được duyệt");
  ok((await call("POST", "/api/admin/feedback/bulk", { cookie: BA.cookie, body: { ids: [baId], approved: true } })).data.skipped?.[0]?.reason === "không đủ quyền", "BA không duyệt hàng loạt được");
  // Sửa / xoá góp ý: chỉ quản trị dự án (BA, người chỉ xem, quản trị dự án khác đều bị chặn); xoá để lại nhật ký, dọn sạch dữ liệu.
  const tmp = await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, title: `Tạm để thử sửa/xoá ${tag}` } });
  const tmpId = tmp.data.feedback?.id;
  ok(Boolean(tmpId), "tạo góp ý tạm để thử sửa/xoá");
  ok((await call("PATCH", `/api/admin/feedback/${tmpId}`, { cookie: BA.cookie, body: { title: "BA sửa lén" } })).status === 403, "BA không sửa được nội dung góp ý (403)");
  ok((await call("PATCH", `/api/admin/feedback/${tmpId}`, { cookie: V.cookie, body: { title: "Xem sửa lén" } })).status === 403, "người chỉ xem không sửa được (403)");
  ok((await call("PATCH", `/api/admin/feedback/${tmpId}`, { cookie: O.cookie, body: { title: "Dự án khác sửa lén" } })).status === 404, "quản trị dự án khác không sửa được (404)");
  ok((await call("PATCH", `/api/admin/feedback/${tmpId}`, { cookie, body: { title: "xx" } })).status === 400, "sửa: tiêu đề quá ngắn bị từ chối (400)");
  ok((await call("PATCH", `/api/admin/feedback/${tmpId}`, { cookie, body: { title: `Đã sửa ${tag}`, kind: "bug", priority: "urgent", body: "Mô tả đã sửa" } })).status === 200, "quản trị dự án sửa tiêu đề/loại/ưu tiên/mô tả");
  const edited = (await call("GET", `/api/admin/feedback/${tmpId}`, { cookie })).data.feedback;
  ok(edited.title === `Đã sửa ${tag}` && edited.kind === "bug" && edited.priority === "urgent" && edited.body === "Mô tả đã sửa" && edited.events.some((e) => e.kind === "edited"), "bản sửa được lưu và ghi vào nhật ký góp ý");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { cookie: BA.cookie })).status === 403, "BA không bỏ góp ý vào thùng rác được (403)");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { cookie: V.cookie })).status === 403, "người chỉ xem không bỏ vào thùng rác được (403)");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { cookie: O.cookie })).status === 404, "quản trị dự án khác không bỏ vào thùng rác được (404)");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { key: W2 })).status === 401, "khoá máy không xoá được góp ý (401)");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { cookie })).status === 200, "quản trị dự án bỏ góp ý vào thùng rác");
  ok((await call("GET", `/api/admin/feedback/${tmpId}`, { cookie })).status === 404, "góp ý trong thùng rác ẩn khỏi truy cập thường (404)");
  const inList = (await call("GET", `/api/admin/feedback?project=${slug}&limit=1000`, { cookie })).data.items ?? [];
  ok(!inList.some((x) => x.id === tmpId), "góp ý trong thùng rác không có trong bảng góp ý");
  ok((await call("GET", `/api/v1/machine/feedback?project=${slug}&ids=${tmpId}`, { key: W2 })).data.items?.length === 0, "worker không thấy góp ý trong thùng rác");
  ok((await call("DELETE", `/api/admin/feedback/${tmpId}`, { cookie })).status === 404, "bỏ vào thùng rác lần hai: không tìm thấy (404)");
  const trash = await call("GET", `/api/admin/feedback/trash?project=${slug}`, { cookie });
  ok(trash.data.items?.some((x) => x.id === tmpId && x.deletedBy), "thùng rác liệt kê góp ý kèm người bỏ vào");
  ok(((await call("GET", "/api/admin/feedback/trash", { cookie: V.cookie })).data.items ?? []).length === 0, "người chỉ xem không thấy thùng rác");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie: BA.cookie, body: { ids: [tmpId], action: "restore" } })).data.skipped?.[0]?.reason === "không đủ quyền", "BA không khôi phục được");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie, body: { ids: [tmpId], action: "restore" } })).data.changed === 1, "quản trị dự án khôi phục từ thùng rác");
  ok((await call("GET", `/api/admin/feedback/${tmpId}`, { cookie })).status === 200, "góp ý đã khôi phục truy cập được lại");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie, body: { ids: [tmpId], action: "purge" } })).data.skipped?.[0]?.reason === "không có trong thùng rác", "không xoá hẳn được góp ý chưa ở trong thùng rác");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie, body: { ids: [tmpId], action: "trash" } })).data.changed === 1, "bỏ vào thùng rác hàng loạt");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie: O.cookie, body: { ids: [tmpId], action: "purge" } })).data.skipped?.[0]?.reason === "không đủ quyền", "quản trị dự án khác không xoá hẳn được góp ý này");
  ok((await call("POST", "/api/admin/feedback/trash", { cookie, body: { ids: [tmpId], action: "purge" } })).data.changed === 1, "xoá hẳn từ thùng rác");
  ok((await call("GET", `/api/admin/feedback/trash?project=${slug}`, { cookie })).data.items?.every((x) => x.id !== tmpId), "góp ý đã xoá hẳn không còn trong thùng rác");
  const baProj = await call("GET", `/api/admin/projects/${slug}`, { cookie: BA.cookie });
  ok(baProj.status === 200 && baProj.data.myRole === "analyst" && baProj.data.project.keys.length === 0, "BA thấy dự án nhưng không thấy khoá", JSON.stringify(baProj.data).slice(0, 120));
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: BA.cookie, body: { name: "BA đổi tên" } })).status === 403, "BA không sửa được cài đặt dự án (403)");
  ok((await call("POST", `/api/admin/projects/${slug}/rotate-secret`, { cookie: BA.cookie })).status === 403, "BA không đổi khoá ký (403)");
  ok((await call("POST", "/api/admin/feedback", { cookie: BA.cookie, body: { ...reqBody, project: slugB } })).status === 404, "BA không tạo được yêu cầu ở dự án không được gán (404)");
  ok((await call("GET", "/api/admin/users", { cookie: BA.cookie })).status !== 200, "BA không xem được danh sách tài khoản");
  // Hàng đợi theo ưu tiên + cấu hình AI-dev từ hub (chỉ thắt chặt, không lộ ra cấu hình công khai).
  const qLow = await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, title: `Ưu tiên thấp ${tag}`, priority: "low" } });
  const qUrgent = await call("POST", "/api/admin/feedback", { cookie, body: { ...reqBody, title: `Ưu tiên khẩn ${tag}`, priority: "urgent" } });
  const qOrder = (await call("GET", `/api/v1/machine/queue?project=${slug}`, { key: op.data.key })).data.items.map((i) => i.id);
  ok(qOrder.indexOf(qUrgent.data.feedback?.id) !== -1 && qOrder.indexOf(qUrgent.data.feedback?.id) < qOrder.indexOf(qLow.data.feedback?.id), "hàng đợi: việc khẩn (tạo sau) đứng trước việc thấp (tạo trước)");
  ok(qOrder.indexOf(qLow.data.feedback?.id) > qOrder.indexOf(baReq.data.feedback?.id), "hàng đợi: việc mức Cao/Bình thường đứng trước việc Thấp", JSON.stringify(qOrder.slice(0, 6)));
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { worker: { budgetUsd: 500, timeoutSec: null, instructions: "", boundaries: [] } } } })).status === 400, "cấu hình AI-dev: ngân sách quá trần bị từ chối (400)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { worker: { budgetUsd: 2, timeoutSec: 10, instructions: "", boundaries: [] } } } })).status === 400, "cấu hình AI-dev: thời gian dưới 60 giây bị từ chối (400)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: BA.cookie, body: { features: { worker: { budgetUsd: 2, timeoutSec: null, instructions: "x", boundaries: [] } } } })).status === 403, "BA không đặt được cấu hình AI-dev (403)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { worker: { budgetUsd: 2.5, timeoutSec: 1800, instructions: "Chạy npm test trước khi commit", boundaries: ["Không đụng bảng điểm"] } } } })).status === 200, "quản trị dự án lưu cấu hình AI-dev");
  const qHead = (await call("GET", `/api/v1/machine/queue?project=${slug}`, { key: op.data.key })).data.project;
  ok(qHead?.worker?.budgetUsd === 2.5 && qHead.worker.timeoutSec === 1800 && qHead.worker.boundaries[0] === "Không đụng bảng điểm", "hàng đợi trả cấu hình AI-dev cho worker", JSON.stringify(qHead?.worker));
  const pubCfg = await call("GET", `/api/v1/config?project=${slug}`);
  ok(pubCfg.status === 200 && !JSON.stringify(pubCfg.data).includes("Chạy npm test") && pubCfg.data.features?.worker === undefined, "cấu hình công khai (widget) KHÔNG chứa cấu hình AI-dev");
  const mkFb = async (title) => (await call("POST", "/api/v1/feedback", { token: admin, body: { title } })).data.feedback?.id;
  const [b1, b2] = [await mkFb(`Hàng loạt 1 ${tag}`), await mkFb(`Hàng loạt 2 ${tag}`)];
  const bulk = await call("POST", "/api/admin/feedback/bulk", { cookie, body: { ids: [b1, b2, "khong-co-id"], approved: true } });
  ok(bulk.status === 200 && bulk.data.changed === 2 && bulk.data.skipped.length === 1, "duyệt hàng loạt: duyệt 2, báo 1 mã không có", JSON.stringify(bulk.data));
  ok((await call("GET", `/api/v1/machine/feedback/${b1}`, { key: R })).status === 200, "sau duyệt hàng loạt: AI thấy góp ý");
  const bulkEv = (await call("GET", `/api/admin/feedback/${b2}`, { cookie })).data.feedback;
  ok(bulkEv.approvedBy && bulkEv.events.some((e) => e.kind === "approval" && e.detail?.bulk === true), "duyệt hàng loạt: ghi người duyệt + nhật ký");
  ok((await call("POST", "/api/admin/feedback/bulk", { cookie, body: { ids: [b1], approved: true } })).data.skipped[0]?.reason === "đã duyệt", "duyệt hàng loạt: góp ý đã duyệt được bỏ qua (idempotent)");
  ok(!(await call("GET", `/api/admin/inbox?project=${slug}`, { cookie })).data.items.some((i) => i.id === b1), "hộp thư: góp ý đã duyệt không còn ở nhóm chờ duyệt");
  // Quy tắc tự duyệt: chỉ áp khi vai trò khớp, ghi rõ "tự động" trong nhật ký; máy không đặt được.
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { autoApproveRoles: ["STAFF"] } } })).status === 200, "đặt quy tắc tự duyệt theo vai trò STAFF");
  const autoYes = (await call("POST", "/api/v1/feedback", { token: staff, body: { title: `Tự duyệt theo vai trò ${tag}` } })).data.feedback?.id;
  const autoNo = await mkFb(`Không tự duyệt ${tag}`);
  const autoYesFb = (await call("GET", `/api/admin/feedback/${autoYes}`, { cookie })).data.feedback;
  ok(!!autoYesFb.approvedAt && autoYesFb.approvedBy.startsWith("tự động") && autoYesFb.events.some((e) => e.kind === "approval" && e.detail?.rule === "vai trò STAFF"), "tự duyệt: vai trò khớp được duyệt ngay, nhật ký ghi quy tắc");
  ok((await call("GET", `/api/v1/machine/feedback/${autoYes}`, { key: R })).status === 200, "tự duyệt: AI thấy góp ý ngay");
  ok((await call("GET", `/api/v1/machine/feedback/${autoNo}`, { key: R })).status === 403, "tự duyệt: vai trò không khớp vẫn chờ người duyệt");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: V.cookie, body: { features: { autoApproveRoles: ["ADMIN"] } } })).status === 403, "người chỉ xem không đặt được quy tắc tự duyệt (403)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { autoApproveRoles: [] } } })).status === 200, "gỡ quy tắc tự duyệt");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features: { requireApproval: false } } })).status === 200 && (await call("GET", `/api/v1/machine/feedback/${rid}`, { key: R })).status === 200, "tắt cổng duyệt thì hành vi trở lại như cũ");

  // ── bảng góp ý: sắp xếp, giới hạn, xuất CSV (ràng quyền theo dự án, chống công thức độc) ──
  const evil = (await call("POST", "/api/v1/feedback", { token: admin, body: { title: `=HYPERLINK("http://x")${tag}`, body: 'có "nháy", dấu phẩy,\nxuống dòng' } })).data.feedback?.id;
  const asc = (await call("GET", `/api/admin/feedback?project=${slug}&sort=old&limit=2`, { cookie })).data.items;
  const desc = (await call("GET", `/api/admin/feedback?project=${slug}&sort=new&limit=2`, { cookie })).data.items;
  ok(asc.length === 2 && desc.length === 2 && new Date(asc[0].createdAt) <= new Date(asc[1].createdAt) && new Date(desc[0].createdAt) >= new Date(desc[1].createdAt) && desc[0].id === evil, "bảng góp ý: sắp xếp cũ/mới + giới hạn số dòng (limit)");
  const csv = await call("GET", `/api/admin/feedback?project=${slug}&format=csv`, { cookie });
  ok(csv.status === 200 && /text\/csv/.test(csv.res.headers.get("content-type")) && /attachment/.test(csv.res.headers.get("content-disposition")) && new Uint8Array(await (await fetch(`${HUB}/api/admin/feedback?project=${slug}&format=csv`, { headers: { Cookie: cookie } })).arrayBuffer()).slice(0, 3).join() === "239,187,191", "xuất CSV: tải về, UTF-8 có BOM");
  ok(csv.data.includes(`"'=HYPERLINK(""http://x"")${tag}"`) && !csv.data.includes(`,"=HYPERLINK`), "xuất CSV: ô bắt đầu bằng = được vô hiệu hoá (chống CSV injection)");
  ok(csv.data.includes('"có ""nháy"", dấu phẩy,\nxuống dòng"'), "xuất CSV: nháy kép, dấu phẩy, xuống dòng được thoát đúng");
  ok(!(await call("GET", `/api/admin/feedback?format=csv`, { cookie: O.cookie })).data.includes(evil), "xuất CSV: quản trị dự án khác không lấy được góp ý của dự án này");
  ok((await call("GET", `/api/admin/feedback?format=csv`, { key: W2 })).status === 401, "xuất CSV: khoá máy bị từ chối (401)");

  // ── thông báo đẩy (Web Push): đăng ký thiết bị, chống endpoint lạ, quyền theo tài khoản ──
  const pushInfo = await call("GET", "/api/admin/push", { cookie });
  if (pushInfo.data.enabled) {
    ok(typeof pushInfo.data.publicKey === "string" && pushInfo.data.publicKey.length > 40 && !JSON.stringify(pushInfo.data).includes("PRIVATE"), "thông báo đẩy: trả khoá công khai, không lộ khoá riêng");
    ok((await call("GET", "/api/admin/push")).status === 401, "thông báo đẩy: cần đăng nhập (401)");
    const subBody = (host) => ({ endpoint: `https://${host}/wpush/${tag}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
    ok((await call("POST", "/api/admin/push", { cookie, body: subBody("evil.example.com") })).status === 400, "thông báo đẩy: endpoint ngoài dịch vụ đẩy trình duyệt bị từ chối (chống SSRF)");
    ok((await call("POST", "/api/admin/push", { cookie, body: { endpoint: `http://fcm.googleapis.com/x`, keys: subBody("x").keys } })).status === 400, "thông báo đẩy: endpoint không HTTPS bị từ chối");
    ok((await call("POST", "/api/admin/push", { key: W2, body: subBody("fcm.googleapis.com") })).status === 401, "thông báo đẩy: khoá máy không đăng ký được (401)");
    ok((await call("POST", "/api/admin/push", { cookie, body: subBody("fcm.googleapis.com") })).status === 200, "thông báo đẩy: đăng ký thiết bị");
    ok((await call("GET", "/api/admin/push", { cookie })).data.devices >= 1, "thông báo đẩy: đếm được thiết bị đã đăng ký");
    ok((await call("POST", "/api/admin/push", { cookie, body: subBody("fcm.googleapis.com") })).status === 200, "thông báo đẩy: đăng ký lại cùng thiết bị không nhân đôi");
    ok((await call("DELETE", "/api/admin/push", { cookie: O.cookie, body: { endpoint: subBody("fcm.googleapis.com").endpoint } })).status === 200 && (await call("GET", "/api/admin/push", { cookie })).data.devices >= 1, "thông báo đẩy: tài khoản khác không huỷ được thiết bị của người khác");
    ok((await call("DELETE", "/api/admin/push", { cookie, body: { endpoint: subBody("fcm.googleapis.com").endpoint } })).status === 200, "thông báo đẩy: huỷ đăng ký thiết bị");
    // Tin tóm tắt buổi sáng: chỉ kích hoạt bằng khoá cron, không bằng phiên hay khoá máy.
    const cronKey = process.env.HUB_CRON_SECRET;
    const noKey = await call("POST", "/api/cron/digest", {});
    ok(noKey.status === 401 || noKey.status === 404, "tin tóm tắt: không có khoá cron thì bị từ chối (401/404)");
    ok([401, 404].includes((await call("POST", "/api/cron/digest", { cookie })).status), "tin tóm tắt: phiên quản trị không thay được khoá cron");
    if (cronKey) {
      const bad = await fetch(`${HUB}/api/cron/digest`, { method: "POST", headers: { Authorization: "Bearer sai-khoa-sai-khoa-sai-khoa-sai" } });
      ok(bad.status === 401, "tin tóm tắt: khoá cron sai bị từ chối (401)");
      const good = await fetch(`${HUB}/api/cron/digest`, { method: "POST", headers: { Authorization: `Bearer ${cronKey}` } });
      const gd = await good.json();
      ok(good.status === 200 && gd.ok === true && typeof gd.sent === "number" && !JSON.stringify(gd).includes(cronKey), "tin tóm tắt: khoá cron đúng chạy được, không lộ khoá");
    }
    ok([401, 404].includes((await call("POST", "/api/cron/followup", { cookie })).status), "tự nhắc: phiên quản trị không thay được khoá cron");
    const mf = await fetch(`${HUB}/manifest.webmanifest`);
    const mj = await mf.json().catch(() => ({}));
    ok(mf.status === 200 && mj.display === "standalone" && Array.isArray(mj.icons) && mj.icons.length >= 2, "PWA: manifest công khai, mở như ứng dụng, có biểu tượng");
  } else {
    ok((await call("POST", "/api/admin/push", { cookie, body: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } } })).status === 503, "thông báo đẩy: máy chủ chưa có khoá VAPID thì báo 503");
  }
  ok((await fetch(`${HUB}/sw.js`)).status === 200, "service worker tải được công khai (/sw.js)");

  // ── thông báo đẩy cho NGƯỜI GÓP Ý: đăng ký thiết bị bằng token người dùng của ứng dụng chủ, cách ly giữa người với người ──
  const nres = await fetch(`${HUB}/notify`, { redirect: "manual" });
  ok(nres.status === 200, "trang /notify (cài đặt thông báo cho người góp ý) tải được công khai", String(nres.status));
  const nman = await fetch(`${HUB}/notify/manifest.webmanifest?k=${"a".repeat(12)}.${"b".repeat(12)}.${"c".repeat(12)}`);
  const nmj = await nman.json().catch(() => ({}));
  ok(nman.status === 200 && nmj.display === "standalone" && /\/notify\?k=/.test(nmj.start_url) && nmj.id !== undefined, "manifest riêng của /notify: mở như ứng dụng, start_url mang token liên kết");
  const nman0 = await (await fetch(`${HUB}/notify/manifest.webmanifest?k=${encodeURIComponent("<script>")}`)).json().catch(() => ({}));
  ok(typeof nman0.start_url === "string" && !nman0.start_url.includes("script"), "manifest /notify: token sai định dạng bị bỏ, không phản chiếu vào start_url");
  const rdev = (n) => ({ endpoint: `https://fcm.googleapis.com/wpush/${tag}-r${n}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
  ok((await call("GET", "/api/v1/push")).status === 401, "thông báo người góp ý: chưa có token thì 401");
  ok((await call("POST", "/api/v1/push", { body: rdev(0) })).status === 401, "thông báo người góp ý: đăng ký không token → 401");
  ok((await call("DELETE", "/api/v1/push", { body: { endpoint: rdev(0).endpoint } })).status === 401, "thông báo người góp ý: huỷ không token → 401");
  ok((await call("POST", "/api/v1/push", { token: forged, body: rdev(0) })).status === 401, "thông báo người góp ý: token ký sai khoá → 401");
  ok((await call("POST", "/api/v1/push", { key: W2, body: rdev(0) })).status === 401, "thông báo người góp ý: khoá máy không đăng ký được → 401");
  ok((await call("POST", "/api/v1/push/link")).status === 401, "token liên kết: không token → 401");
  const rpInfo = await call("GET", "/api/v1/push", { token: staff });
  if (rpInfo.data.enabled) {
    ok(typeof rpInfo.data.publicKey === "string" && rpInfo.data.publicKey.length > 40 && rpInfo.data.devices === 0 && !JSON.stringify(rpInfo.data).includes("PRIVATE"), "thông báo người góp ý: trả khoá công khai + số thiết bị (0), không lộ khoá riêng");
    ok((await call("POST", "/api/v1/push", { token: staff, body: { endpoint: "https://evil.example.com/x", keys: rdev(1).keys } })).status === 400, "thông báo người góp ý: endpoint ngoài dịch vụ đẩy bị từ chối (chống SSRF)");
    ok((await call("POST", "/api/v1/push", { token: staff, body: { endpoint: "http://fcm.googleapis.com/x", keys: rdev(1).keys } })).status === 400, "thông báo người góp ý: endpoint không HTTPS bị từ chối");
    ok((await call("POST", "/api/v1/push", { token: staff, body: { endpoint: "khong-phai-url" } })).status === 400, "thông báo người góp ý: thân yêu cầu sai bị từ chối (400)");
    // token liên kết: cấp bằng token thường; chỉ dùng được cho /push, không đọc/gửi được góp ý, không tự gia hạn
    const lk = await call("POST", "/api/v1/push/link", { token: staff });
    ok(lk.status === 200 && typeof lk.data.token === "string" && lk.data.expiresIn <= 24 * 3600, "token liên kết: cấp được cho người đã đăng nhập, sống ≤ 24 giờ");
    ok((await call("GET", "/api/v1/feedback", { token: lk.data.token })).status === 401, "token liên kết: KHÔNG đọc được danh sách góp ý (khác audience)");
    ok((await call("POST", "/api/v1/feedback", { token: lk.data.token, body: { title: "gửi bằng token liên kết" } })).status === 401, "token liên kết: KHÔNG gửi được góp ý");
    ok((await call("POST", "/api/v1/push/link", { token: lk.data.token })).status === 401, "token liên kết: không tự gia hạn (xin token liên kết mới bằng chính nó → 401)");
    ok((await call("GET", "/api/v1/push", { token: staff, headers: {} })).data.devices === 0 && (await call("GET", "/api/v1/push", { token: lk.data.token })).status === 200, "token liên kết: dùng được cho /api/v1/push");
    ok((await call("GET", "/api/v1/push", { token: expired })).status === 401, "thông báo người góp ý: token hết hạn → 401");
    // đăng ký thiết bị
    ok((await call("POST", "/api/v1/push", { token: lk.data.token, body: rdev(1) })).status === 200, "thông báo người góp ý: đăng ký thiết bị bằng token liên kết");
    ok((await call("POST", "/api/v1/push", { token: staff, body: rdev(1) })).status === 200, "thông báo người góp ý: đăng ký lại cùng thiết bị bằng token thường không nhân đôi");
    ok((await call("GET", "/api/v1/push", { token: staff })).data.devices === 1, "thông báo người góp ý: người đăng ký thấy 1 thiết bị");
    ok((await call("GET", "/api/v1/push", { token: other })).data.devices === 0, "thông báo người góp ý: người khác KHÔNG thấy thiết bị của người đó (cách ly)");
    ok((await call("DELETE", "/api/v1/push", { token: other, body: { endpoint: rdev(1).endpoint } })).status === 200 && (await call("GET", "/api/v1/push", { token: staff })).data.devices === 1, "thông báo người góp ý: người khác biết endpoint cũng KHÔNG huỷ được thiết bị của người đó");
    ok((await call("DELETE", "/api/v1/push", { token: staff, body: { endpoint: rdev(1).endpoint } })).status === 200 && (await call("GET", "/api/v1/push", { token: staff })).data.devices === 0, "thông báo người góp ý: huỷ thiết bị của chính mình");
    // giới hạn thiết bị
    for (let i = 10; i < 15; i++) await call("POST", "/api/v1/push", { token: staff, body: rdev(i) });
    ok((await call("POST", "/api/v1/push", { token: staff, body: rdev(99) })).status === 400 && (await call("GET", "/api/v1/push", { token: staff })).data.devices === 5, "thông báo người góp ý: tối đa 5 thiết bị mỗi người");
    ok((await call("POST", "/api/v1/push", { token: other, body: rdev(99) })).status === 200, "thông báo người góp ý: giới hạn tính riêng từng người");
    for (let i = 10; i < 15; i++) await call("DELETE", "/api/v1/push", { token: staff, body: { endpoint: rdev(i).endpoint } });
    await call("DELETE", "/api/v1/push", { token: other, body: { endpoint: rdev(99).endpoint } });
    // quản trị trả lời / đổi trạng thái góp ý của người có thiết bị: không lỗi (gửi nền; không có dịch vụ đẩy thật trong smoke)
    await call("POST", "/api/v1/push", { token: staff, body: rdev(20) });
    const pfb = (await call("POST", "/api/v1/feedback", { token: staff, body: { title: `Góp ý để thử thông báo trả lời ${tag}`, type: curTypes[0].id } })).data.feedback?.id;
    ok((await call("PATCH", `/api/admin/feedback/${pfb}`, { cookie, body: { message: "Đã xem, cảm ơn bạn." } })).status === 200, "quản trị trả lời góp ý của người đã bật thông báo: thao tác thành công, không bị thông báo làm hỏng");
    await call("DELETE", "/api/v1/push", { token: staff, body: { endpoint: rdev(20).endpoint } });
  } else {
    ok((await call("POST", "/api/v1/push", { token: staff, body: rdev(1) })).status === 503, "thông báo người góp ý: máy chủ chưa có khoá VAPID thì báo 503");
  }

  // ── thông báo: chuông trong bảng điều khiển + cấu hình email/webhook ──
  const feed0 = await call("GET", "/api/admin/notifications", { cookie });
  ok(feed0.status === 200 && Array.isArray(feed0.data.items) && typeof feed0.data.unread === "number", "chuông thông báo trả danh sách + số chưa đọc");
  await call("POST", "/api/admin/notifications/seen", { cookie, body: {} });
  ok((await call("GET", "/api/admin/notifications", { cookie })).data.unread === 0, "đánh dấu đã đọc → chưa đọc = 0");
  const nf = await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Báo lỗi để thử chuông thông báo", type: curTypes[0].id } });
  const feed1 = await call("GET", "/api/admin/notifications", { cookie });
  ok(nf.status === 200 && feed1.data.unread >= 1 && feed1.data.items.some((i) => i.id === nf.data.feedback?.id && i.type === "new" && i.unread), "góp ý mới xuất hiện ở chuông và tính là chưa đọc", JSON.stringify(nf.data).slice(0, 100));
  const feedO = await call("GET", "/api/admin/notifications", { cookie: O.cookie });
  ok(feedO.status === 200 && feedO.data.items.every((i) => i.project.slug === slugB), "chuông của người thường chỉ có dự án được gán");
  const feedV = await call("GET", "/api/admin/notifications", { cookie: V.cookie });
  ok(feedV.status === 200 && feedV.data.items.every((i) => i.project.slug === slug), "chuông của người chỉ xem chỉ có dự án được gán");
  ok((await call("GET", "/api/admin/notifications")).status === 401, "chuông cần đăng nhập");
  await call("POST", "/api/admin/notifications/seen", { cookie, body: {} });

  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { notify: { on: "all", emails: ["khong-phai-email"], webhookUrl: null } } })).status === 400, "email thông báo sai định dạng bị từ chối");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { notify: { on: "all", emails: [], webhookUrl: "http://127.0.0.1:9/x" } } })).status === 400, "webhook thông báo http/nội bộ bị từ chối (SSRF)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { notify: { on: "all", emails: [], webhookUrl: "https://169.254.169.254/latest" } } })).status === 400, "webhook trỏ tới địa chỉ metadata bị từ chối");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { notify: { on: "bugs", emails: ["Nguoi.Nhan@Example.com"], webhookUrl: null } } })).status === 200, "lưu cấu hình thông báo");
  const pn = await call("GET", `/api/admin/projects/${slug}`, { cookie });
  ok(pn.data.notify?.on === "bugs" && pn.data.notify.emails[0] === "nguoi.nhan@example.com" && typeof pn.data.mailConfigured === "boolean", "đọc lại cấu hình thông báo (email chuẩn hoá chữ thường)");
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie: V.cookie, body: { notify: { on: "off", emails: [], webhookUrl: null } } })).status === 403, "người chỉ xem không sửa được cấu hình thông báo");
  ok((await call("POST", `/api/admin/projects/${slug}/notify-test`, { cookie: V.cookie, body: {} })).status === 403, "người chỉ xem không gửi thử (403)");
  ok((await call("POST", `/api/admin/projects/${slug}/notify-test`, { cookie: O.cookie, body: {} })).status === 404, "quản trị dự án khác không gửi thử dự án này (404)");
  const nt = await call("POST", `/api/admin/projects/${slug}/notify-test`, { cookie, body: {} });
  ok(nt.status === 200 && typeof nt.data.result?.email === "string", "gửi thử trả kết quả từng kênh", JSON.stringify(nt.data).slice(0, 120));

  // ── rà soát bảo mật ───────────────────────────────────────────────────────
  ok((await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Địa chỉ trang giả mạo", pageUrl: "javascript:alert(1)", source: "widget" } })).status === 400, "pageUrl không phải http(s) bị từ chối");
  ok((await call("GET", "/api/admin/me", { cookie, headers: { "Sec-Fetch-Site": "same-site" } })).status === 403, "API quản trị từ trang cùng-site khác (CSRF) bị chặn");
  ok((await call("GET", "/api/admin/me", { cookie, headers: { "Sec-Fetch-Site": "cross-site" } })).status === 403, "API quản trị từ trang khác site bị chặn");
  ok((await call("GET", "/api/admin/me", { cookie, headers: { "Sec-Fetch-Site": "same-origin" } })).status === 200, "API quản trị từ chính giao diện vẫn chạy");
  const hdr = await call("GET", "/api/admin/me", { cookie });
  ok(/DENY/i.test(hdr.res.headers.get("x-frame-options") ?? "") && /frame-ancestors 'none'/.test(hdr.res.headers.get("content-security-policy") ?? ""), "chống nhúng khung (clickjacking)");
  const own = await call("POST", "/api/v1/feedback", { token: staff, body: { title: "Góp ý để thử nghiệm thu chéo", source: "widget" } });
  const ownId = own.data.feedback.id;
  ok(own.data.feedback.costUsd === undefined && own.data.feedback.claimedBy === undefined && own.data.feedback.reporterEmail === undefined, "người gửi không thấy trường vận hành nội bộ");
  await call("POST", `/api/v1/machine/feedback/${ownId}/claim`, { key: op.data.key });
  await call("POST", `/api/v1/machine/feedback/${ownId}/transition`, { key: op.data.key, body: { to: "done", note: "xong" } });
  const forgedAdmin = await call("PATCH", `/api/v1/feedback/${ownId}`, { token: admin, body: { userVerdict: "accepted" } });
  ok(forgedAdmin.status === 403, "quản trị khác không nghiệm thu thay người gửi", `status ${forgedAdmin.status}`);
  const early = await call("PATCH", `/api/v1/feedback/${id}`, { token: staff, body: { userVerdict: "accepted" } });
  ok(early.status === 409 || early.status === 200, "nghiệm thu chỉ khi đã hoàn thành (không lỗi 5xx)");
  const planBad = await call("PATCH", `/api/v1/feedback/${ownId}`, { token: staff, body: { planApproval: "approved" } });
  ok(planBad.status === 409, "duyệt kế hoạch khi không có kế hoạch chờ duyệt bị từ chối");
  await call("PATCH", `/api/admin/users/${mid}`, { cookie, body: { memberships: [{ slug, role: "manager" }] } });
  const mw = await call("PATCH", `/api/admin/projects/${slug}`, { cookie: M3, body: { webhookUrl: "http://127.0.0.1:9/hook" } });
  ok(mw.status === 400, "quản trị dự án không đặt được webhook nội bộ (SSRF)", JSON.stringify(mw.data));
  ok((await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { webhookUrl: "http://127.0.0.1:9/hook" } })).status === 200, "quản trị toàn hub đặt được webhook nội bộ (DGXL cần)");
  await call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { webhookUrl: null } });
  const big = await fetch(HUB + "/api/v1/feedback", { method: "POST", headers: { Authorization: `Bearer ${staff}`, "Content-Type": "application/json" }, body: JSON.stringify({ title: "x".repeat(4), body: "y".repeat(3 * 1024 * 1024) }) });
  ok(big.status === 413 || big.status === 400, "thân yêu cầu quá lớn bị từ chối", String(big.status));

  // ── chủ động: việc cần xem, góp ý tương tự, tự nhắc người gửi ───────────────────────────────
  {
  const setF = (features) => call("PATCH", `/api/admin/projects/${slug}`, { cookie, body: { features } });
  ok((await setF({ followUp: { enabled: true, remindDays: 7, closeDays: 10 } })).status === 400, "tự nhắc: ngày đóng quá sát ngày nhắc bị từ chối");
  ok((await setF({ followUp: { enabled: true, remindDays: 7, closeDays: 21 } })).status === 200, "tự nhắc: bật ở dự án");
  ok(!JSON.stringify((await call("GET", `/api/v1/config?project=${slug}`)).data).includes("followUp"), "tự nhắc: cấu hình không lộ ra widget");
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const oldId = `smk-${tag}-fu`;
  const old = {
    id: oldId, title: "Không tải được tệp bài tập tuần bảy", body: "Bấm tải tệp bài tập tuần bảy thì báo lỗi", kind: "function", status: "awaiting_user", source: "widget",
    reporterId: "u-staff", reporterName: "Nguyễn Văn A", createdAt: day(12), updatedAt: day(10),
    messages: [{ role: "ai", authorName: "AI Agent", body: "Bạn dùng trình duyệt nào?", createdAt: day(10) }],
    events: [{ kind: "status", fromStatus: "reviewing", toStatus: "awaiting_user", actor: "ai", createdAt: day(10) }],
  };
  const imp = () => call("POST", `/api/v1/machine/import?project=${slug}`, { key: op.data.key, body: { items: [old] } });
  ok((await imp()).data.created === 1, "nhập một góp ý im lặng 10 ngày");
  const box = async () => (await call("GET", `/api/admin/inbox?project=${slug}`, { cookie })).data;
  const b1 = await box();
  ok(b1.items.find((i) => i.id === oldId)?.reason === "silent" && b1.counts.total === b1.items.length - b1.counts.silent, "cần quyết định: người gửi im lâu nằm ở nhóm riêng, không tính vào huy hiệu");
  const cron = process.env.HUB_CRON_SECRET;
  if (cron) {
    const fu = async (dry) => (await call("POST", `/api/cron/followup${dry ? "?dry=1" : ""}`, { key: cron })).data.results?.find((r) => r.project === slug);
    ok((await fu(true))?.items.some((i) => i.id === oldId && i.step === "remind") && (await msgsOf0(oldId)).length === 1, "tự nhắc: chạy thử chỉ liệt kê, không gửi gì");
    await fu(false);
    const m1 = await msgsOf0(oldId);
    ok(m1.length === 2 && m1[1].authorName === "AI Agent" && /^Tôi nhắc lại/.test(m1[1].body), "tự nhắc: gửi một lời nhắc, tên AI Agent, xưng tôi", JSON.stringify(m1));
    await fu(false);
    ok((await msgsOf0(oldId)).length === 2, "tự nhắc: chạy lại không nhắc lần hai");
  }
  ok((await call("PATCH", `/api/v1/feedback/${oldId}`, { token: staff, body: { message: "Tôi dùng Chrome" } })).status === 200, "người gửi trả lời lời nhắc");
  ok((await box()).items.find((i) => i.id === oldId)?.reason === "replied", "cần quyết định: người gửi vừa trả lời");
  const att = await call("GET", "/api/v1/machine/attention", { key: W2 });
  ok(att.data.items?.some((i) => i.id === oldId && i.reason === "replied" && i.project === slug) && att.data.items.every((i) => i.project === slug), "việc nên làm trước: khoá worker chỉ thấy dự án của mình");
  ok((await call("GET", "/api/v1/machine/attention")).status === 401, "việc nên làm trước: cần khoá máy");
  const tw = (await call("POST", "/api/v1/feedback", { token: admin, body: { title: "Lỗi không tải được tệp bài tập tuần bảy", body: "Tải tệp bài tập tuần bảy báo lỗi", kind: "bug" } })).data.feedback.id;
  const sim = await call("GET", `/api/v1/machine/feedback/${tw}`, { key: W2 });
  ok(sim.data.similar?.some((x) => x.id === oldId), "góp ý tương tự: khoá máy thấy khi đọc chi tiết", JSON.stringify(sim.data.similar));
  ok((await call("GET", `/api/admin/feedback/${tw}/similar`, { cookie })).data.items?.some((x) => x.id === oldId), "góp ý tương tự: bảng quản trị");
  ok((await call("GET", `/api/admin/feedback/${tw}/similar`, { cookie: O.cookie })).status === 404, "góp ý tương tự: quản trị dự án khác không xem được");
  ok(!JSON.stringify((await call("GET", `/api/v1/feedback/${tw}`, { token: admin })).data).includes(oldId), "góp ý tương tự: không lộ cho người gửi");

  // ── các lỗi rà soát tháng 12/2026 ─────────────────────────────────────────────────────────
  ok((await call("POST", `/api/v1/machine/feedback/${oldId}/messages`, { key: op.data.key, body: { role: "user", body: "giả người gửi" } })).status === 400, "máy không viết được tin thay người gửi");
  const stale = await call("GET", "/api/v1/feedback", { token: await mint(secret, "u-staff", "A", "STAFF", "-5m"), headers: { Origin: "http://app.test" } });
  ok(stale.status === 401 && stale.res.headers.get("access-control-allow-origin") === "http://app.test", "token hết hạn: 401 đọc được từ trình duyệt (có CORS)");
  await call("DELETE", `/api/admin/feedback/${oldId}`, { cookie });
  const again = await imp();
  ok(again.status === 200 && again.data.skipped === 1, "nhập lại góp ý đang ở thùng rác: bỏ qua, không lỗi 500", JSON.stringify(again.data));
  // Người lập yêu cầu trên bảng điều khiển duyệt được kế hoạch; token (AI) và người khác thì không.
  await setF({ planApproval: true });
  const plan = (await call("POST", "/api/admin/feedback", { cookie, body: { project: slug, title: "Yêu cầu có kế hoạch", desired: "Đổi nhãn nút Lưu thành Ghi lại", criteria: "Nút hiện chữ Ghi lại", requirePlan: true } })).data.feedback.id;
  await call("POST", `/api/v1/machine/feedback/${plan}/claim`, { key: op.data.key });
  await call("POST", `/api/v1/machine/feedback/${plan}/transition`, { key: op.data.key, body: { to: "awaiting_user", message: { body: "Kế hoạch: đổi nhãn ở một tệp." } } });
  const pt = await call("POST", "/api/admin/me/tokens", { cookie, body: { label: "smoke-plan", days: 1 } });
  const approve = (o) => call("PATCH", `/api/admin/feedback/${plan}`, { ...o, body: { planApproval: "approved" } });
  ok((await approve({ key: pt.data.token })).status === 403, "duyệt kế hoạch: token cá nhân (AI) bị từ chối");
  await call("DELETE", `/api/admin/me/tokens/${pt.data.id}`, { cookie });
  const pa = await approve({ cookie });
  const pf = (await call("GET", `/api/admin/feedback/${plan}`, { cookie })).data.feedback;
  ok(pa.status === 200 && pf.planApproval === "approved" && pf.status === "pending", "duyệt kế hoạch: chính người lập duyệt được, về hàng đợi", JSON.stringify(pa.data));
  }

  // ── token quản trị cá nhân ────────────────────────────────────────────────
  const mkT = await call("POST", "/api/admin/me/tokens", { cookie, body: { label: "smoke-token", days: 7 } });
  const AT = mkT.data.token;
  ok(mkT.status === 200 && /^fhk_a_/.test(AT ?? ""), "cấp token cá nhân qua phiên đăng nhập");
  ok((await call("GET", "/api/admin/projects", { headers: { Authorization: `Bearer ${AT}` } })).status === 200, "token cá nhân gọi được API quản trị không cần cookie");
  ok((await call("POST", "/api/admin/me/tokens", { headers: { Authorization: `Bearer ${AT}` }, body: { label: "xin-them", days: 7 } })).status === 401, "token không tự cấp thêm token");
  ok((await call("POST", "/api/admin/me/password", { headers: { Authorization: `Bearer ${AT}` }, body: { current: PASS, next: "Smoke-token-pw-1" } })).status === 401, "token không đổi được mật khẩu");
  const tl = await call("GET", "/api/admin/me/tokens", { cookie });
  ok(tl.status === 200 && tl.data.tokens.some((t) => t.label === "smoke-token") && !JSON.stringify(tl.data).includes(AT), "danh sách token không lộ giá trị");
  ok((await call("GET", "/api/admin/projects", { headers: { Authorization: "Bearer fhk_a_khong-co-that-khong-co-that" } })).status === 401, "token sai bị từ chối");
  // Tin của AI luôn hiện "AI Agent" (không mượn tên chủ tài khoản); tin của người qua phiên đăng nhập giữ tên người.
  ok((await call("PATCH", `/api/admin/feedback/${rid}`, { headers: { Authorization: `Bearer ${AT}` }, body: { message: "Tôi đã xem (smoke token)" } })).status === 200, "trả lời bằng token cá nhân");
  const msgsOf = async (fid) => (await call("GET", `/api/admin/feedback/${fid}`, { cookie })).data.feedback.messages;
  const rmsgs = await msgsOf(rid);
  ok(rmsgs.find((m) => m.body === "Tôi đã xem (smoke token)")?.authorName === "AI Agent", "tin gửi bằng token cá nhân hiện tên «AI Agent»");
  const human = rmsgs.find((m) => m.body === "Đã ghi nhận (smoke)");
  ok(human && human.authorName && human.authorName !== "AI Agent", "tin gửi qua phiên đăng nhập giữ tên người");
  ok((await msgsOf(id)).find((m) => m.body === "Đang tìm câu 12")?.authorName === "AI Agent", "tin của worker hiện tên «AI Agent»");
  const vt = await call("POST", "/api/admin/me/tokens", { cookie: V.cookie, body: { label: "smoke-viewer-token", days: 1 } });
  const VT = vt.data.token;
  ok((await call("GET", `/api/admin/projects/${slug}`, { headers: { Authorization: `Bearer ${VT}` } })).status === 200 && (await call("PATCH", `/api/admin/projects/${slug}`, { headers: { Authorization: `Bearer ${VT}` }, body: { name: "Doi ten bang token" } })).status === 403, "token của người chỉ xem vẫn chỉ xem được (quyền theo chủ tài khoản)");
  // ── quy trình nghiệp vụ và kiểm thử ──────────────────────────────────────────
  {
    const P = `/api/admin/projects/${slug}`;
    ok((await call("GET", `${P}/process`, { cookie })).status === 404 && (await call("GET", `${P}/testing`, { cookie })).status === 404, "chưa bật thì API quy trình, kiểm thử trả 404");
    ok((await call("PATCH", P, { cookie, body: { features: { processTable: true, testing: true } } })).status === 200, "bật bảng quy trình và kiểm thử");
    const cfgPub = await call("GET", `/api/v1/config?project=${slug}`);
    ok(cfgPub.status === 200 && !/processTable|"testing"/.test(JSON.stringify(cfgPub.data)), "cấu hình công khai không lộ hai phần nội bộ");
    const person = async (role, n) => {
      const email = `smoke-${role}${n}-${slug}@example.com`;
      const c = await mk(email, `Smoke ${role} ${n}`, [{ slug, role }]);
      return { status: c.status, cookie: (await loginAs(email, PW)).cookie };
    };
    const [T1, T2, RV, BA] = [await person("tester", 1), await person("tester", 2), await person("reviewer", 1), await person("analyst", 9)];
    ok([T1, T2, RV, BA].every((x) => x.status === 201 && x.cookie), "tạo tài khoản kiểm thử, rà soát, BA");
    ok((await call("GET", P, { cookie: T1.cookie })).data.project?.keys?.length === 0, "người kiểm thử không thấy khoá của dự án");
    const pr = await call("POST", `${P}/process`, { cookie: BA.cookie, body: { code: "1", name: "Mượn sách" } });
    ok(pr.status === 201, "BA thêm quy trình", JSON.stringify(pr.data));
    ok((await call("POST", `${P}/process`, { cookie: BA.cookie, body: { code: " 1 ", name: "Trùng" } })).status === 409, "mã quy trình trùng bị chặn");
    ok((await call("POST", `${P}/process`, { cookie: RV.cookie, body: { code: "2", name: "x" } })).status === 403, "người rà soát không sửa được bảng");
    const fnR = await call("POST", `${P}/functions`, { cookie: BA.cookie, body: { code: "F01.01", name: "Đăng ký mượn", howToCheck: "Bấm Đăng ký" } });
    ok(fnR.status === 201, "BA thêm chức năng", JSON.stringify(fnR.data));
    const F = fnR.data.id;
    const st1 = await call("POST", `${P}/steps`, { cookie: BA.cookie, body: { processId: pr.data.id, code: "A1", actor: "Người mượn", action: "Đăng ký", functionIds: [F] } });
    const st2 = await call("POST", `${P}/steps`, { cookie: BA.cookie, body: { processId: pr.data.id, code: "A2", actor: "Thủ thư", action: "Duyệt" } });
    ok(st1.status === 201 && st2.status === 201, "thêm bước, nối chức năng");
    await call("PATCH", `${P}/steps/${st2.data.id}`, { cookie: BA.cookie, body: { move: "up" } });
    const tree = await call("GET", `${P}/process`, { cookie: RV.cookie });
    ok(tree.data.processes?.[0]?.steps.map((s) => s.code).join() === "A2,A1" && tree.data.canWrite === false && tree.data.canComment === true, "đổi thứ tự bước; người rà soát xem được");
    const nt = await call("POST", `${P}/notes`, { cookie: BA.cookie, body: { processId: pr.data.id, stepId: st1.data.id, kind: "question", body: "Mượn tối đa mấy cuốn?" } });
    ok(nt.status === 201 && (await call("POST", `${P}/notes`, { cookie: V.cookie, body: { processId: pr.data.id, body: "x" } })).status === 403, "nêu điểm cần xác nhận; người chỉ xem không viết được");
    const bearer = { Authorization: `Bearer ${AT}` };
    ok((await call("PATCH", `${P}/notes/${nt.data.id}`, { headers: bearer, body: { answer: "5" } })).status === 403, "AI (token) không được trả lời thay điểm cần xác nhận");
    ok((await call("PATCH", `${P}/notes/${nt.data.id}`, { cookie: RV.cookie, body: { answer: "5 cuốn" } })).status === 200, "người rà soát trả lời điểm cần xác nhận");
    const rd = await call("POST", `${P}/rounds`, { cookie: BA.cookie, body: { name: "Đợt 1", dueAt: "2030-01-31" } });
    ok(rd.status === 201, "tạo đợt kiểm", JSON.stringify(rd.data));
    const R = rd.data.id;
    ok((await call("POST", `${P}/cases`, { cookie: BA.cookie, body: { functionId: F, title: "Đăng ký một cuốn", steps: "Bấm Đăng ký", expected: "Hiện phiếu" } })).status === 201, "thêm kịch bản");
    const put = (cookie, body, headers) => call("PUT", `${P}/results`, { cookie, headers, body: { roundId: R, functionId: F, ...body } });
    ok((await put(undefined, { verdict: "pass" }, bearer)).status === 403, "AI (token) không ghi được kết quả kiểm");
    ok((await put(V.cookie, { verdict: "pass" })).status === 403 && (await put(RV.cookie, { verdict: "pass" })).status === 403, "người chỉ xem, người rà soát không ghi được kết quả kiểm");
    ok((await put(T1.cookie, { verdict: "blocked" })).status === 400, "không kiểm được thì phải ghi lý do");
    const f1 = await put(T1.cookie, { verdict: "fail", errorText: "Bấm không phản hồi", createFeedback: true });
    const f2 = await put(T2.cookie, { verdict: "fail", note: "Tôi cũng bị", createFeedback: true });
    ok(f1.data.feedback?.id && f2.data.feedback?.id === f1.data.feedback.id && f2.data.feedback.joined, "hai người báo chưa đạt: chung một góp ý", JSON.stringify([f1.data, f2.data]));
    await put(T2.cookie, { verdict: "pass", note: "Máy tôi lỗi mạng" });
    const tv = async () => (await call("GET", `${P}/testing`, { cookie: T1.cookie })).data;
    let t0 = await tv();
    ok(t0.functions[0].results.length === 2 && t0.functions[0].status === "partial" && t0.summary.conflict === 1 && t0.functions[0].results.find((r) => r.testerName.includes("2")).history.length === 1, "hai kết quả song song, thấy lệch ý, giữ lịch sử");
    const fbId = f1.data.feedback.id;
    const mv = await call("PATCH", `/api/admin/feedback/${fbId}`, { cookie, body: { status: "done", message: "Đã sửa nút Đăng ký" } });
    t0 = await tv();
    ok(mv.status === 200 && t0.functions[0].devState === "fixed" && t0.functions[0].results.filter((r) => r.recheck).length === 1 && t0.summary.recheck === 1, "góp ý xong: chỉ người từng báo chưa đạt phải kiểm lại", JSON.stringify([mv.status, mv.data, t0.functions[0].devState]));
    await put(T1.cookie, { verdict: "fail", note: "Vẫn lỗi" });
    t0 = await tv();
    ok(t0.functions[0].devState === "open" && t0.summary.waitingDev === 1, "kiểm lại vẫn chưa đạt: trả về nhóm phát triển");
    const back = await call("PATCH", `/api/admin/feedback/${fbId}`, { cookie, body: { status: "done", message: "Sửa lại lần hai" } });
    const fixedAgain = (await tv()).functions[0].devState;
    const reop = await call("PATCH", `/api/admin/feedback/${fbId}`, { cookie, body: { status: "pending", message: "Mở lại" } });
    ok((await tv()).functions[0].devState === "open", "mở lại góp ý đã xong: chức năng về chưa xử lý", JSON.stringify([back.status, fixedAgain, reop.status, reop.data]));
    const thread = (await call("GET", `/api/admin/feedback/${fbId}`, { cookie })).data;
    ok(((thread.feedback ?? thread.item ?? thread).messages ?? []).some((m) => m.role === "user" && /cũng kiểm chưa đạt/.test(m.body)), "lời người kiểm thứ hai là tin người gửi, không phải lời quản trị");
    const links = (await tv()).rounds[0].testers;
    ok((await call("PATCH", `${P}/rounds/${R}`, { cookie: BA.cookie, body: { linkTester: { id: links[0].id, adminId: null } } })).status === 409, "không gỡ tài khoản khỏi người đã tự ghi kết quả");
    ok((await call("PATCH", `${P}/rounds/${R}`, { headers: bearer, body: { linkTester: { id: links[0].id, adminId: null } } })).status === 403, "AI (token) không gắn được người kiểm với tài khoản");
    await call("PATCH", `${P}/steps/${st1.data.id}`, { cookie: BA.cookie, body: { deadline: "2 ngày" } });
    t0 = await tv();
    ok(t0.functions[0].results.every((r) => r.staleStep === "A1") && t0.summary.stale === 2, "bước nghiệp vụ đổi: nhắc xem lại kết quả cũ");
    const other = await call("POST", "/api/admin/projects", { cookie, body: { slug: `${slug}-b`, name: "Smoke B", mode: "collect" } });
    if (other.status < 500) await call("PATCH", `/api/admin/projects/${slug}-b`, { cookie, body: { features: { processTable: true, testing: true } } });
    ok((await call("PATCH", `/api/admin/projects/${slug}-b/functions/${F}`, { cookie, body: { name: "chiếm" } })).status === 404 && (await call("PATCH", `/api/admin/projects/${slug}-b/steps/${st1.data.id}`, { cookie, body: { action: "chiếm" } })).status === 404 && (await call("GET", `/api/admin/projects/${slug}-b/testing`, { cookie: T1.cookie })).status === 404, "không với được sang dữ liệu dự án khác");
    // ── vòng rà soát quy trình ───────────────────────────────────────────────
    {
      const V0 = `${P}/reviews`;
      const lst = await call("GET", V0, { cookie: BA.cookie });
      const idOf = (n) => lst.data.people?.find((x) => x.name === n)?.id;
      const [rv, ba] = [idOf("Smoke reviewer 1"), idOf("Smoke analyst 9")];
      ok(lst.status === 200 && rv && ba, "BA thấy danh sách người có thể mời rà soát");
      const body = { name: "Vòng 1", dueAt: "2030-01-31", processIds: [pr.data.id], reviewerIds: [rv, ba] };
      ok((await call("POST", V0, { cookie: RV.cookie, body })).status === 403 && (await call("POST", V0, { headers: bearer, body })).status === 403, "người rà soát và AI (token) không mở được vòng rà soát");
      ok((await call("POST", V0, { cookie: BA.cookie, body: { ...body, reviewerIds: ["khong-co"] } })).status === 400, "không mời được người chưa có quyền");
      const rw = await call("POST", V0, { cookie: BA.cookie, body });
      ok(rw.status === 201, "BA mở vòng rà soát", JSON.stringify(rw.data));
      ok((await call("POST", V0, { cookie: BA.cookie, body })).status === 409, "một quy trình chỉ nằm trong một vòng đang mở");
      const U = `${V0}/${rw.data.id}`;
      const view = async (c = RV.cookie) => (await call("GET", U, { cookie: c })).data.review;
      const item = (r, code) => r.entries[0].items.find((i) => i.content.code === code);
      const say = (cookie, list, verdict, reason, headers) => call("POST", `${U}/decisions`, { cookie, headers, body: { items: list.map((i) => ({ id: i.id, version: i.version })), verdict, ...(reason ? { reason } : {}) } });
      let r = await view();
      const [a1, a2, gen] = [item(r, "A1"), item(r, "A2"), r.entries[0].items.find((i) => !i.stepId)];
      ok(a1 && a2 && gen?.content.order.join() === "A2,A1" && r.total === 3 && r.count.pending === 3 && a1.content.systemNote === undefined, "vòng chụp đủ các bước, không kèm ghi chú nội bộ", JSON.stringify(r.count));
      ok((await say(undefined, [a1], "agree", null, bearer)).status === 403 && (await say(T1.cookie, [a1], "agree")).status === 403 && (await say(V.cookie, [a1], "agree")).status === 403, "AI, người ngoài danh sách, người chỉ xem không quyết định được");
      ok((await say(RV.cookie, [a1], "return")).status === 400, "trả lại thì phải ghi lý do");
      ok((await say(RV.cookie, [a1], "return", "Thiếu hạn mức")).status === 200 && (await say(RV.cookie, [a2], "agree")).status === 200 && (await say(BA.cookie, [a1, a2, gen], "agree")).status === 200 && (await say(RV.cookie, [gen], "agree")).status === 200, "ghi quyết định của từng người");
      r = await view();
      ok(item(r, "A1").state === "returned" && item(r, "A2").state === "agreed", "một người trả lại là bị trả lại, không theo số đông", JSON.stringify(r.count));
      const qs = await call("POST", `${P}/notes`, { cookie: RV.cookie, body: { processId: pr.data.id, stepId: st2.data.id, kind: "question", body: "Ai duyệt thay?" } });
      ok(item(await view(), "A2").state === "question" && (await say(BA.cookie, [a2], "agree")).status === 409, "còn điểm cần xác nhận thì chưa đồng ý được");
      await call("PATCH", `${P}/notes/${qs.data.id}`, { cookie: BA.cookie, body: { answer: "Trưởng ca" } });
      ok((await call("PATCH", U, { cookie: BA.cookie, body: { resend: true } })).status === 409, "chưa sửa gì thì không gửi lại");
      await call("PATCH", `${P}/steps/${st1.data.id}`, { cookie: BA.cookie, body: { detail: "Tối đa 5 cuốn", systemNote: "ĐẠT" } });
      r = await view();
      ok(item(r, "A1").content.detail === null && item(r, "A1").editing === "changed" && !item(r, "A2").editing, "sửa bảng không đổi bản đang rà soát; báo có thay đổi chưa gửi");
      const again = await call("PATCH", U, { cookie: BA.cookie, body: { resend: true } });
      r = await view();
      const b1 = item(r, "A1");
      ok(again.data.changed === 1 && b1.version === 2 && b1.state === "pending" && b1.diff.detail?.[1] === "Tối đa 5 cuốn" && item(r, "A2").state === "agreed", "gửi lại: chỉ mục đã đổi phải xem lại, thấy chỗ khác", JSON.stringify([again.data, b1.state]));
      ok((await say(RV.cookie, [a1], "agree")).status === 409, "không quyết định được trên bản cũ");
      const st1n = await call("GET", `/api/admin/stats?project=${slug}`, { cookie: RV.cookie });
      ok(st1n.data.analysis?.[0]?.reviewMine === 1, "tổng quan nhắc đúng số mục chờ mình", JSON.stringify(st1n.data.analysis?.[0]?.reviewMine));
      await say(RV.cookie, [b1], "agree");
      await say(BA.cookie, [b1], "agree");
      ok((await call("PATCH", `/api/admin/projects/${slug}-b/reviews/${rw.data.id}`, { cookie, body: { close: true } })).status === 404 && (await call("GET", `/api/admin/projects/${slug}-b/reviews/${rw.data.id}`, { cookie })).status === 404, "không với được sang vòng của dự án khác");
      ok((await call("PATCH", U, { cookie: RV.cookie, body: { close: true } })).status === 403 && (await call("PATCH", U, { headers: bearer, body: { close: true } })).status === 403, "người rà soát và AI không chốt được vòng");
      const cl = await call("PATCH", U, { cookie: BA.cookie, body: { close: true } });
      ok(cl.status === 200 && cl.data.approved.join() === "1", "chốt vòng: quy trình đủ đồng ý thì được duyệt", JSON.stringify(cl.data));
      ok((await say(RV.cookie, [b1], "return", "Đổi ý")).status === 409, "chốt rồi không đổi quyết định được");
      const badge = async () => (await call("GET", `${P}/process`, { cookie: RV.cookie })).data.reviews[pr.data.id]?.state;
      const before = await badge();
      await call("PATCH", `${P}/steps/${st2.data.id}`, { cookie: BA.cookie, body: { move: "down" } });
      ok(before === "approved" && (await badge()) === "changed", "bảng ghi đã duyệt; đảo thứ tự bước thì báo đã sửa sau khi duyệt", before);
      const w2 = await call("POST", V0, { cookie: BA.cookie, body: { ...body, name: "Vòng 2" } });
      const U2 = `${V0}/${w2.data.id}`;
      const g2 = (await call("GET", U2, { cookie: BA.cookie })).data.review;
      // Bỏ một bước phải được đồng ý, không tự biến mất; so với bản chính người đó đã xem.
      const all2 = g2.entries[0].items;
      const sayIn = (cookie, list, verdict = "agree") => call("POST", `${U2}/decisions`, { cookie, body: { items: list.map((i) => ({ id: i.id, version: i.version })), verdict } });
      await sayIn(RV.cookie, all2);
      await sayIn(BA.cookie, all2);
      const tmp = await call("POST", `${P}/steps`, { cookie: BA.cookie, body: { processId: pr.data.id, code: "A3", actor: "Thủ thư", action: "Thu hồi" } });
      const see = async () => (await call("GET", U2, { cookie: RV.cookie })).data.review.entries[0].items;
      const find = (l, c) => l.find((i) => i.content.code === c && i.stepId);
      await call("PATCH", U2, { cookie: BA.cookie, body: { resend: true } });
      let l2 = await see();
      ok(find(l2, "A3")?.state === "pending" && l2.find((i) => !i.stepId).state === "pending" && find(l2, "A1").state === "agreed", "thêm bước: bước mới và thứ tự bước phải xem lại, bước cũ giữ quyết định");
      await sayIn(RV.cookie, l2.filter((i) => i.state === "pending"));
      await sayIn(BA.cookie, l2.filter((i) => i.state === "pending"));
      await call("DELETE", `${P}/steps/${tmp.data.id}`, { cookie: BA.cookie });
      const rs3 = await call("PATCH", U2, { cookie: BA.cookie, body: { resend: true } });
      l2 = await see();
      ok(rs3.data.dropped === 1 && find(l2, "A3")?.removed && find(l2, "A3").state === "pending", "bỏ một bước: vẫn phải được đồng ý", JSON.stringify(rs3.data));
      for (const deadline of ["3 ngày", "4 ngày"]) { await call("PATCH", `${P}/steps/${st1.data.id}`, { cookie: BA.cookie, body: { deadline } }); await call("PATCH", U2, { cookie: BA.cookie, body: { resend: true } }); }
      const dA1 = find(await see(), "A1");
      ok(dA1.diffMine && dA1.diff.deadline?.join() === "2 ngày,4 ngày", "gửi lại hai lần: thấy đủ khác biệt so với bản mình đã xem", JSON.stringify(dA1.diff));
      const out = g2.reviewers.map((x) => x.id);
      ok((await call("PATCH", U2, { cookie: BA.cookie, body: { removeReviewer: out[0] } })).status === 200 && (await call("PATCH", U2, { cookie: BA.cookie, body: { removeReviewer: out[1] } })).status === 409, "rút được người rà soát nhưng phải còn ít nhất một");
      const c2 = await call("PATCH", U2, { cookie: BA.cookie, body: { close: true } });
      ok(c2.data.approved?.length === 0 && c2.data.rest?.join() === "1" && (await badge()) === "rejected", "chốt khi chưa ai đồng ý thì không được duyệt", JSON.stringify(c2.data));
    }
    // Excel: tải về rồi nhập lại phải không đổi gì.
    for (const kind of ["process", "test"]) {
      const x = await fetch(`${HUB}${P}/sheet?kind=${kind}`, { headers: { Cookie: BA.cookie } });
      const file = new Blob([await x.arrayBuffer()]);
      const send = (apply, cookie, headers) => { const f = new FormData(); f.set("file", file, "a.xlsx"); f.set("kind", kind); f.set("round", "Đợt 1"); if (apply) f.set("apply", "1"); return call("POST", `${P}/sheet`, { cookie, headers, body: f }); };
      const dry = await send(false, BA.cookie);
      const c = dry.data.count ?? {};
      ok(x.status === 200 && dry.status === 200 && dry.data.dry === true && Object.values(c).every((n) => typeof n === "number" || (n.created === 0 && n.changed === 0)), `Excel ${kind}: tải về, nhập lại không đổi gì`, JSON.stringify(dry.data).slice(0, 400));
      ok((await send(true, T1.cookie)).status === 403 && (await send(true, BA.cookie)).status === 200, `Excel ${kind}: người kiểm thử không nhập được, BA nhập được`);
    }
    ok((await tv()).functions[0].results.length === 2, "nhập Excel không đè kết quả người kiểm đã ghi");
    {
      const f = new FormData();
      f.set("file", new Blob([await (await fetch(`${HUB}${P}/sheet?kind=test`, { headers: { Cookie: BA.cookie } })).arrayBuffer()]), "a.xlsx"); f.set("kind", "test"); f.set("round", "Đợt AI"); f.set("apply", "1");
      ok((await call("POST", `${P}/sheet`, { headers: bearer, body: f })).status === 403, "AI (token) không ghi được kết quả kiểm qua Excel");
    }
    const twice = await Promise.all([1, 2].map(() => call("POST", `${P}/functions`, { cookie: BA.cookie, body: { code: "F09", name: "Cùng lúc" } })));
    ok(twice.map((r) => r.status).sort().join() === "201,409", "hai người thêm cùng mã một lúc: một được, một báo trùng", JSON.stringify(twice.map((r) => r.status)));
    await call("DELETE", `${P}/functions/${twice.find((r) => r.status === 201)?.data.id}`, { cookie: BA.cookie });
    await call("PATCH", `${P}/rounds/${R}`, { cookie: BA.cookie, body: { closed: true } });
    ok((await put(T1.cookie, { verdict: "pass" })).status === 409, "đợt đã đóng thì không ghi thêm được");
    const an = (await call("GET", `/api/admin/stats?project=${slug}`, { cookie })).data.analysis;
    ok(an?.length === 1 && an[0].steps === 2 && an[0].stepsLinked === 1 && an[0].functions === 1 && an[0].withCases === 1 && an[0].tested === 1, "số liệu quy trình, kiểm thử ở bảng điều khiển", JSON.stringify(an));
  }

  ok((await call("DELETE", `/api/admin/me/tokens/${mkT.data.id}`, { cookie })).status === 200, "thu hồi token");
  ok((await call("GET", "/api/admin/projects", { headers: { Authorization: `Bearer ${AT}` } })).status === 401, "token đã thu hồi mất hiệu lực ngay");

} catch (e) {
  failures.push("NGOẠI LỆ: " + (e.stack || e));
  console.error(e);
} finally {
  // dọn dự án tạm
  try {
    const l = await call("POST", "/api/admin/login", { body: { email: EMAIL, password: PASS } });
    const c = l.res.headers.get("set-cookie")?.split(";")[0];
    await call("DELETE", `/api/admin/projects/${slug}`, { cookie: c, body: { confirm: slug } });
    await call("DELETE", `/api/admin/projects/${slug}-b`, { cookie: c, body: { confirm: `${slug}-b` } });
    for (const u of (await call("GET", "/api/admin/users", { cookie: c })).data.users || []) if (/^smoke-.*@example\.com$/.test(u.email)) await call("DELETE", `/api/admin/users/${u.id}`, { cookie: c });
    const keys = (await call("GET", "/api/admin/keys", { cookie: c })).data.keys || [];
    for (const k of keys.filter((k) => k.label === "operator-smoke" && !k.revokedAt)) await call("DELETE", `/api/admin/keys/${k.id}`, { cookie: c });
  } catch {}
  server.close();
}
console.log(`\n${passed} đạt, ${failures.length} lỗi`);
if (failures.length) { console.log(failures.map((f) => " - " + f).join("\n")); process.exit(1); }
