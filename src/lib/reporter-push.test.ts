/** Kiểm thử logic thông báo đẩy cho người góp ý: `npm run test:unit` (không cần DB, không cần mạng). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deliverVia, type PushSender } from "./push";
import {
  MAX_REPORTER_DEVICES,
  openLinkFor,
  pushToReporter,
  registerReporterDevice,
  reporterEventFor,
  reporterPayload,
  unregisterReporterDevice,
  type ReporterPushDeps,
  type ReporterSubRow,
  type ReporterSubStore,
} from "./reporter-push";

const project = { id: "p1", name: "iView" };
const fb = { id: "f1", projectId: "p1", reporterId: "thao", title: "Nút nộp bài bị mờ", pageUrl: "https://fit.neu.edu.vn/iview/exam/12?x=1#cu" };
const row = (id: string, reporterId: string, projectId = "p1"): ReporterSubRow => ({ id, projectId, reporterId, endpoint: `https://fcm.googleapis.com/wpush/${id}`, p256dh: "k", auth: "a" });

/* ───── chọn sự kiện ───── */
test("tin trả lời của quản trị/AI → báo; tin của chính người gửi, tiến trình, mốc hệ thống → không", () => {
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "admin", body: "Đã sửa" } })?.kind, "reply");
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "ai", kind: "chat", body: "Bạn muốn nút màu gì?" } })?.kind, "reply");
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "user", body: "cảm ơn" } }), null);
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "ai", kind: "progress", body: "đang đọc mã…" } }), null);
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "ai", kind: "system", body: "Đã dừng theo yêu cầu" }, from: "pending", to: "awaiting_user" }), null, "người gửi tự bấm dừng thì không tự báo mình");
  assert.equal(reporterEventFor({ feedbackKind: "bug", message: { role: "admin", body: "   " } }), null, "tin rỗng");
  assert.equal(reporterEventFor({ feedbackKind: "bug" }), null);
});

test("đổi trạng thái: xong / không thực hiện → báo; chuyển sang chờ người gửi kèm câu hỏi → báo loại 'cần trả lời'", () => {
  assert.equal(reporterEventFor({ feedbackKind: "function", from: "deploying", to: "done" })?.kind, "done");
  assert.equal(reporterEventFor({ feedbackKind: "function", from: "pending", to: "rejected", message: { role: "admin", body: "Ngoài phạm vi" } })?.kind, "rejected");
  assert.equal(reporterEventFor({ feedbackKind: "function", from: "reviewing", to: "awaiting_user", message: { role: "ai", body: "Trang nào?" } })?.kind, "awaiting");
  assert.equal(reporterEventFor({ feedbackKind: "function", from: "pending", to: "reviewing" }), null, "AI nhận việc: không báo");
  assert.equal(reporterEventFor({ feedbackKind: "function", from: "done", to: "done" }), null, "không đổi trạng thái thì không báo 'xong' lần nữa");
  assert.equal(reporterEventFor({ feedbackKind: "question", message: { role: "ai", body: "Đây là câu trả lời" } }), null, "hỏi đáp trong khung chat không báo");
});

/* ───── nội dung thông báo ───── */
test("nội dung ngắn, chỉ chứa tiêu đề của chính góp ý + đoạn đầu trả lời; mở đúng góp ý ở trang ứng dụng chủ", () => {
  const long = "Em đã sửa nút nộp bài.\n\n" + "rất dài ".repeat(100);
  const p = JSON.parse(reporterPayload(project, fb, { kind: "reply", snippet: long }));
  assert.match(p.title, /trả lời mới/);
  assert.ok(p.body.includes("«Nút nộp bài bị mờ»") && p.body.includes("Em đã sửa nút nộp bài."));
  assert.ok(p.body.length < 260, `body quá dài: ${p.body.length}`);
  assert.ok(!p.body.includes("\n\n"), "gộp khoảng trắng");
  assert.equal(p.url, "https://fit.neu.edu.vn/iview/exam/12?x=1#fh-open=f1", "giữ đường dẫn + query, thay phần # cũ");
  assert.equal(p.tag, "rp-f1");
  assert.equal(p.app, true);
});

