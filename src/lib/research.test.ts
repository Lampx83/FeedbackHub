/** Kiểm thử phần thuần của ghi dữ liệu nghiên cứu: `npm run test:unit` (không cần DB). */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignExperiments, bucket, checkReceived, parseResearch, pickArm, pseudonym, publicResearch, readFeedbackResearch,
  summarize, toCsv, withReceived, type ResearchConfig,
} from "./research";

const SALT = "muoi-thu-nghiem-0123456789";
const RAW = {
  enabled: true,
  consentVersion: "fh-research-v1",
  noticeUrl: "https://fit.neu.edu.vn/dieu-khoan#nghien-cuu",
  excludeRoles: ["hoc_sinh"],
  experiments: [
    { key: "clarify-v1", arms: ["act_now", "ask_first"], unit: "feedback", salt: SALT, kinds: ["function", "bug"] },
    { key: "explain-v1", arms: ["standard", "structured"], unit: "reporter", salt: SALT + "x" },
  ],
};
const cfg = parseResearch(RAW) as ResearchConfig;
const base = { reporterId: "u1", reporterRole: "sinh_vien", kind: "function", anonymous: false, optedOut: false, now: new Date("2027-01-10") };

test("parseResearch: tắt/hỏng → null; thí nghiệm sai bị bỏ", () => {
  assert.equal(parseResearch(null), null);
  assert.equal(parseResearch({ enabled: false, consentVersion: "v" }), null);
  assert.equal(parseResearch({ enabled: true }), null, "thiếu consentVersion");
  assert.equal(cfg.experiments.length, 2);
  const bad = parseResearch({ ...RAW, experiments: [{ key: "x", arms: ["a"], unit: "feedback", salt: SALT }, { key: "ok-1", arms: ["a1", "b1"], unit: "feedback", salt: "ngan" }] })!;
  assert.equal(bad.experiments.length, 0, "1 nhánh, muối ngắn đều bị bỏ");
  assert.equal(parseResearch({ ...RAW, noticeUrl: "javascript:alert(1)" })!.noticeUrl, null);
});

test("pickArm: tất định và cân bằng xấp xỉ 50/50 trên 4000 đơn vị", () => {
  const d = cfg.experiments[0];
  assert.equal(pickArm(d, "fb-123"), pickArm(d, "fb-123"));
  let ask = 0;
  for (let i = 0; i < 4000; i++) if (pickArm(d, `fb-${i}`) === "ask_first") ask++;
  assert.ok(ask > 1800 && ask < 2200, `ask_first = ${ask}`);
  const w = { ...d, weights: [3, 1] };
  let w1 = 0;
  for (let i = 0; i < 4000; i++) if (pickArm(w, `fb-${i}`) === "ask_first") w1++;
  assert.ok(w1 > 850 && w1 < 1150, `trọng số 3:1 → ${w1}`);
  assert.ok(bucket(SALT, "k", "a") >= 0 && bucket(SALT, "k", "a") < 1);
});

test("assignExperiments: theo kind, theo người, loại trừ", () => {
  const a = assignExperiments(cfg, { ...base, feedbackId: "f1" })!;
  assert.equal(a.consentVersion, "fh-research-v1");
  assert.ok(["act_now", "ask_first"].includes(a.assigned["clarify-v1"]));
  assert.ok(["standard", "structured"].includes(a.assigned["explain-v1"]));
  // cùng người → cùng nhánh giải thích (đơn vị = người gửi)
  for (let i = 0; i < 20; i++) assert.equal(assignExperiments(cfg, { ...base, feedbackId: `f${i}` })!.assigned["explain-v1"], a.assigned["explain-v1"]);
  // content không thuộc clarify-v1
  assert.ok(!("clarify-v1" in assignExperiments(cfg, { ...base, feedbackId: "f2", kind: "content" })!.assigned));
  // question không thuộc thí nghiệm nào (mặc định)
  assert.deepEqual(assignExperiments(cfg, { ...base, feedbackId: "f3", kind: "question" })!.assigned, {});
  assert.equal(assignExperiments(cfg, { ...base, feedbackId: "f4", optedOut: true })!.excluded, "opted_out");
  assert.deepEqual(assignExperiments(cfg, { ...base, feedbackId: "f4", optedOut: true })!.assigned, {});
  assert.equal(assignExperiments(cfg, { ...base, feedbackId: "f5", reporterRole: "hoc_sinh" })!.excluded, "excluded_role");
  const anon = assignExperiments(cfg, { ...base, feedbackId: "f6", reporterId: "anon:ab", anonymous: true })!;
  assert.equal(anon.excluded, "anonymous");
  assert.ok("clarify-v1" in anon.assigned, "ẩn danh vẫn vào thí nghiệm theo góp ý");
  assert.equal(assignExperiments(null, { ...base, feedbackId: "f7" }), null);
});

