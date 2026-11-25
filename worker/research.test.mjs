/** Kiểm thử phần nghiên cứu của worker: node --test worker/research.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_POLICIES, classifyClarify, classifyExplain, isStructuredExplanation, parseRunOutput, parseVersion, policyText, promptHash, receivedForRun,
} from "./research.mjs";

test("parseRunOutput: mô hình THẬT từ modelUsage, mô hình chính đứng đầu", () => {
  const out = [
    "rác log",
    JSON.stringify({
      type: "result", is_error: false, duration_ms: 81234, num_turns: 17, result: "xong", total_cost_usd: 0.4321,
      usage: { input_tokens: 1200, output_tokens: 3400, cache_read_input_tokens: 99000 },
      modelUsage: { "claude-haiku-5-5": { outputTokens: 200 }, "claude-sonnet-5-5": { outputTokens: 3200 } },
    }),
  ].join("\n");
  const r = parseRunOutput(out);
  assert.deepEqual(r.models, ["claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.equal(r.durationMs, 81234);
  assert.equal(r.numTurns, 17);
  assert.equal(r.outputTokens, 3400);
  assert.equal(r.cacheReadTokens, 99000);
  assert.equal(r.costUsd, 0.4321);
  assert.equal(parseRunOutput("không phải json").ok, false);
  assert.deepEqual(parseRunOutput(JSON.stringify({ result: "x" })).models, [], "agent không khai modelUsage → rỗng, không bịa");
});

test("parseVersion", () => {
  assert.equal(parseVersion("2.1.3 (Claude Code)\n"), "2.1.3");
  assert.equal(parseVersion(""), null);
});

test("policyText: đối chứng = rỗng; nhánh can thiệp có nội dung; thí nghiệm lạ bỏ qua", () => {
  assert.deepEqual(policyText({ "clarify-v1": "act_now" }), { text: "", applied: { "clarify-v1": "act_now" } });
  const t = policyText({ "clarify-v1": "ask_first", "explain-v1": "structured", "la-v9": "x" });
  assert.match(t.text, /KHÔNG sửa mã/);
  assert.match(t.text, /Cách kiểm tra:/);
  assert.deepEqual(t.applied, { "clarify-v1": "ask_first", "explain-v1": "structured" });
  assert.deepEqual(policyText(undefined), { text: "", applied: {} });
  assert.ok(DEFAULT_POLICIES["clarify-v1"].ask_first.includes("{{feedbackId}}"));
});

test("promptHash đổi khi mẫu hoặc chính sách đổi", () => {
  assert.equal(promptHash("a", "b"), promptHash("a", "b"));
  assert.notEqual(promptHash("a", "b"), promptHash("a", "c"));
  assert.equal(promptHash("a", "").length, 16);
});

test("isStructuredExplanation / classifyExplain", () => {
  const s = "Đã đổi: tiêu đề A → B\nỞ đâu: Trang chủ\nCách kiểm tra: mở Trang chủ\nChưa làm: không";
  assert.ok(isStructuredExplanation(s));
  assert.ok(isStructuredExplanation("**Đã đổi:** x\n**Ở đâu:** y\n**Cách kiểm tra:** z"));
  assert.ok(!isStructuredExplanation("Đã đổi dòng chữ ở Trang chủ."));
  assert.equal(classifyExplain(["xin chào", s]), "structured_sent");
  assert.equal(classifyExplain(["Đã sửa xong."]), "standard_sent");
  assert.equal(classifyExplain([]), "standard_sent");
});

test("classifyClarify: chỉ lượt đầu, theo hành vi quan sát được", () => {
  assert.equal(classifyClarify({ firstRun: false, hasCommit: true }), null);
  assert.equal(classifyClarify({ firstRun: true, hasCommit: true, statusAfter: "awaiting_user", aiChatsAfterStart: 1 }), "code_without_asking");
  assert.equal(classifyClarify({ firstRun: true, hasCommit: false, statusAfter: "awaiting_user", aiChatsAfterStart: 1 }), "asked_before_code");
  assert.equal(classifyClarify({ firstRun: true, hasCommit: false, statusAfter: "awaiting_user", aiChatsAfterStart: 0 }), "no_action");
  assert.equal(classifyClarify({ firstRun: true, hasCommit: false, statusAfter: "rejected", aiChatsAfterStart: 1 }), "no_action");
});

test("receivedForRun: không tuân thủ được ghi đúng điều kiện thực nhận", () => {
  const start = new Date("2027-01-10T08:00:00Z");
  const msg = (body, m, kind = "chat") => ({ role: "ai", kind, body, createdAt: new Date(start.getTime() + m * 60000).toISOString() });
  // Được phân "hỏi trước" nhưng agent làm ngay (có commit) → thực nhận act_now
  const fb1 = { agentRuns: 0, status: "reviewing", research: { assigned: { "clarify-v1": "ask_first" }, received: {} }, messages: [msg("Đã xong", 5)] };
  assert.deepEqual(receivedForRun({ fb: fb1, runStartedAt: start, hasCommit: true, delivered: false }), [
    { key: "clarify-v1", arm: "act_now", how: "code_without_asking" },
  ]);
  // Được phân "làm ngay" nhưng agent hỏi lại → thực nhận ask_first
  const fb2 = { agentRuns: 0, status: "awaiting_user", research: { assigned: { "clarify-v1": "act_now" }, received: {} }, messages: [msg("Bạn muốn A hay B?", 2)] };
  assert.deepEqual(receivedForRun({ fb: fb2, runStartedAt: start, hasCommit: false, delivered: false }), [
    { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" },
  ]);
  // Tin cũ trước lượt chạy không tính; đã ghi rồi thì không ghi nữa
  const fb3 = { agentRuns: 0, status: "awaiting_user", research: { assigned: { "clarify-v1": "act_now" }, received: {} }, messages: [msg("cũ", -5)] };
  assert.equal(receivedForRun({ fb: fb3, runStartedAt: start, hasCommit: false })[0].how, "no_action");
  const fb4 = { ...fb2, research: { ...fb2.research, received: { "clarify-v1": { arm: "x" } } } };
  assert.deepEqual(receivedForRun({ fb: fb4, runStartedAt: start, hasCommit: false }), []);
  // Lượt thứ hai không ghi thí nghiệm hỏi lại
  assert.deepEqual(receivedForRun({ fb: { ...fb2, agentRuns: 1 }, runStartedAt: start, hasCommit: false }), []);
  // Giải thích: chỉ khi giao
  const fb5 = { agentRuns: 2, status: "reviewing", research: { assigned: { "explain-v1": "structured" }, received: {} }, messages: [msg("Đã sửa", 3)] };
  assert.deepEqual(receivedForRun({ fb: fb5, runStartedAt: start, hasCommit: true, delivered: false }), []);
  assert.deepEqual(receivedForRun({ fb: fb5, runStartedAt: start, hasCommit: true, delivered: true }), [
    { key: "explain-v1", arm: "standard", how: "standard_sent" },
  ]);
  // Không thuộc nghiên cứu
  assert.deepEqual(receivedForRun({ fb: { research: null }, runStartedAt: start, hasCommit: true, delivered: true }), []);
});
