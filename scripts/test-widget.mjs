#!/usr/bin/env node
/**
 * Kiểm thử widget.js trong DOM giả với hub giả: `npm run test:widget`, không cần hub hay trình duyệt.
 * Tập trung vào phần cấu hình theo dự án: kiểu hiển thị, ô trong biểu mẫu, ai/ở đâu thấy, quy tắc theo trang.
 */
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const src = fs.readFileSync("public/widget.js", "utf8");
let passed = 0;
const failures = [];
const ok = (c, name, extra = "") => { if (c) passed++; else failures.push(name); console.log(`${c ? "✓" : "✗"} ${name}${c ? "" : " " + extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = [{ id: "function", label: "Chức năng", kind: "function" }, { id: "content", label: "Nội dung", kind: "content" }, { id: "bug", label: "Báo lỗi", kind: "bug" }];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (role) => `x.${b64({ uid: "u1", role, exp: Math.floor(Date.now() / 1000) + 600 })}.y`;

/** Mở một trang giả có widget. `phone` đổi kết quả matchMedia; `items`/`awaiting` là dữ liệu hub trả về. */
async function page({ theme = {}, features = {}, path = "/", role = "USER", anon = false, phone = false, items = [], awaiting = [], html = "", init = {}, mode = "collect" } = {}) {
  const warns = [];
  const vc = new VirtualConsole();
  vc.on("warn", (...a) => warns.push(a.map((x) => x?.stack ?? String(x)).join(" ")));
  vc.on("jsdomError", (e) => warns.push(String(e)));
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url: `https://app.test${path}`, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const { window: w } = dom;
  const sent = [];
  w.matchMedia = (q) => ({ matches: /max-width/.test(q) ? phone : false, addEventListener() {}, removeEventListener() {} });
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.fetch = async (url, o = {}) => {
    const u = String(url).replace("https://hub.test/api/v1", "");
    const reply = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    if (u.startsWith("/config")) return reply({ slug: "p", mode, anonymousSubmit: anon, types: TYPES, theme, features, research: null });
    if (o.method === "POST" && u === "/feedback") { sent.push(JSON.parse(o.body)); return reply({ feedback: { id: "f1" } }, 201); }
    if (u === "/feedback") return reply({ items });
    if (u === "/feedback?summary=1") return reply({ awaitingIds: awaiting });
    return reply({}, 404);
  };
  w.eval(src);
  await w.FeedbackHub.init({ project: "p", hub: "https://hub.test", ...(anon ? {} : { getToken: () => token(role) }), ...init });
  await sleep(5);
  const P = {
    w, sent, warns,
    root: () => [...w.document.querySelectorAll("*")].map((e) => e.shadowRoot).find((r) => r?.querySelector(".fh")),
    $: (s) => P.root()?.querySelector(s),
    $$: (s) => [...(P.root()?.querySelectorAll(s) ?? [])],
    cls: () => P.$(".fh")?.className ?? "",
    fab: () => { const f = P.$(".fab"); return !!f && !f.hidden; },
    open: () => !!P.$(".drawer") && !P.$(".drawer").hidden,
    go: async (to) => { w.history.pushState(null, "", to); w.document.body.appendChild(w.document.createElement("i")); await sleep(200); },
    send: async () => { P.$("form").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true })); await sleep(20); },
    msg: () => P.$(".msg").textContent,
    done: () => { w.FeedbackHub.destroy(); w.close(); },
  };
  return P;
}
const seen = (el) => !!el && !el.hidden && !el.closest("[hidden]");

/* ── cấu hình cũ (hub chưa có khoá mới) chạy y như trước ── */
{
  const p = await page();
  ok(/\bpos-br\b.*\bd-drawer sz-md l-circle fs-r sd-r\b/.test(p.cls()) && p.fab(), "không có khoá mới: ngăn bên cạnh, nút tròn", p.cls());
  p.w.FeedbackHub.open(); await sleep(5);
  ok(seen(p.$("select")) && seen(p.$("input[maxlength='200']")) && seen(p.$("textarea[rows='3']")) && seen(p.$(".lsec")) && !p.$(".tabs") && !p.$(".scrim").hidden, "đủ ô như cũ, danh sách nằm dưới, có nền mờ");
  ok(p.$(".drawer").getAttribute("aria-modal") === "true" && p.$(".fab").textContent === "", "hộp chặn trang phía sau; nút không có chữ");
  await p.send();
  ok(p.sent.length === 0 && /tối thiểu 4 ký tự/.test(p.msg()), "thiếu tiêu đề thì không gửi");
  p.$("input[maxlength='200']").value = "Thêm nút lọc"; await p.send();
  ok(p.sent.length === 1 && p.sent[0].title === "Thêm nút lọc" && p.sent[0].type === "function" && p.sent[0].body === undefined, "gửi như cũ", JSON.stringify(p.sent));
  ok(p.open(), "gửi xong hộp vẫn mở");
  ok(p.warns.length === 0, "không có cảnh báo", p.warns.join("\n"));
  p.done();
}

