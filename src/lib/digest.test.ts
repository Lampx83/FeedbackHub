/** Kiểm thử phần thuần của tin tóm tắt buổi sáng: `npm run test:unit` (không cần DB). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { composeDigest, vnDate, type DigestStats } from "./digest";

const NOW = new Date("2026-12-09T00:05:00Z"); // 07:05 ngày 09/12 giờ Việt Nam
const stats: DigestStats = {
  projects: [
    { id: "p1", slug: "vidgen", name: "Vidgen" },
    { id: "p2", slug: "dgxl", name: "DGXL" },
    { id: "p3", slug: "limio", name: "Limio" },
  ],
  created: [
    { projectId: "p1", title: "  bỏ nút\n dùng lại mô tả " },
    { projectId: "p3", title: "Tính năng zoom" },
  ],
  replies: [{ projectId: "p2" }, { projectId: "p1" }],
  open: new Map([
    ["p1", { total: 4, unapproved: 3 }],
    ["p2", { total: 8, unapproved: 8 }],
    ["p3", { total: 3, unapproved: 3 }],
  ]),
};

test("ngày theo giờ Việt Nam, không theo UTC", () => {
  assert.deepEqual(vnDate(new Date("2026-12-08T20:30:00Z")), { label: "09/12", key: "2026-12-09" });
  assert.deepEqual(vnDate(new Date("2026-12-09T16:59:00Z")), { label: "09/12", key: "2026-12-09" });
});

test("quản trị toàn hub thấy số liệu mọi dự án", () => {
  const m = composeDigest(stats, "all", NOW)!;
  assert.equal(m.tag, "digest-2026-12-09");
  assert.match(m.title, /sáng 09\/12/);
  assert.match(m.body, /2 góp ý mới, 2 tin nhắn mới/);
  assert.match(m.body, /Còn mở: 15 \(chưa duyệt 14\)/);
  assert.match(m.body, /DGXL 8 · Vidgen 4 · Limio 3/);
  assert.match(m.body, /Mới nhất: bỏ nút dùng lại mô tả \(Vidgen\)/);
});

test("thành viên dự án chỉ thấy dự án của mình", () => {
  const m = composeDigest(stats, new Set(["p3"]), NOW)!;
  assert.match(m.body, /1 góp ý mới, 0 tin nhắn mới/);
  assert.match(m.body, /Còn mở: 3 \(chưa duyệt 3\)/);
  assert.ok(!/DGXL|Vidgen/.test(m.body), "không lộ tên dự án khác");
  assert.equal(composeDigest(stats, new Set(), NOW), null);
});

test("không có gì thì vẫn có tin, nói rõ là trống", () => {
  const m = composeDigest({ ...stats, created: [], replies: [], open: new Map() }, "all", NOW)!;
  assert.match(m.body, /Không có góp ý mới/);
});

test("tiêu đề dài bị cắt, xuống dòng bị gộp", () => {
  const long = "x".repeat(300);
  const m = composeDigest({ ...stats, created: [{ projectId: "p1", title: `a\nb ${long}` }] }, "all", NOW)!;
  const line = m.body.split("\n").find((l) => l.startsWith("Mới nhất"))!;
  assert.ok(line.length < 140 && line.includes("…") && !line.includes("\n"));
});

test("việc cần xem đứng trước số liệu, chỉ trong dự án được phép", () => {
  const full: DigestStats = {
    ...stats,
    needs: [
      { projectId: "p1", title: "Lỗi xuất video", reason: "late", days: 6 },
      { projectId: "p2", title: "Đề thi", reason: "replied", days: 0 },
      { projectId: "p1", title: "Thêm giọng đọc", reason: "urgent", days: 1 },
      { projectId: "p1", title: "Phụ đề", reason: "late", days: 4 },
    ],
    silent: new Map([["p1", 2], ["p3", 1]]),
    issues: [{ projectId: "p2", text: "AI tự động im 3 ngày" }],
  };
  const all = composeDigest(full, "all", NOW)!;
  const lines = all.body.split("\n");
  assert.match(all.title, /4 việc cần xem/);
  assert.equal(lines[0], "⚠️ DGXL: AI tự động im 3 ngày");
  assert.equal(lines[1], "• Vidgen: Lỗi xuất video (chưa ai trả lời, 6 ngày)");
  assert.equal(lines[4], "… và 1 việc nữa");
  assert.match(all.body, /3 góp ý chờ người gửi trả lời đã lâu/);
  const one = composeDigest(full, new Set(["p3"]), NOW)!;
  assert.ok(!/DGXL|Vidgen|việc cần xem/.test(one.title + one.body), "không lộ dự án khác");
  assert.match(one.body, /1 góp ý chờ người gửi/);
});
