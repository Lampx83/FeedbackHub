import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { layoutFlow, statusFromNote, stepSystemStatus } from "./process";
import { dateIn, parseDevState, parsePresence, parseProcessSheets, parseTestSheets, parseVerdict, processSheets, splitCell, testSheets } from "./sheet-import";
import { functionStatus, isConflict, needsRecheck, verdictFromCases } from "./testing";
import { colName, readXlsx, writeXlsx, XlsxError } from "./xlsx";

const HEAD = ["STT", "NỘI DUNG", "HIỆN TRẠNG IT ÁP DỤNG", "GHI CHÚ", "Mô tả", "Người mượn", "Thủ thư", "Mô tả chung", "Đánh dấu", "Mô tả bước thao tác", "Nguồn", "Cần xác nhận", "XÁC NHẬN TRÊN HỆ THỐNG 20260105", "An comment\n06/01/2026", "Cột lạ"];
const table = {
  name: "Bảng",
  rows: [
    ["THƯ VIỆN THỬ"], [], HEAD,
    ["MƯỢN TRẢ"],
    ["1.0", "MƯỢN SÁCH\n- Đăng ký\n- Duyệt", "Làm tay", "", "TT 1001\nKhai báo hạn mức mượn.", "NM1001\nĐăng ký mượn sách trên mạng.\nChọn tối đa 3 cuốn.\nNM1002\nXem lịch hẹn", "Không tham gia", "NM1001\nĐăng ký mượn (lặp lại)", "Sửa", "Tóm tắt", "Bảng gốc", "Mượn tối đa mấy cuốn?", "ĐẠT MỘT PHẦN: có đăng ký", "Nên cho 5 cuốn", ""],
    ["1+", "[BỔ SUNG] B2a — Kiểm tra thẻ còn hạn", "", "", "", "", "", "", "Bổ sung", "Thủ thư: quét thẻ trước khi duyệt.", "Họp", "", "CHƯA CÓ tự động"],
    ["1!", "[THỪA?] Giữ bản cứng phiếu mượn", "", "", "", "", "", "", "Thừa", "Sau khi trả: bỏ phiếu."],
  ],
};

test("xlsx: ghi rồi đọc lại đúng chữ Việt, xuống dòng, ký tự đặc biệt; công thức chỉ là chữ", () => {
  const rows = [["Tên", "Số"], ["Đỗ <A> & \"B\"\ndòng 2", 12.5], [null, "=1+1"], ["a\u0001b", { v: "Đạt", s: "green" as const }]];
  const [s, t] = readXlsx(writeXlsx([{ name: "Một/Hai:*", rows }, { name: "Một Hai", rows: [["x"]] }]));
  assert.deepEqual(s.rows, [["Tên", "Số"], ["Đỗ <A> & \"B\"\ndòng 2", "12.5"], ["", "=1+1"], ["ab", "Đạt"]]);
  assert.notEqual(s.name, t.name);
  assert.equal(colName(27), "AB");
});

test("xlsx: tệp rác, tệp quá lớn và bom nén bị từ chối", () => {
  assert.throws(() => readXlsx(Buffer.from("không phải zip")), XlsxError);
  assert.throws(() => readXlsx(Buffer.alloc(9 * 1024 * 1024)), XlsxError);
  // Đổi nội dung một tệp trong gói thành 200 MB số 0 đã nén: phải dừng ở trần giải nén.
  const bomb = deflateRawSync(Buffer.alloc(200 * 1024 * 1024));
  const name = Buffer.from("xl/workbook.xml");
  const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(name.length, 26);
  const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(bomb.length, 20); d.writeUInt16LE(name.length, 28);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 10); e.writeUInt32LE(30 + name.length + bomb.length, 16);
  assert.throws(() => readXlsx(Buffer.concat([h, name, bomb, d, name, e])), /giải nén/);
});

test("bảng quy trình của nhóm BA: mục, bước theo vai trò, dòng bổ sung và dòng thừa", () => {
  const { processes: [p, ...rest], warnings } = parseProcessSheets([table]);
  assert.equal(rest.length, 0);
  assert.equal(p.code, "1");
  assert.equal(p.name, "MƯỢN SÁCH");
  assert.equal(p.section, "MƯỢN TRẢ");
  assert.equal(p.mark, "edit");
  assert.deepEqual(p.steps.map((s) => [s.code, s.actor, s.mark]), [["NM1001", "Người mượn", null], ["NM1002", "Người mượn", null], ["B2a", "Thủ thư", "add"], [null, null, "remove"]]);
  assert.equal(p.steps[0].action, "Đăng ký mượn sách trên mạng.");
  assert.match(p.steps[0].detail!, /tối đa 3 cuốn/);
  assert.deepEqual(p.notes.map((n) => [n.kind, n.author, n.at?.slice(0, 10) ?? null]), [["question", "Bảng Excel", null], ["comment", "An", "2026-01-06"]]);
  assert.match(warnings.join(" "), /Cột lạ/);
});