/* ── kiểu hiển thị ── */
{
  const p = await page({ theme: { display: "dialog", size: "lg", launcher: "pill", backdrop: "off", position: "top-left", side: "right", label: "Góp ý" } });
  p.w.FeedbackHub.open(); await sleep(5);
  ok(["pos-tl", "d-dialog", "sz-lg", "l-pill", "fs-l", "sd-r"].every((c) => p.cls().split(" ").includes(c)), "theme đổi thành lớp hiển thị", p.cls());
  ok(p.$(".scrim").hidden && p.$(".drawer").getAttribute("aria-modal") === "false", "tắt nền mờ: không chặn trang phía sau");
  p.w.FeedbackHub.close();
  ok(p.$(".fab").textContent === "Góp ý", "nút dài có chữ");
  p.done();
  const q = await page({ theme: { display: "<img>", launcher: "x", size: "xxl" } });
  ok(/d-drawer sz-md l-circle/.test(q.cls()), "giá trị lạ → mặc định", q.cls()); q.done();
  const n = await page({ theme: { launcher: "none", display: "popover" }, html: "<span data-feedbackhub-launcher hidden></span>" });
  ok(!n.fab() && n.cls().includes("nofab") && !n.w.document.querySelector("[data-feedbackhub-launcher]").hidden, "không vẽ nút nổi, nút đặt trong trang vẫn hiện"); n.done();
  const d = await page({ theme: { display: "dialog", launcher: "tab" }, init: { display: "popover" } });
  ok(/d-popover/.test(d.cls()) && /l-tab/.test(d.cls()), "tuỳ chọn trong mã nhúng thắng cấu hình trên hub", d.cls()); d.done();
}

/* ── điện thoại: nút nổi lánh khi cuộn xuống ── */
{
  const scroller = (p, el, h = 3000, ch = 700) => { let y = 0; Object.defineProperties(el, { scrollHeight: { value: h, configurable: true }, clientHeight: { value: ch, configurable: true }, scrollTop: { get: () => y, set: (v) => { y = v; }, configurable: true } }); return (v) => { el.scrollTop = v; (el === p.w.document.documentElement ? p.w.document : el).dispatchEvent(new p.w.Event("scroll")); return p.cls().split(" ").includes("away"); }; };
  const p = await page({ phone: true, html: "<div id=khung></div><div id=nho></div>" });
  const doc = p.w.document, to = scroller(p, doc.scrollingElement ?? doc.documentElement);
  ok(to(300) && to(304) && !to(200), "cuộn xuống thì ẩn, nhích nhẹ không đổi, cuộn lên thì hiện");
  ok(to(900) && !to(2300) && to(900) === false && !to(0), "tới cuối hoặc đầu trang thì hiện");
  const inner = scroller(p, doc.getElementById("khung")), small = scroller(p, doc.getElementById("nho"), 900, 100);
  ok(!small(400) && inner(400) && !inner(100), "khung cuộn lớn cũng tính, khung nhỏ thì không");
  inner(500); p.w.FeedbackHub.open(); await sleep(5); p.w.FeedbackHub.close(); await sleep(5);
  ok(!p.cls().split(" ").includes("away"), "mở rồi đóng hộp thì nút hiện lại");
  p.done();
  const d = await page(); ok(!scroller(d, d.w.document.scrollingElement ?? d.w.document.documentElement)(500), "máy tính: cuộn không ẩn nút"); d.done();
}