test("assignExperiments: ngoài khoảng hiệu lực thì không phân nhánh", () => {
  const c = parseResearch({ ...RAW, experiments: [{ ...RAW.experiments[0], startAt: "2027-02-01", endAt: "2027-05-15" }] })!;
  assert.deepEqual(assignExperiments(c, { ...base, feedbackId: "f", now: new Date("2027-01-31") })!.assigned, {});
  assert.ok("clarify-v1" in assignExperiments(c, { ...base, feedbackId: "f", now: new Date("2027-03-01") })!.assigned);
  assert.deepEqual(assignExperiments(c, { ...base, feedbackId: "f", now: new Date("2027-05-15") })!.assigned, {});
});

test("checkReceived/withReceived: chỉ thí nghiệm đã phân, nhánh hợp lệ, giữ lần đầu", () => {
  const fr = assignExperiments(cfg, { ...base, feedbackId: "f1" })!;
  assert.equal(checkReceived(cfg, fr, { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" }), null);
  assert.match(checkReceived(cfg, fr, { key: "clarify-v1", arm: "lam_bua", how: "asked_before_code" })!, /Nhánh/);
  assert.match(checkReceived(cfg, fr, { key: "nope", arm: "a", how: "asked_before_code" })!, /Không có thí nghiệm/);
  assert.match(checkReceived(cfg, fr, { key: "clarify-v1", arm: "ask_first", how: "tu_khai" })!, /không hợp lệ/);
  const c2 = assignExperiments(cfg, { ...base, feedbackId: "x", kind: "content" })!;
  assert.match(checkReceived(cfg, c2, { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" })!, /không thuộc/);
  assert.match(checkReceived(null, fr, { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" })!, /không bật/);
  const t = new Date("2027-01-10T08:00:00Z");
  const n1 = withReceived(fr, { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" }, t)!;
  assert.equal(n1.received["clarify-v1"].at, t.toISOString());
  assert.equal(withReceived(n1, { key: "clarify-v1", arm: "act_now", how: "code_without_asking" }, t), null, "không ghi đè lần đầu");
  assert.deepEqual(readFeedbackResearch(JSON.parse(JSON.stringify(n1))), n1);
  assert.equal(readFeedbackResearch({}), null);
});

test("publicResearch không lộ thí nghiệm, nhánh, muối", () => {
  const p = publicResearch(cfg)!;
  assert.deepEqual(Object.keys(p).sort(), ["consentVersion", "noticeUrl"]);
  assert.ok(!JSON.stringify(p).includes(SALT));
  assert.equal(publicResearch(null), null);
});

test("pseudonym: ổn định, khác theo dự án, không chứa id gốc", () => {
  const s = "bi-mat-0123456789abcdef";
  assert.equal(pseudonym(s, "p1", "u-42"), pseudonym(s, "p1", "u-42"));
  assert.notEqual(pseudonym(s, "p1", "u-42"), pseudonym(s, "p2", "u-42"));
  assert.ok(!pseudonym(s, "p1", "u-42").includes("42"));
  assert.equal(pseudonym(s, "p1", "u-42").length, 16);
});

test("summarize: mốc từ nhật ký, mở lại, nghiệm thu đầu, mô hình thật, không có nội dung", () => {
  const T = (m: number) => new Date(Date.UTC(2027, 0, 10, 8, m));
  const research = withReceived(assignExperiments(cfg, { ...base, feedbackId: "f1" })!, { key: "clarify-v1", arm: "ask_first", how: "asked_before_code" }, T(3))!;
  const fb = {
    id: "f1", projectId: "p", kind: "function", reporterId: "u1", reporterRole: "sinh_vien", source: "widget", scope: "page",
    refDensity: 2, clarifyRounds: 1, agentRuns: 3, costUsd: 1.23456, rolledBack: false, verifyResult: "pass", scopeViolation: null,
    userVerdict: "accepted", status: "done", aiModel: null, aiModelRun: "claude-sonnet-5-5", agentVersion: "2.1.3", promptHash: "abc",
    research, createdAt: T(0),
  };
  const ev = (kind: string, m: number, fromStatus: string | null, toStatus: string | null, actor = "ai", detail: unknown = null) =>
    ({ kind, fromStatus, toStatus, actor, detail, createdAt: T(m) });
  const events = [
    ev("created", 0, null, "pending", "human"),
    ev("status", 1, "pending", "reviewing"),
    ev("run", 3, null, null, "ai", { models: ["claude-sonnet-5-5", "claude-haiku-5-5"] }),
    ev("status", 3, "reviewing", "awaiting_user"),
    ev("status", 10, "awaiting_user", "pending", "human"),
    ev("status", 11, "pending", "reviewing"),
    ev("status", 20, "reviewing", "done"),
    ev("exposure", 25, null, null, "human", { status: "done" }),
    ev("verdict", 30, null, null, "human", { verdict: "rejected" }),
    ev("status", 30, "done", "pending", "human"),
    ev("status", 31, "pending", "reviewing"),
    ev("status", 40, "reviewing", "done"),
    ev("verdict", 45, null, null, "human", { verdict: "accepted" }),
  ];
  const messages = [
    { role: "user", kind: "chat", createdAt: T(10) },
    { role: "ai", kind: "chat", createdAt: T(3) },
    { role: "ai", kind: "progress", createdAt: T(2) },
  ];
  const r = summarize(fb, events, messages, "alias123");
  assert.equal(r.min_to_first_pick, 1);
  assert.equal(r.min_to_first_done, 20);
  assert.equal(r.first_done_at, T(20).toISOString());
  assert.equal(r.last_done_at, T(40).toISOString());
  assert.equal(r.reopens, 1);
  assert.equal(r.first_verdict, "rejected");
  assert.equal(r.last_verdict, "accepted");
  assert.equal(r.min_done_to_first_verdict, 10);
  assert.equal(r.viewed_after_done, true);
  assert.deepEqual(r.models_all_runs, ["claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.equal(r.received["clarify-v1"].how, "asked_before_code");
  assert.equal(r.msgs_user, 1);
  assert.equal(r.msgs_ai_chat, 1);
  assert.equal(r.cost_usd, 1.2346);
  assert.equal(r.reporter, "alias123");
  assert.equal(r.handled_by, "worker");
  assert.equal(summarize(fb, [...events, ev("status", 50, "done", "done", "ai_manual")], messages, "a").handled_by, "mixed");
  assert.ok(!("title" in r) && !("body" in r) && !("reporterName" in r));
  const csv = toCsv([r]);
  assert.equal(csv.split("\n")[0].split(",")[0], "feedback_id");
  assert.equal(csv.trim().split("\n").length, 2);
});

test("toCsv chặn chèn công thức", () => {
  const T = new Date("2027-01-10");
  const fb = {
    id: "=HYPERLINK(1)", projectId: "p", kind: "bug", reporterId: "u", reporterRole: "@x", source: "widget", scope: "page",
    refDensity: 0, clarifyRounds: 0, agentRuns: 0, costUsd: 0, rolledBack: false, verifyResult: null, scopeViolation: null,
    userVerdict: null, status: "pending", aiModel: null, aiModelRun: null, agentVersion: null, promptHash: null, research: null, createdAt: T,
  };
  const csv = toCsv([summarize(fb, [], [], "a")]);
  assert.ok(csv.includes("'=HYPERLINK(1)") && csv.includes("'@x"));
});