test("mã ở cột Mô tả được gán vai trò theo tiền tố khi cột vai trò có dùng tiền tố đó", () => {
  const rows = table.rows.map((r) => [...r]);
  rows[4][6] = "TT1002\nDuyệt phiếu";
  const [p] = parseProcessSheets([{ name: "x", rows }]).processes;
  assert.deepEqual(p.steps.slice(0, 1).map((s) => [s.code, s.actor]), [["TT 1001", "Thủ thư"]]);
});

test("tách ô theo mã đứng đầu dòng; không nhầm mã tài liệu", () => {
  assert.deepEqual(splitCell("Lời dẫn\nKV01\nPhân công\nKV12A_02: Chọn"), [{ code: "KV01", text: "Phân công\nLời dẫn" }, { code: "KV12A_02", text: "Chọn" }]);
  assert.deepEqual(splitCell("QT-MS-12 / M2\nGiao việc"), [{ code: null, text: "QT-MS-12 / M2\nGiao việc" }]);
});

test("xuất bảng quy trình ra Excel rồi nhập lại: giữ nguyên bước, bước tiếp, đánh dấu, chức năng", () => {
  const step = { code: "A1", actor: "Người mượn", action: "Đăng ký", detail: null, input: "Thẻ", output: "Phiếu", deadline: "1 ngày", nextCodes: ["A2", "A3"], rejectTo: "A0", mark: "add", source: "Họp", systemNote: null, system: "Chưa rõ", functions: ["F01.01"], notes: [] };
  const out = writeXlsx(processSheets([{ code: "1", name: "Mượn", section: "Nhóm", description: "Mô tả", mark: "edit", source: null, systemNote: null, notes: [], steps: [step] }]));
  const { processes: [p], warnings } = parseProcessSheets(readXlsx(out));
  assert.deepEqual(warnings, []);
  assert.equal(p.mark, "edit");
  assert.equal(p.description, "Mô tả");
  const [s] = p.steps;
  assert.deepEqual([s.code, s.actor, s.action, s.input, s.output, s.deadline, s.nextCodes, s.rejectTo, s.mark, s.functionCodes], ["A1", "Người mượn", "Đăng ký", "Thẻ", "Phiếu", "1 ngày", ["A2", "A3"], "A0", "add", ["F01.01"]]);
});

test("bảng kiểm thử: mỗi trang là một người kiểm; xuất ra nhập lại không đổi", () => {
  const H = ["Mã chức năng", "Tên chức năng", "Tài khoản sử dụng", "Trạng thái (Có chức năng hay chưa)", "Dữ liệu (Thiếu thông tin gì)", "Hoạt động (Thao tác gì chưa có)", "Hoạt động lỗi (…)", "Đề xuất (…)", "Tình trạng sau 01/01/2026", "Phản hồi của nhóm phát triển", "Cách kiểm tra lại", "SV kiểm tra lại (Đạt / Chưa đạt / Không kiểm được)", "Ghi chú của SV", "Kiểm chéo"];
  const r = parseTestSheets([
    { name: "Hướng dẫn", rows: [["abc"]] },
    { name: "KT TV Bình", rows: [H, ["F01.01", "Đăng nhập", "Bạn đọc", "Một phần", "\u00a0", "Thiếu nút", "-", "Thêm", "ĐÃ SỬA (2/1)", "Đã thêm nút", "Bấm nút", "Chưa đạt", "Vẫn thiếu", "Lệch số"]] },
  ]);
  assert.equal(r.functions[0].devState, "fixed");
  assert.equal(r.functions[0].groupName, "F01");
  const [t] = r.testers;
  assert.equal(t.name, "Bình");
  assert.deepEqual(t.results[0], { functionCode: "F01.01", presence: "partial", verdict: "fail", missingData: null, missingAction: "Thiếu nút", errorText: null, suggestion: "Thêm", note: "Vẫn thiếu\n\nKiểm chéo: Lệch số" });
  assert.match(r.warnings.join(), /Hướng dẫn/);
  const out = testSheets({ functions: [{ ...r.functions[0], status: "fail" }], testers: [{ name: "Bình", results: new Map([["F01.01", t.results[0]]]) }] });
  const back = parseTestSheets(readXlsx(writeXlsx(out)));
  assert.deepEqual(back.testers, [{ name: "Bình", results: t.results }]);
  assert.equal(back.functions[0].devState, "fixed");
  assert.equal(back.functions[0].devReply, r.functions[0].devReply);
});