/* ── ô trong biểu mẫu ── */
{
  const p = await page({ features: { titleField: false, bodyField: "hidden", typePicker: "buttons", defaultType: "bug", history: "off", intro: "Mời góp ý <b>nhé</b>", showPath: false, scopePicker: false, elementPicker: false } });
  p.w.FeedbackHub.open(); await sleep(5);
  ok(!p.$("input[maxlength='200']") && seen(p.$("textarea[rows='3']")), "tắt ô tiêu đề thì ô nội dung luôn còn");
  ok(p.$(".intro").textContent === "Mời góp ý <b>nhé</b>" && !p.$(".intro b"), "lời dẫn là chữ thuần, không phải HTML");
  ok(!p.$("select") && p.$$(".chips button").length === 3 && p.$(".chips [aria-pressed=true]").textContent === "Báo lỗi", "loại dạng hàng nút, chọn sẵn đúng");
  ok(!p.$(".lsec") && p.$(".hd-s").hidden, "không có danh sách đã gửi, không hiện đường dẫn");
  p.$("textarea[rows='3']").value = "ab"; await p.send();
  ok(p.sent.length === 0 && /mô tả góp ý/.test(p.msg()), "nội dung quá ngắn thì nhắc");
  p.$$(".chips button")[0].click();
  const long = "Trang danh sách lớp tải rất chậm khi có trên một trăm sinh viên và bộ lọc theo khoá không giữ lựa chọn\nChi tiết thêm";
  p.$("textarea[rows='3']").value = long; await p.send();
  ok(p.sent[0]?.type === "function" && p.sent[0].body === long && p.sent[0].title.length <= 91 && long.startsWith(p.sent[0].title.replace("…", "")), "tiêu đề lấy từ dòng đầu, cắt gọn", JSON.stringify(p.sent[0]));
  p.done();
}
{
  const p = await page({ features: { typePicker: "hidden", defaultType: "khong-con", bodyField: "required" } });
  p.w.FeedbackHub.open(); await sleep(5);
  ok(!p.$("select") && !p.$(".chips"), "ẩn ô chọn loại");
  p.$("input[maxlength='200']").value = "Có tiêu đề"; await p.send();
  ok(p.sent.length === 0, "mô tả bắt buộc: thiếu thì không gửi");
  p.$("textarea[rows='3']").value = "Có mô tả"; await p.send();
  ok(p.sent[0]?.type === "function", "loại chọn sẵn đã bị xoá → dùng loại đầu tiên"); p.done();
}
{
  const p = await page({ anon: true, features: { contactFields: "required" } });
  p.w.FeedbackHub.open(); await sleep(5);
  p.$("input[maxlength='200']").value = "Khách góp ý"; await p.send();
  ok(p.sent.length === 0 && /tên và email/.test(p.msg()), "khách: bắt buộc tên và email");
  p.$("input[autocomplete=name]").value = "An"; p.$("input[type=email]").value = "an@example.com"; await p.send();
  ok(p.sent[0]?.name === "An" && p.sent[0].email === "an@example.com", "khách: gửi kèm tên, email"); p.done();
  const q = await page({ anon: true, features: { contactFields: "off" } });
  q.w.FeedbackHub.open(); await sleep(5);
  q.$("input[maxlength='200']").value = "Khách góp ý"; await q.send();
  ok(!q.$("input[type=email]") && q.sent.length === 1 && q.sent[0].email === undefined, "khách: không hỏi liên hệ vẫn gửi được"); q.done();
}

/* ── thẻ "Đã gửi", tự đóng ── */
{
  const at = new Date().toISOString();
  const items = [{ id: "a1", title: "Cũ", status: "awaiting_user", kind: "function", createdAt: at, updatedAt: at }];
  const p = await page({ features: { history: "tab", afterSend: "close" }, items, awaiting: ["a1"] });
  p.w.FeedbackHub.open(); await sleep(10);
  ok(!seen(p.$("form")) && seen(p.$(".lsec")) && /1 chờ bạn/.test(p.$(".tabs").textContent), "có góp ý chờ trả lời → mở thẳng thẻ Đã gửi", p.$(".tabs")?.textContent);
  p.$$(".tabs button")[0].click();
  ok(seen(p.$("form")) && !seen(p.$(".lsec")), "chuyển sang thẻ Góp ý mới");
  p.$("input[maxlength='200']").value = "Đang viết dở";
  p.w.FeedbackHub.close(); p.w.FeedbackHub.open(); await sleep(5);
  ok(seen(p.$("form")) && p.$("input[maxlength='200']").value === "Đang viết dở", "đang viết dở thì mở lại đúng chỗ, không mất chữ");
  await p.send();
  ok(p.open() && /Cảm ơn/.test(p.msg()) && seen(p.$("form")), "gửi xong thấy lời cảm ơn");
  await sleep(2700);
  ok(!p.open(), "rồi hộp tự đóng"); p.done();
}

