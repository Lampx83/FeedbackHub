import assert from "node:assert/strict";
import { test } from "node:test";
import { contentDiff, itemState, needsGeneral, processApproved, processContent, sameContent, stepContent } from "./review";

const d = (reviewerId: string, verdict: string, version = 1, at = "2026-01-01T00:00:00Z") => ({ reviewerId, verdict, version, createdAt: at });

test("rà soát: mọi người đồng ý mới là đồng ý, một người trả lại là bị trả lại", () => {
  const st = (ds: ReturnType<typeof d>[], q = 0, who = ["a", "b"]) => itemState({ version: 1, decisions: ds }, who, q);
  assert.equal(st([]), "pending");
  assert.equal(st([d("a", "agree")]), "pending");
  assert.equal(st([d("a", "agree"), d("b", "agree")]), "agreed");
  assert.equal(st([d("a", "agree"), d("b", "return")]), "returned");
  assert.equal(st([d("a", "agree"), d("b", "agree")], 1), "question");
  assert.equal(st([d("a", "return")], 1), "returned");
  assert.equal(st([d("a", "agree"), d("b", "return")], 0, ["a"]), "agreed", "người đã rút không còn được tính");
  assert.equal(st([], 0, []), "pending", "không còn ai rà soát thì không tự thành đồng ý");
});

test("rà soát: quyết định cho bản cũ hết giá trị; đổi ý thì lấy lần sau", () => {
  assert.equal(itemState({ version: 2, decisions: [d("a", "agree", 1)] }, ["a"], 0), "pending");
  assert.equal(itemState({ version: 1, decisions: [d("a", "agree", 1, "2026-01-02T00:00:00Z"), d("a", "return", 1, "2026-01-01T00:00:00Z")] }, ["a"], 0), "agreed");
});

test("rà soát: so nội dung bỏ qua ghi chú nội bộ, rỗng = null = danh sách rỗng", () => {
  const s = { code: "A1", actor: "Thủ thư", action: "Duyệt", nextCodes: [], detail: null, mark: "keep", systemNote: "ĐẠT", source: "x" };
  assert.ok(sameContent(stepContent(s), stepContent({ ...s, detail: "", systemNote: "KHÔNG ĐẠT", source: "y" })));
  assert.deepEqual(contentDiff(stepContent(s), stepContent({ ...s, deadline: "2 ngày", nextCodes: ["A2"] })), { deadline: [null, "2 ngày"], nextCodes: [[], ["A2"]] });
  assert.equal(needsGeneral(processContent({ code: "1", name: "x", mark: "keep" }), 3), false);
  assert.equal(needsGeneral(processContent({ code: "1", name: "x", mark: "keep" }), 0), true);
  assert.equal(needsGeneral(processContent({ code: "1", name: "x", mark: "keep", rules: "TT 1" }), 3), true);
});

test("rà soát: quy trình chỉ được duyệt khi mọi mục đồng ý và không còn câu hỏi chung", () => {
  assert.equal(processApproved([], 0), false);
  assert.equal(processApproved(["agreed", "agreed"], 0), true);
  assert.equal(processApproved(["agreed"], 1), false);
  assert.equal(processApproved(["agreed", "pending"], 0), false);
});