test("kiểm thử: mã lặp chỉ lấy dòng đầu; hai trang trùng tên rút gọn vẫn là hai người", () => {
  const H = ["Mã chức năng", "Tên chức năng", "Trạng thái"];
  const r = parseTestSheets([{ name: "KT SV1 An", rows: [H, ["A.1", "x", "Có"], ["a.1", "x", "Chưa có"]] }, { name: "KT SV2 An", rows: [H, ["A.1", "x", "Có"]] }]);
  assert.deepEqual(r.testers.map((t) => [t.name, t.results.length, t.results[0].presence]), [["KT SV1 An", 1, "yes"], ["KT SV2 An", 1, "yes"]]);
  assert.match(r.warnings.join(), /a\.1 lặp lại/);
});

test("ô toàn dấu cách rất dài không làm treo máy chủ; ô rải rác không ngốn bộ nhớ", () => {
  const long = " ".repeat(32_000) + "x";
  const t0 = Date.now();
  parseProcessSheets([{ name: "x", rows: [HEAD, ...Array.from({ length: 200 }, (_, i) => [String(i + 1), long, "", "", long, long, long, long, long, long])] }]);
  parseTestSheets([{ name: "x", rows: [["Mã chức năng", "Tên chức năng", "Trạng thái", "Tình trạng"], ...Array.from({ length: 200 }, (_, i) => [`F${i}`, long, long, long])] }]);
  assert.ok(Date.now() - t0 < 3000, `mất ${Date.now() - t0} ms`);
  const far = Array.from({ length: 3000 }, () => [...Array<null>(199).fill(null), "x"]);
  assert.throws(() => readXlsx(writeXlsx([{ name: "a", rows: far }])), /quá nhiều ô/);
});

test("một người gắn tài khoản ở đợt sau được nhận ra dù tên khác", () => {
  const r = (testerId: string, testerName: string, testerAdminId: string | null, verdict: string, checkedAt: string) => ({ testerId, testerName, testerAdminId, roundId: testerId, verdict, presence: null, checkedAt });
  assert.equal(functionStatus([r("1", "An", "u1", "fail", "2026-01-01"), r("2", "Nguyễn An", "u1", "pass", "2026-01-02")]), "pass");
  assert.equal(functionStatus([r("1", "An", null, "fail", "2026-01-01"), r("2", "An", "u1", "pass", "2026-01-02")]), "pass");
  assert.equal(functionStatus([r("1", "An", null, "fail", "2026-01-01"), r("2", "Bình", "u1", "pass", "2026-01-02")]), "partial");
});

test("đọc nhãn kết quả, tình trạng, ngày", () => {
  assert.deepEqual(["Đạt", "Chưa đạt", "Không kiểm được", "Không đạt", "/", ""].map(parseVerdict), ["pass", "fail", "blocked", "fail", null, null]);
  assert.deepEqual(["Có", "Một phần", "Chưa có", ""].map(parsePresence), ["yes", "partial", "no", null]);
  assert.deepEqual(["ĐÃ SỬA MỘT PHẦN (30/11), chờ kiểm lại", "CHƯA XÂY, ngoài đợt này", "ĐÃ GHI NHẬN", "CHƯA SỬA, đã ghi nhận", "Đang sửa"].map(parseDevState), ["fixed", "out_of_scope", "open", "open", "fixing"]);
  assert.equal(dateIn("XÁC NHẬN 20261223"), "2026-12-23T00:00:00+07:00");
  assert.equal(dateIn("không có ngày 20269999"), null);
});