test("liên kết: chỉ http(s), bỏ thông tin đăng nhập trong URL, thiếu thì về trang thiết lập của hub", () => {
  assert.equal(openLinkFor({ id: "a b", pageUrl: "https://x.test/p" }), "https://x.test/p#fh-open=a%20b");
  assert.ok(openLinkFor({ id: "f1", pageUrl: "javascript:alert(1)" }).endsWith("/notify"));
  assert.ok(openLinkFor({ id: "f1", pageUrl: "https://u:p@x.test/" }).endsWith("/notify"));
  assert.ok(openLinkFor({ id: "f1", pageUrl: null }).endsWith("/notify"));
  assert.ok(openLinkFor({ id: "f1", pageUrl: "không phải url" }).endsWith("/notify"));
});

/* ───── chọn người nhận ───── */
function fakeDeps(rows: ReporterSubRow[], opts: { configured?: boolean; sloppy?: boolean } = {}) {
  const sent: { ids: string[]; payload: string; ttl: number }[] = [];
  const deps: ReporterPushDeps = {
    configured: () => opts.configured ?? true,
    // `sloppy`: kho lưu trữ lỗi, trả cả đăng ký của người khác — logic phải tự lọc lại.
    findSubs: async (projectId, reporterId) => (opts.sloppy ? rows : rows.filter((r) => r.projectId === projectId && r.reporterId === reporterId)),
    send: async (subs, payload, ttl) => (sent.push({ ids: subs.map((s) => s.id), payload, ttl }), subs.length),
  };
  return { deps, sent };
}
const rows = [row("a1", "thao"), row("a2", "thao"), row("b1", "minh"), row("c1", "thao", "p2")];

test("chỉ gửi tới thiết bị của đúng người góp ý trong đúng dự án", async () => {
  const { deps, sent } = fakeDeps(rows);
  const n = await pushToReporter(project, fb, { kind: "reply", snippet: "ok" }, deps);
  assert.equal(n, 2);
  assert.deepEqual(sent[0].ids.sort(), ["a1", "a2"]);
  assert.equal(sent[0].ttl, 24 * 3600);
});

test("kho lưu trữ trả nhầm đăng ký của người/dự án khác thì vẫn không gửi cho họ", async () => {
  const { deps, sent } = fakeDeps(rows, { sloppy: true });
  await pushToReporter(project, fb, { kind: "reply", snippet: "ok" }, deps);
  assert.deepEqual(sent[0].ids.sort(), ["a1", "a2"]);
  assert.ok(!sent[0].payload.includes("minh"));
});

test("không gửi khi: chưa bật VAPID; góp ý thuộc dự án khác; không có thiết bị; lỗi gửi bị nuốt", async () => {
  const ev = { kind: "reply", snippet: "x" } as const;
  let r = fakeDeps(rows, { configured: false });
  assert.equal(await pushToReporter(project, fb, ev, r.deps), 0);
  r = fakeDeps(rows);
  assert.equal(await pushToReporter(project, { ...fb, projectId: "p2" }, ev, r.deps), 0, "dự án của góp ý ≠ dự án đang xử lý");
  assert.equal(await pushToReporter(project, { ...fb, reporterId: "" }, ev, r.deps), 0);
  assert.equal(await pushToReporter(project, { ...fb, reporterId: "nguoi-la" }, ev, r.deps), 0);
  assert.equal(r.sent.length, 0);
  const boom: ReporterPushDeps = { ...r.deps, send: async () => { throw new Error("mạng sập"); } };
  assert.equal(await pushToReporter(project, fb, ev, boom), 0, "không ném lỗi ra ngoài");
});

/* ───── dọn đăng ký hỏng ───── */
test("deliverVia: 404/410 và endpoint lạ bị dọn; lỗi tạm (500, mạng) giữ lại; trả đúng số đã gửi", async () => {
  const subs = [
    { id: "ok", endpoint: "https://fcm.googleapis.com/a", p256dh: "k", auth: "a" },
    { id: "gone410", endpoint: "https://fcm.googleapis.com/b", p256dh: "k", auth: "a" },
    { id: "gone404", endpoint: "https://updates.push.services.mozilla.com/c", p256dh: "k", auth: "a" },
    { id: "err500", endpoint: "https://fcm.googleapis.com/d", p256dh: "k", auth: "a" },
    { id: "neterr", endpoint: "https://fcm.googleapis.com/e", p256dh: "k", auth: "a" },
    { id: "evil", endpoint: "https://evil.example.com/f", p256dh: "k", auth: "a" },
  ];
  const calls: string[] = [];
  const send: PushSender = async (s) => {
    calls.push(s.id);
    if (s.id === "gone410") throw Object.assign(new Error("gone"), { statusCode: 410 });
    if (s.id === "gone404") throw Object.assign(new Error("nf"), { statusCode: 404 });
    if (s.id === "err500") throw Object.assign(new Error("x"), { statusCode: 500 });
    if (s.id === "neterr") throw new Error("ECONNRESET");
  };
  let purged: string[] = [];
  const sent = await deliverVia(send, async (ids) => { purged = ids; }, subs, "{}");
  assert.equal(sent, 1);
  assert.deepEqual(purged.sort(), ["evil", "gone404", "gone410"]);
  assert.ok(!calls.includes("evil"), "endpoint lạ không bao giờ được gọi tới (chống SSRF)");
});

