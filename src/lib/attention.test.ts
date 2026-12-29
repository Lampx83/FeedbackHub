/** Kiểm thử phần thuần của "việc cần xem trước": `npm run test:unit`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionFor, attentionText, type AttentionInput } from "./attention";

const NOW = new Date("2026-12-22T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const f = (x: Partial<AttentionInput>): AttentionInput => ({ status: "pending", kind: "function", priority: null, createdAt: ago(0), chats: [], ...x });
const said = (role: string, d: number) => ({ role, createdAt: ago(d) });

test("chưa ai trả lời: lỗi và câu hỏi trễ sau 1 ngày, góp ý thường sau 3 ngày", () => {
  assert.equal(attentionFor(f({ kind: "bug", createdAt: ago(1) }), NOW)?.reason, "late");
  assert.equal(attentionFor(f({ kind: "question", createdAt: ago(1) }), NOW)?.reason, "late");
  assert.equal(attentionFor(f({ createdAt: ago(2) }), NOW), null);
  assert.equal(attentionFor(f({ createdAt: ago(3) }), NOW)?.days, 3);
});

test("mức gấp thì nêu ngay, không đợi trễ", () => {
  assert.equal(attentionFor(f({ priority: "urgent" }), NOW)?.reason, "urgent");
});

test("người gửi nhắn sau câu trả lời của mình → bóng ở phía mình", () => {
  const a = attentionFor(f({ status: "reviewing", chats: [said("ai", 4), said("user", 2)] }), NOW)!;
  assert.equal(a.reason, "replied");
  assert.equal(attentionText(a), "người gửi vừa trả lời, 2 ngày");
  assert.equal(attentionFor(f({ createdAt: ago(9), chats: [said("user", 4), said("ai", 2)] }), NOW), null, "mình nói sau cùng thì thôi");
});

test("chờ người gửi, đã từ chối mà không ai nhắn thêm: không phải việc của mình", () => {
  for (const status of ["awaiting_user", "rejected", "deploying"]) assert.equal(attentionFor(f({ status, kind: "bug", createdAt: ago(30) }), NOW), null);
});

test("nhắn thêm vào góp ý đã đóng: chỉ nêu trong 14 ngày", () => {
  assert.equal(attentionFor(f({ status: "rejected", chats: [said("ai", 5), said("user", 1)] }), NOW)?.reason, "replied");
  assert.equal(attentionFor(f({ status: "rejected", chats: [said("user", 5), said("ai", 1)] }), NOW), null);
  assert.equal(attentionFor(f({ status: "done", chats: [said("ai", 5), said("user", 1)] }), NOW)?.reason, "replied");
  assert.equal(attentionFor(f({ status: "done", chats: [said("ai", 30), said("user", 20)] }), NOW), null);
});

test("xếp hạng: gấp > lỗi > góp ý thường", () => {
  const s = (x: Partial<AttentionInput>) => attentionFor(f({ createdAt: ago(5), ...x }), NOW)!.score;
  assert.ok(s({ priority: "urgent" }) > s({ kind: "bug" }) && s({ kind: "bug" }) > s({}));
});