test("mức đáp ứng của hệ thống lấy từ câu ghi nhận, và từ kết quả kiểm khi đã có", () => {
  assert.deepEqual(["XÁC NHẬN 18/12 — ĐẠT MỘT PHẦN: 1) Tạo đợt: ĐẠT", "XÁC NHẬN — CHƯA CÓ tự động", "1) Import: ĐẠT. 2) API: CHƯA CÓ", "ghi chú khác", null, "Chưa có"].map(statusFromNote), ["partial", "no", "yes", "unknown", "unknown", "no"]);
  assert.equal(stepSystemStatus(["pass", "pass"], "CHƯA CÓ"), "yes");
  assert.equal(stepSystemStatus(["pass", "untested"], null), "partial");
  assert.equal(stepSystemStatus(["fail"], "ĐẠT"), "no");
  assert.equal(stepSystemStatus(["untested"], "ĐẠT"), "yes");
});

test("trạng thái chức năng, ô lệch ý, cần kiểm lại", () => {
  const r = (testerId: string, verdict: string | null, presence: string | null = null, checkedAt = "2026-01-01") => ({ testerId, roundId: "r", verdict, presence, checkedAt });
  assert.equal(functionStatus([]), "untested");
  assert.equal(functionStatus([r("a", "pass"), r("b", "pass")]), "pass");
  assert.equal(functionStatus([r("a", "pass"), r("b", "fail")]), "partial");
  assert.equal(functionStatus([r("a", "blocked"), r("b", null, "yes")]), "blocked");
  assert.equal(functionStatus([r("a", null, "yes")]), "untested");
  assert.equal(functionStatus([r("a", null, "no"), r("b", null, "no")]), "fail");
  // Cùng một người, đợt sau thay đợt trước.
  assert.equal(functionStatus([{ ...r("a1", "fail"), testerName: "An" }, { ...r("a2", "pass", null, "2026-02-01"), testerName: "An" }]), "pass");
  assert.equal(isConflict([r("a", "pass"), r("b", "fail")]), true);
  assert.equal(isConflict([r("a", "blocked"), r("b", "fail")]), false);
  assert.equal(isConflict([r("a", "pass", "yes"), r("b", null, "no")]), false);
  assert.equal(isConflict([r("a", null, "yes"), r("b", null, "no")]), true);
  const fixed = { devState: "fixed", fixedAt: "2026-01-02" };
  assert.equal(needsRecheck(fixed, r("a", "fail")), true);
  assert.equal(needsRecheck(fixed, r("a", "fail", null, "2026-01-03")), false);
  assert.equal(needsRecheck(fixed, r("a", "pass")), false);
  assert.equal(needsRecheck(fixed, r("a", null, "no", "2026-01-03")), true);
  assert.equal(needsRecheck({ devState: "open", fixedAt: null }, r("a", "fail")), false);
  assert.equal(verdictFromCases({ x: "pass", y: "fail" }, ["x", "y"]), "fail");
  assert.equal(verdictFromCases({ x: "pass" }, ["x", "y"]), null);
  assert.equal(verdictFromCases({ x: "pass", y: "blocked" }, ["x", "y"]), "blocked");
});

test("sơ đồ: nối theo khai báo, theo thứ tự khi chưa khai, vòng quay về không gây treo", () => {
  const s = (id: string, actor: string, code: string, o: Partial<{ nextCodes: string[]; rejectTo: string; mark: string }> = {}) => ({ id, actor, code, nextCodes: [], rejectTo: null, mark: "keep", ...o });
  const f = layoutFlow([s("1", "An", "A 1", { nextCodes: ["b2"] }), s("2", "Bình", "B2", { rejectTo: "A1" }), s("3", "An", "A3/A4", { nextCodes: ["A1", "Z9"] }), s("x", "An", "X", { mark: "remove" })]);
  assert.deepEqual(f.lanes, ["An", "Bình"]);
  assert.deepEqual(f.edges, [{ from: "1", to: "2", kind: "declared" }, { from: "2", to: "3", kind: "implied" }, { from: "2", to: "1", kind: "reject" }, { from: "3", to: "1", kind: "declared" }]);
  assert.deepEqual(f.nodes.map((n) => n.col), [0, 1, 2]);
  assert.deepEqual(f.missing, ["Z9"]);
  assert.equal(layoutFlow([]).cols, 0);
  // Chưa khai bước nào: không bịa luồng giữa các vai trò.
  const g = layoutFlow([s("1", "An", "A1"), s("2", "An", "A2"), s("3", "Bình", "B1")]);
  assert.deepEqual([g.undeclared, g.edges, g.nodes.map((n) => n.col)], [true, [{ from: "1", to: "2", kind: "implied" }], [0, 1, 0]]);
});