test("deliverVia: không có gì hỏng thì không gọi purge; purge lỗi không làm hỏng kết quả", async () => {
  const good = [{ id: "ok", endpoint: "https://fcm.googleapis.com/a", p256dh: "k", auth: "a" }];
  let called = false;
  assert.equal(await deliverVia(async () => {}, async () => { called = true; }, good, "{}"), 1);
  assert.equal(called, false);
  const bad = [{ id: "g", endpoint: "https://fcm.googleapis.com/g", p256dh: "k", auth: "a" }];
  assert.equal(await deliverVia(async () => { throw Object.assign(new Error(), { statusCode: 410 }); }, async () => { throw new Error("db"); }, bad, "{}"), 0);
});

/* ───── đăng ký / huỷ: quyền truy cập ───── */
/** Kho trong bộ nhớ mô phỏng đúng ràng buộc của CSDL: endpoint duy nhất, thao tác luôn ràng theo (projectId, reporterId). */
function memStore() {
  const m = new Map<string, { projectId: string; reporterId: string; p256dh: string }>();
  const store: ReporterSubStore = {
    countOthers: async (w, ep) => [...m].filter(([e, v]) => v.projectId === w.projectId && v.reporterId === w.reporterId && e !== ep).length,
    upsert: async (w, d) => void m.set(d.endpoint, { ...w, p256dh: d.p256dh }),
    remove: async (w, ep) => { const v = m.get(ep); if (v && v.projectId === w.projectId && v.reporterId === w.reporterId) { m.delete(ep); return 1; } return 0; },
    count: async (w) => [...m.values()].filter((v) => v.projectId === w.projectId && v.reporterId === w.reporterId).length,
  };
  return { m, store };
}
const A = { projectId: "p1", reporterId: "thao" };
const B = { projectId: "p1", reporterId: "minh" };
const dev = (n: number) => ({ endpoint: `https://fcm.googleapis.com/wpush/${n}`, p256dh: "k", auth: "a" });

test("đăng ký: endpoint ngoài dịch vụ đẩy trình duyệt bị từ chối", async () => {
  const { store } = memStore();
  for (const endpoint of ["https://evil.example.com/x", "http://fcm.googleapis.com/x", "https://169.254.169.254/x", "https://fcm.googleapis.com.evil.com/x"]) {
    const r = await registerReporterDevice(store, A, { endpoint, p256dh: "k", auth: "a" });
    assert.equal(r.ok, false, endpoint);
  }
  assert.equal(await store.count(A), 0);
});

test("người A không huỷ được thiết bị của người B (kể cả biết endpoint), B không bị động tới", async () => {
  const { store } = memStore();
  await registerReporterDevice(store, A, dev(1));
  await registerReporterDevice(store, B, dev(2));
  assert.equal(await unregisterReporterDevice(store, A, dev(2).endpoint), 0);
  assert.equal(await unregisterReporterDevice(store, { projectId: "p2", reporterId: "minh" }, dev(2).endpoint), 0, "cùng uid nhưng dự án khác cũng không được");
  assert.equal(await store.count(B), 1);
  assert.equal(await unregisterReporterDevice(store, B, dev(2).endpoint), 1);
  assert.equal(await store.count(B), 0);
  assert.equal(await store.count(A), 1);
});

test("giới hạn số thiết bị mỗi người; đăng ký lại cùng thiết bị không tốn chỗ và không nhân đôi", async () => {
  const { store } = memStore();
  for (let i = 0; i < MAX_REPORTER_DEVICES; i++) assert.equal((await registerReporterDevice(store, A, dev(i))).ok, true);
  assert.equal((await registerReporterDevice(store, A, dev(99))).ok, false, "vượt giới hạn");
  assert.equal((await registerReporterDevice(store, A, dev(0))).ok, true, "đăng ký lại thiết bị cũ vẫn được");
  assert.equal(await store.count(A), MAX_REPORTER_DEVICES);
  assert.equal((await registerReporterDevice(store, B, dev(99))).ok, true, "giới hạn tính riêng từng người");
});
