import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { DEFAULT_SKIP, HOLIDAY_FN, PAINTED, holidayScript } from "./holiday";

const BASE = "/feedbackhub";
const OFF = `le-hoi-off:${BASE}/`;

/** Chạy script trong <head> như trình duyệt: trả dấu data-mua và các tay nắm để đổi trạng thái rồi xét lại. */
function run(at: string, path = "/login", { search = "", off = null as string | null, framed = false, noStorage = false } = {}) {
  const attrs: Record<string, string> = {};
  const store: Record<string, string> = off ? { [OFF]: off } : {};
  const location = { pathname: BASE + path, search };
  class FakeDate extends Date { static now() { return Date.parse(at); } }
  const ctx: Record<string, unknown> = {
    document: { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, removeAttribute: (k: string) => { delete attrs[k]; } } },
    location, Date: FakeDate, addEventListener: () => {}, setTimeout: (f: () => void) => f(),
    localStorage: { getItem: (k: string) => { if (noStorage) throw new Error("chặn"); return store[k] ?? null; } },
  };
  ctx.window = ctx.self = ctx;
  ctx.top = framed ? {} : ctx;
  vm.runInNewContext(holidayScript(BASE), ctx);
  return { mua: () => attrs["data-mua"], location, store, again: () => (ctx[HOLIDAY_FN] as () => void)() };
}
const mua = (...a: Parameters<typeof run>) => run(...a).mua();

test("đúng khoảng ngày theo giờ Việt Nam, vắt qua năm mới", () => {
  assert.equal(mua("2026-12-14T16:59:59Z"), undefined); // 23:59 ngày 14/12
  assert.equal(mua("2026-12-14T17:00:00Z"), "noel"); // 0:00 ngày 15/12
  assert.equal(mua("2027-01-01T16:59:59Z"), "noel"); // 23:59 ngày 1/1
  assert.equal(mua("2027-01-01T17:00:00Z"), undefined);
  assert.equal(mua("2027-02-06T05:00:00Z"), undefined); // Tết: hub không đổi màu
});

test("người dùng đã tắt thì giữ màu gốc, kể cả sang tháng 1; mùa sau lại bật", () => {
  assert.equal(mua("2026-12-29T05:00:00Z", "/login", { off: "noel-2026" }), undefined);
  assert.equal(mua("2027-01-01T05:00:00Z", "/login", { off: "noel-2026" }), undefined);
  assert.equal(mua("2027-12-20T05:00:00Z", "/login", { off: "noel-2026" }), "noel");
  assert.equal(mua("2026-12-29T05:00:00Z", "/login", { noStorage: true }), "noel");
});

test("?le=: xem thử thắng ngày và nút tắt; ?le=0 hay dịp khác thì không đỏ", () => {
  assert.equal(mua("2026-07-01T05:00:00Z", "/login", { search: "?le=noel", off: "noel-2026" }), "noel");
  assert.equal(mua("2026-12-29T05:00:00Z", "/login", { search: "?a=1&le=0" }), undefined);
  assert.equal(mua("2026-12-29T05:00:00Z", "/login", { search: "?le=tet" }), undefined);
});

test("trang trả lời, nhập liệu và trang nằm trong khung không đổi màu", () => {
  const at = "2026-12-29T05:00:00Z";
  for (const p of ["/inbox", "/board/x", "/keys", "/users", "/account", "/projects/dgxl/settings", "/embed"]) assert.equal(mua(at, p), undefined, p);
  for (const p of ["", "/", "/login", "/projects/dgxl"]) assert.equal(mua(at, p), "noel", p);
  assert.equal(mua(at, "/login", { framed: true }), undefined);
});

test("chuyển trang hoặc bấm tắt không tải lại: dấu gỡ ra và gắn lại đúng lúc", () => {
  const r = run("2026-12-29T05:00:00Z", "/");
  r.location.pathname = `${BASE}/inbox`; r.again();
  assert.equal(r.mua(), undefined);
  r.location.pathname = `${BASE}/`; r.again();
  assert.equal(r.mua(), "noel");
  r.store[OFF] = "noel-2026"; r.again();
  assert.equal(r.mua(), undefined);
});

test("khớp với le-hoi.js: ngày, danh sách bỏ qua, khoá tắt; màu có trong globals.css", () => {
  const lh = readFileSync("public/le-hoi.js", "utf8");
  const skip = lh.match(/var SKIP = \/(.+)\/i;/)?.[1];
  assert.equal(skip, DEFAULT_SKIP);
  assert.ok(lh.includes('var OFF_KEY = "le-hoi-off"') && lh.includes('OFF_KEY += ":" + new URL(script.src).pathname.replace(/[^/]*$/, "")'));
  assert.ok(lh.includes('return ev.id + "-" + (ev.id === "noel" && d.m === 1 ? d.y - 1 : d.y)'));
  const css = readFileSync("src/app/globals.css", "utf8");
  for (const [id, a, b] of PAINTED) {
    assert.ok(lh.includes(`{ id: "${id}", when: span(${a}, ${b})`), id);
    assert.ok(css.includes(`html[data-mua="${id}"]`), id);
  }
  assert.ok(!/[{,]\s*trang:/.test(readFileSync("public/le-hoi-rieng.js", "utf8")), "màu trang không được quay lại khóa trang");
});

test("script nhỏ và không đóng thẻ sớm", () => {
  assert.ok(!holidayScript(BASE).includes("<"+"/"));
  assert.ok(holidayScript(BASE).length < 1536, String(holidayScript(BASE).length));
});