/* ── ai thấy, ở đâu ── */
{
  const vis = async (o) => { const p = await page(o); const v = p.fab(); p.done(); return v; };
  ok(!(await vis({ features: { visibleRoles: ["INSTRUCTOR"] } })) && (await vis({ role: "instructor", features: { visibleRoles: ["INSTRUCTOR"] } })), "chỉ vai trò được chọn thấy nút");
  ok(!(await vis({ features: { devices: "mobile" } })) && (await vis({ phone: true, features: { devices: "mobile" } })) && !(await vis({ phone: true, features: { devices: "desktop" } })), "lọc theo thiết bị");
  const p = await page({ features: { showPaths: ["/bai/*/doc"], hidePaths: ["/bai/9"], pageRules: [{ path: "/bai/7", hide: true }] } });
  const at = async (x) => { await p.go(x); return p.fab(); };
  ok(!p.fab() && (await at("/bai/1/doc")) && !(await at("/bai/1/thi")) && !(await at("/bai/9/doc")) && !(await at("/bai/7/doc")) && (await at("/bai/2/doc/x")), "showPaths, hidePaths và quy tắc ẩn đổi theo trang"); p.done();
}

/* ── quy tắc theo trang ── */
{
  const p = await page({ theme: { display: "drawer" }, features: { intro: "Chung", pageRules: [{ path: "/bai", theme: { display: "popover", launcher: "tab" }, features: { intro: "Bài học", titleField: false } }, { path: "/bai/thi", theme: { display: "sheet" } }] }, html: "<span data-feedbackhub-launcher hidden></span>" });
  ok(/d-drawer/.test(p.cls()) && p.$(".intro").textContent === "Chung", "trang thường: cấu hình chung");
  await p.go("/bai/3");
  ok(/d-popover.*l-tab/.test(p.cls()) && p.$(".intro").textContent === "Bài học" && !p.$("input[maxlength='200']"), "vào trang có quy tắc: dựng lại theo quy tắc", p.cls());
  ok([...p.w.document.querySelectorAll("*")].filter((e) => e.shadowRoot?.querySelector(".fh")).length === 1 && p.w.document.querySelector("[data-feedbackhub-launcher]").shadowRoot.querySelectorAll("button").length === 1, "chỉ có một widget, nút trong trang vẫn gắn");
  await p.go("/bai/thi/1");
  ok(/d-sheet/.test(p.cls()) && /l-circle/.test(p.cls()) && p.$(".intro").textContent === "Chung", "quy tắc cụ thể hơn thắng, không cộng dồn", p.cls());
  p.w.FeedbackHub.open(); await sleep(5);
  p.$("textarea[rows='3']").value = "đang gõ";
  await p.go("/khac");
  ok(p.open() && p.$("textarea[rows='3']").value === "đang gõ", "đang mở mà đổi trang: giữ nguyên, không mất chữ");
  p.w.FeedbackHub.close(); await sleep(200);
  ok(/d-sheet/.test(p.cls()), "đóng nhưng còn viết dở: vẫn giữ");
  p.$("textarea[rows='3']").value = ""; await p.go("/khac/2");
  ok(/d-drawer/.test(p.cls()), "hết viết dở thì về cấu hình chung", p.cls());
  ok(p.warns.length === 0, "không có cảnh báo", p.warns.join("\n"));
  p.done();
}

/* ── xem trước trong bảng điều khiển ── */
{
  const p = await page();
  let calls = 0; const f = p.w.fetch; p.w.fetch = (...a) => { calls++; return f(...a); };
  await p.w.FeedbackHub.init({ project: "x", preview: { mode: "collect", types: TYPES, theme: { display: "dialog" }, features: { history: "tab", visibleRoles: ["X"], devices: "mobile" } } });
  p.w.FeedbackHub.open(); await sleep(10);
  ok(p.open() && p.fab() && /Đã gửi \(2\)/.test(p.$(".tabs").textContent) && calls === 0, "xem trước: có dữ liệu mẫu, luôn hiện, không gọi mạng", `${calls}`);
  p.done();
}

console.log(`\n${passed} đạt, ${failures.length} lỗi`);
if (failures.length) console.log(failures.map((x) => " - " + x).join("\n"));
process.exit(failures.length ? 1 : 0);
