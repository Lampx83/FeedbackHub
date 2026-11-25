/**
 * Kiểm thử TÍCH HỢP phần nghiên cứu: gọi thẳng các route (không cần `next dev`) trên một CSDL THỬ riêng.
 *   DATABASE_URL=postgresql://…/fh_research_it npx prisma migrate deploy
 *   DATABASE_URL=postgresql://…/fh_research_it npx tsx scripts/research-it.ts
 * Tự tạo dự án/khoá tạm và xoá ở cuối. KHÔNG chạy trên CSDL thật.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { encrypt, sha256 } from "../src/lib/crypto";
import { prisma } from "../src/lib/prisma";
import { summarize, pseudonym } from "../src/lib/research";
import * as configRoute from "../src/app/api/v1/config/route";
import * as fbRoute from "../src/app/api/v1/feedback/route";
import * as fbIdRoute from "../src/app/api/v1/feedback/[id]/route";
import * as seenRoute from "../src/app/api/v1/feedback/[id]/seen/route";
import * as researchRoute from "../src/app/api/v1/research/route";
import * as claimRoute from "../src/app/api/v1/machine/feedback/[id]/claim/route";
import * as trRoute from "../src/app/api/v1/machine/feedback/[id]/transition/route";

if (!/fh_research_it/.test(process.env.DATABASE_URL || "")) throw new Error("Chỉ chạy trên CSDL thử fh_research_it");
const H = "http://hub.test";
const slug = `rit-${Date.now().toString(36)}`;
const SECRET = "khoa-ky-thu-0123456789abcdef";
const WKEY = `fhk_w_test_${Date.now()}`;
const SALT = "muoi-thu-nghiem-tich-hop-01";
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function mint(uid: string, role = "sinh_vien") {
  const h = b64u({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const p = b64u({ prj: slug, uid, name: `Người ${uid}`, role, aud: "feedback-hub", iat: now, exp: now + 600 });
  return `${h}.${p}.${createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`;
}
const req = (method: string, path: string, { token, key, body }: { token?: string; key?: string; body?: unknown } = {}) =>
  new Request(H + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token || key ? { Authorization: `Bearer ${token || key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
let n = 0;
const ok = (c: unknown, name: string) => { assert.ok(c, name); n++; console.log(`✓ ${name}`); };

async function main() {
  const project = await prisma.project.create({
    data: {
      slug, name: "Thử nghiên cứu", signingSecretEnc: encrypt(SECRET), mode: "execute",
      research: {
        enabled: true, consentVersion: "fh-research-v1", noticeUrl: "https://example.edu/dieu-khoan#nghien-cuu", excludeRoles: ["hoc_sinh"],
        experiments: [
          { key: "clarify-v1", arms: ["act_now", "ask_first"], unit: "feedback", salt: SALT, kinds: ["function", "bug"] },
          { key: "explain-v1", arms: ["standard", "structured"], unit: "feedback", salt: SALT + "e" },
        ],
      },
    },
  });
  await prisma.apiKey.create({ data: { projectId: project.id, scope: "worker", prefix: WKEY.slice(0, 8), hash: sha256(WKEY), label: "it-worker" } });
  try {
    // 1. cấu hình công khai: có thông báo, không lộ thí nghiệm
    const cfg = await (await configRoute.GET(req("GET", `/api/v1/config?project=${slug}`))).json();
    ok(cfg.research?.consentVersion === "fh-research-v1", "config công khai có consentVersion");
    ok(!JSON.stringify(cfg).includes(SALT) && !JSON.stringify(cfg).includes("ask_first"), "config không lộ muối/nhánh");

    // 2. tạo góp ý → được phân nhánh + sự kiện assigned
    const t1 = mint("u1");
    const r1 = await fbRoute.POST(req("POST", "/api/v1/feedback", { token: t1, body: { kind: "function", title: "Thêm nút xuất Excel", source: "widget" } }));
    assert.equal(r1.status, 200, `tạo góp ý: ${r1.status} ${await r1.clone().text()}`);
    const { feedback: f1 } = await r1.json();
    ok(!("research" in f1) && !("aiModelRun" in f1), "người gửi KHÔNG thấy nhánh của mình");
    const row1 = await prisma.feedback.findUniqueOrThrow({ where: { id: f1.id }, include: { events: true } });
    const res1 = row1.research as { assigned: Record<string, string>; consentVersion: string };
    ok(res1.consentVersion === "fh-research-v1" && res1.assigned["clarify-v1"] && res1.assigned["explain-v1"], "góp ý có nhánh cho cả 2 thí nghiệm");
    ok(row1.events.some((e) => e.kind === "assigned"), "có sự kiện assigned");

    // 3. máy nhận việc, báo lượt chạy + thực nhận
    ok((await claimRoute.POST(req("POST", `/api/v1/machine/feedback/${f1.id}/claim`, { key: WKEY }), ctx(f1.id))).status === 200, "worker nhận việc");
    const tr = await trRoute.POST(
      req("POST", `/api/v1/machine/feedback/${f1.id}/transition`, {
        key: WKEY,
        body: {
          to: "awaiting_user",
          message: { body: "Bạn muốn xuất toàn bộ hay chỉ trang hiện tại?" },
          fields: { addAgentRuns: 1, addCostUsd: 0.2, aiModelRun: "claude-sonnet-5-5", agentVersion: "2.1.3", promptHash: "abcd1234" },
          research: {
            run: { models: ["claude-sonnet-5-5"], exit: "ok", durationMs: 5000, committed: false },
            received: [{ key: "clarify-v1", arm: "ask_first", how: "asked_before_code" }],
          },
        },
      }),
      ctx(f1.id),
    );
    assert.equal(tr.status, 200, await tr.clone().text());
    const row2 = await prisma.feedback.findUniqueOrThrow({ where: { id: f1.id }, include: { events: true } });
    ok(row2.aiModelRun === "claude-sonnet-5-5" && row2.agentVersion === "2.1.3", "lưu mô hình THẬT và phiên bản agent");
    ok((row2.research as { received: Record<string, { how: string }> }).received["clarify-v1"].how === "asked_before_code", "lưu điều kiện thực nhận");
    ok(row2.events.some((e) => e.kind === "run") && row2.events.some((e) => e.kind === "received"), "có sự kiện run và received");

    // 4. máy không ghi được nhánh sai / thí nghiệm không thuộc / cách ghi lạ — trạng thái vẫn đổi
    const bad = await trRoute.POST(
      req("POST", `/api/v1/machine/feedback/${f1.id}/transition`, {
        key: WKEY, body: { to: "awaiting_user", research: { received: [{ key: "explain-v1", arm: "lam_bua", how: "structured_sent" }] } },
      }),
      ctx(f1.id),
    );
    const badJ = await bad.json();
    ok(bad.status === 400 && badJ.transitioned === true, "ghi nhận sai → 400 kèm transitioned");
    const bad2 = await trRoute.POST(
      req("POST", `/api/v1/machine/feedback/${f1.id}/transition`, { key: WKEY, body: { to: "awaiting_user", research: { assigned: { "clarify-v1": "act_now" } } } }),
      ctx(f1.id),
    );
    const row3 = await prisma.feedback.findUniqueOrThrow({ where: { id: f1.id } });
    ok(bad2.status === 200 && (row3.research as { assigned: Record<string, string> }).assigned["clarify-v1"] === res1.assigned["clarify-v1"], "máy KHÔNG đổi được nhánh đã phân");

    // 5. người gửi trả lời → về hàng đợi; máy làm xong
    await fbIdRoute.PATCH(req("PATCH", `/api/v1/feedback/${f1.id}`, { token: t1, body: { message: "Chỉ trang hiện tại" } }), ctx(f1.id));
    await claimRoute.POST(req("POST", `/api/v1/machine/feedback/${f1.id}/claim`, { key: WKEY }), ctx(f1.id));
    await trRoute.POST(
      req("POST", `/api/v1/machine/feedback/${f1.id}/transition`, {
        key: WKEY, body: { to: "done", research: { received: [{ key: "explain-v1", arm: "structured", how: "structured_sent" }] } },
      }),
      ctx(f1.id),
    );

    // 6. người gửi mở xem → exposure; mở lại khi chưa có gì mới → không ghi lặp
    const s1 = await (await seenRoute.POST(req("POST", `/api/v1/feedback/${f1.id}/seen`, { token: t1 }), ctx(f1.id))).json();
    const s2 = await (await seenRoute.POST(req("POST", `/api/v1/feedback/${f1.id}/seen`, { token: t1 }), ctx(f1.id))).json();
    ok(s1.recorded === true && s2.recorded === false, "exposure ghi một lần cho mỗi trạng thái/tin mới");
    const other = await (await seenRoute.POST(req("POST", `/api/v1/feedback/${f1.id}/seen`, { token: mint("u9") }), ctx(f1.id))).json();
    ok(other.recorded !== true, "người khác không ghi được exposure");

    // 7. nghiệm thu "đúng ý" (không đổi trạng thái) giờ có sự kiện verdict
    const v = await fbIdRoute.PATCH(req("PATCH", `/api/v1/feedback/${f1.id}`, { token: t1, body: { userVerdict: "accepted" } }), ctx(f1.id));
    assert.equal(v.status, 200);
    const evs = await prisma.event.findMany({ where: { feedbackId: f1.id }, orderBy: { createdAt: "asc" } });
    ok(evs.some((e) => e.kind === "verdict" && (e.detail as { verdict: string }).verdict === "accepted"), "nghiệm thu đúng ý có sự kiện verdict");

    // 8. nghiệm thu "chưa đúng" (mở lại) cũng có verdict
    const f2r = await fbRoute.POST(req("POST", "/api/v1/feedback", { token: t1, body: { kind: "bug", title: "Nút lưu không chạy", source: "widget" } }));
    const { feedback: f2 } = await f2r.json();
    await claimRoute.POST(req("POST", `/api/v1/machine/feedback/${f2.id}/claim`, { key: WKEY }), ctx(f2.id));
    await trRoute.POST(req("POST", `/api/v1/machine/feedback/${f2.id}/transition`, { key: WKEY, body: { to: "done" } }), ctx(f2.id));
    await fbIdRoute.PATCH(req("PATCH", `/api/v1/feedback/${f2.id}`, { token: t1, body: { userVerdict: "rejected", message: "Vẫn lỗi" } }), ctx(f2.id));
    const e2 = await prisma.event.findMany({ where: { feedbackId: f2.id } });
    ok(e2.some((e) => e.kind === "verdict" && (e.detail as { verdict: string }).verdict === "rejected"), "nghiệm thu chưa đúng có sự kiện verdict");

    // 9. từ chối nghiên cứu → góp ý mới không phân nhánh; tham gia lại → có
    const t3 = mint("u3");
    await researchRoute.POST(req("POST", "/api/v1/research", { token: t3, body: { optOut: true } }));
    const st = await (await researchRoute.GET(req("GET", "/api/v1/research", { token: t3 }))).json();
    ok(st.enabled && st.optedOut === true, "trạng thái opt-out đọc được");
    const f3 = (await (await fbRoute.POST(req("POST", "/api/v1/feedback", { token: t3, body: { kind: "function", title: "Đổi màu nút", source: "widget" } }))).json()).feedback;
    const r3 = (await prisma.feedback.findUniqueOrThrow({ where: { id: f3.id } })).research as { excluded?: string; assigned: object };
    ok(r3.excluded === "opted_out" && Object.keys(r3.assigned).length === 0, "người đã từ chối không bị phân nhánh");

    // 10. vai trò bị loại (học sinh)
    const f4 = (await (await fbRoute.POST(req("POST", "/api/v1/feedback", { token: mint("u4", "hoc_sinh"), body: { kind: "function", title: "Thêm trò chơi", source: "widget" } }))).json()).feedback;
    ok(((await prisma.feedback.findUniqueOrThrow({ where: { id: f4.id } })).research as { excluded?: string }).excluded === "excluded_role", "vai trò bị loại không phân nhánh");

    // 11. dòng xuất nghiên cứu từ dữ liệu thật trong DB
    const full = await prisma.feedback.findUniqueOrThrow({ where: { id: f1.id }, include: { events: true, messages: true } });
    const { events, messages, ...f } = full;
    const row = summarize(f, events, messages, pseudonym("s".repeat(20), project.id, f.reporterId));
    ok(row.clarify_rounds === 1 && row.first_verdict === "accepted" && row.viewed_after_done && row.model_run === "claude-sonnet-5-5", "summarize trên dữ liệu DB đúng");
    ok(row.received["explain-v1"]?.how === "structured_sent" && row.first_awaiting_at && row.first_done_at, "dòng xuất có thực nhận + mốc thời gian");
    console.log(`\n${n} kiểm tra đạt.`);
  } finally {
    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
