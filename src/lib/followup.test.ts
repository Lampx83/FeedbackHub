/** Kiểm thử quy tắc nhắc / tạm đóng: `npm run test:unit`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { CLOSE_NOTE, isAutoClosed, planFollowUp, remindText, type FollowUpInput } from "./followup";

const NOW = new Date("2026-12-22T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const cfg = { enabled: true, remindDays: 7, closeDays: 21 };
const ask = (d: number) => ({ id: "ask", role: "ai", createdAt: ago(d) });
const wait = (d: number) => ({ kind: "status", toStatus: "awaiting_user", detail: null, createdAt: ago(d) });
const reminded = (d: number) => ({ kind: "followup", toStatus: null, detail: { step: "remind", messageId: "rm" }, createdAt: ago(d) });
const f = (x: Partial<FollowUpInput>): FollowUpInput => ({ status: "awaiting_user", kind: "function", createdAt: ago(100), chats: [ask(10)], events: [wait(10)], ...x });

test("tắt, sai trạng thái hoặc là câu hỏi thì không làm gì", () => {
  assert.equal(planFollowUp(f({}), { ...cfg, enabled: false }, NOW), null);
  assert.equal(planFollowUp(f({ status: "pending" }), cfg, NOW), null);
  assert.equal(planFollowUp(f({ kind: "question" }), cfg, NOW), null);
});

test("nhắc sau đúng số ngày im lặng, tính từ lần mình hỏi chứ không từ ngày tạo", () => {
  assert.equal(planFollowUp(f({ chats: [ask(6)], events: [wait(6)] }), cfg, NOW), null);
  assert.deepEqual(planFollowUp(f({}), cfg, NOW), { step: "remind", waitedDays: 10, closeInDays: 11 });
});

test("người gửi nhắn sau cùng thì không nhắc họ", () => {
  assert.equal(planFollowUp(f({ chats: [ask(10), { id: "u", role: "user", createdAt: ago(9) }] }), cfg, NOW), null);
});

test("chỉ nhắc một lần; chính lời nhắc không đặt lại đồng hồ", () => {
  const chats = [ask(20), { id: "rm", role: "ai", createdAt: ago(10) }];
  assert.equal(planFollowUp(f({ chats, events: [wait(20), reminded(10)] }), cfg, NOW), null);
  const later = [ask(30), { id: "rm", role: "ai", createdAt: ago(10) }];
  assert.equal(planFollowUp(f({ chats: later, events: [wait(30), reminded(10)] }), cfg, NOW)?.step, "close");
});

test("im từ lâu trước khi bật: vẫn nhắc trước, cách ít nhất 7 ngày mới đóng", () => {
  assert.deepEqual(planFollowUp(f({ chats: [ask(90)], events: [wait(90)] }), cfg, NOW), { step: "remind", waitedDays: 90, closeInDays: 7 });
  assert.equal(planFollowUp(f({ chats: [ask(90)], events: [wait(90), reminded(3)] }), cfg, NOW), null);
});

test("không đặt ngày đóng thì không bao giờ đóng, và lời nhắc không doạ đóng", () => {
  const only = { ...cfg, closeDays: null };
  assert.equal(planFollowUp(f({ chats: [ask(90)], events: [wait(90), reminded(60)] }), only, NOW), null);
  assert.ok(!/đóng/.test(remindText(planFollowUp(f({}), only, NOW)!)));
});

test("mình hỏi lại câu mới sau lời nhắc cũ thì bắt đầu một vòng mới", () => {
  assert.equal(planFollowUp(f({ chats: [ask(40), { id: "b", role: "ai", createdAt: ago(8) }], events: [wait(40), reminded(30), wait(8)] }), cfg, NOW)?.step, "remind");
});

test("nhận ra góp ý do hub tạm đóng", () => {
  const close = { kind: "followup", detail: { step: "close" } };
  assert.ok(isAutoClosed("done", close));
  assert.ok(!isAutoClosed("pending", close) && !isAutoClosed("done", { kind: "status", detail: null }) && !isAutoClosed("done", null));
});

test("widget nhận ra ghi chú tạm đóng (không hỏi nghiệm thu)", () => {
  const re = /autoClosed = !item\.liveAt && \/(.+?)\/\.test/.exec(fs.readFileSync("public/widget.js", "utf8"));
  assert.ok(re && new RegExp(re[1]).test(CLOSE_NOTE));
});
