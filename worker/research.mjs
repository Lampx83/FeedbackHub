/**
 * Phần nghiên cứu của worker — THUẦN (không mạng, không git), kiểm thử bằng `node --test worker/research.test.mjs`.
 * Xem docs/RESEARCH.md. Hub phân nhánh (`research.assigned`); worker chỉ:
 *   1. chèn CHÍNH SÁCH của nhánh vào prompt (đó là "can thiệp");
 *   2. đọc số liệu khách quan của lượt chạy (mô hình THẬT, token, thời gian) từ đầu ra JSON của agent;
 *   3. phân loại điều kiện người gửi THỰC NHẬN từ hành vi quan sát được (không tin lời agent tự khai).
 */
import { createHash } from "node:crypto";

/**
 * Chính sách mặc định của từng nhánh. arms[0] của mỗi thí nghiệm là ĐỐI CHỨNG = hành vi hiện có của prompt,
 * nên chính sách đối chứng để trống (không đổi gì). Ghi đè được bằng `research.policies` trong cấu hình worker.
 */
export const DEFAULT_POLICIES = {
  "clarify-v1": {
    act_now: "",
    ask_first: [
      "LƯỢT ĐẦU của góp ý này (chưa có lượt chạy nào trước, người gửi chưa trả lời gì): KHÔNG sửa mã, kể cả khi yêu cầu có vẻ rõ.",
      "Thay vào đó, gửi người gửi MỘT tin `--kind chat` gồm: (1) bạn hiểu họ muốn gì, nói lại bằng lời của họ; (2) bạn định đổi gì, ở màn hình nào;",
      "(3) đúng MỘT câu hỏi xác nhận cụ thể (có 2–3 lựa chọn nếu được). Rồi `transition {{feedbackId}} awaiting_user --message \"…\"` và kết thúc.",
      "Từ lượt thứ hai trở đi (người gửi đã trả lời), làm như quy trình bình thường.",
    ].join("\n"),
  },
  "explain-v1": {
    standard: "",
    structured: [
      "Khi báo kết quả cho người gửi (bước 7), tin `--kind chat` PHẢI có đủ bốn dòng, mỗi dòng bắt đầu đúng nhãn sau:",
      "\"Đã đổi:\" (đổi cái gì, trước → sau nếu là chữ) · \"Ở đâu:\" (màn hình/mục nào) · \"Cách kiểm tra:\" (người gửi tự làm gì để thấy) ·",
      "\"Chưa làm:\" (phần nào của góp ý chưa làm hoặc giới hạn; không có thì ghi \"không\").",
    ].join("\n"),
  },
};

/** Các nhãn của giải thích có cấu trúc — worker dùng để phân loại tin đã gửi, không tin agent tự khai. */
const STRUCT_LABELS = [/(^|\n)\s*(\*\*)?Đã đổi:/i, /(^|\n)\s*(\*\*)?Ở đâu:/i, /(^|\n)\s*(\*\*)?Cách kiểm tra:/i, /(^|\n)\s*(\*\*)?Chưa làm:/i];

export function isStructuredExplanation(body) {
  return STRUCT_LABELS.filter((re) => re.test(String(body || ""))).length >= 3;
}

/** Ghép chính sách của các nhánh được phân thành đoạn chèn vào {{experimentPolicy}} của prompt. */
export function policyText(assigned, policies = DEFAULT_POLICIES) {
  const parts = [];
  const applied = {};
  for (const [key, arm] of Object.entries(assigned || {})) {
    const text = policies?.[key]?.[arm];
    if (typeof text !== "string") continue; // thí nghiệm worker không biết → hành vi cũ (ghi lại để biết)
    applied[key] = arm;
    if (text.trim()) parts.push(text.trim());
  }
  return { text: parts.join("\n\n"), applied };
}

/** Băm mẫu prompt + chính sách: biết số liệu sinh ra từ phiên bản prompt nào (không lưu nội dung). */
export function promptHash(template, policy) {
  return createHash("sha256").update(`${template}\u0000${policy || ""}`).digest("hex").slice(0, 16);
}

/**
 * Đọc dòng JSON cuối của `claude -p --output-format json`. Mô hình THẬT nằm ở khoá của `modelUsage`
 * (có thể nhiều: mô hình chính + mô hình phụ cho tác vụ con) — khác `--model` được yêu cầu.
 */
export function parseRunOutput(stdout) {
  const line = String(stdout || "").trim().split("\n").filter(Boolean).pop() || "{}";
  let j;
  try { j = JSON.parse(line); } catch { return { ok: false, models: [], costUsd: 0 }; }
  const usage = j.usage || {};
  const modelUsage = j.modelUsage && typeof j.modelUsage === "object" ? j.modelUsage : {};
  // Mô hình dùng nhiều token đầu ra nhất đứng đầu = mô hình chính của lượt.
  const models = Object.entries(modelUsage)
    .sort((a, b) => (Number(b[1]?.outputTokens) || 0) - (Number(a[1]?.outputTokens) || 0))
    .map(([m]) => String(m).slice(0, 120))
    .slice(0, 8);
  const int = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : undefined);
  return {
    ok: true,
    models,
    costUsd: Number(j.total_cost_usd) || 0,
    durationMs: int(j.duration_ms),
    numTurns: int(j.num_turns),
    inputTokens: int(usage.input_tokens),
    outputTokens: int(usage.output_tokens),
    cacheReadTokens: int(usage.cache_read_input_tokens),
    isError: !!j.is_error,
    result: String(j.result ?? ""),
  };
}

/** Lấy phiên bản từ đầu ra `claude --version` (vd. "2.1.3 (Claude Code)"). */
export function parseVersion(out) {
  const m = /(\d+\.\d+\.\d+[\w.-]*)/.exec(String(out || ""));
  return m ? m[1].slice(0, 60) : null;
}

/**
 * Điều kiện thực nhận của thí nghiệm hỏi lại, CHỈ ở lượt đầu (trước đó chưa có lượt chạy nào):
 *  - lượt kết thúc ở awaiting_user, KHÔNG commit, có tin chat của AI sau khi bắt đầu → người gửi nhận "hỏi trước";
 *  - có commit (dù sau đó có hỏi) → "làm ngay";
 *  - còn lại (từ chối, lỗi, xong mà không sửa) → không ai nhận điều kiện nào.
 */
export function classifyClarify({ firstRun, hasCommit, statusAfter, aiChatsAfterStart }) {
  if (!firstRun) return null;
  if (hasCommit) return "code_without_asking";
  if (statusAfter === "awaiting_user" && aiChatsAfterStart > 0) return "asked_before_code";
  return "no_action";
}

/** Nhánh tương ứng với cách thực nhận (để ghi `received.arm`). */
export function armForClarify(how) {
  return how === "asked_before_code" ? "ask_first" : "act_now";
}

/**
 * Điều kiện thực nhận của thí nghiệm giải thích: xét tin chat của AI gửi trong lượt có giao thay đổi.
 * `structured_sent` nếu có ít nhất một tin đủ cấu trúc, ngược lại `standard_sent`.
 */
export function classifyExplain(aiChatBodies) {
  return (aiChatBodies || []).some(isStructuredExplanation) ? "structured_sent" : "standard_sent";
}
export const armForExplain = (how) => (how === "structured_sent" ? "structured" : "standard");

/**
 * Gói ghi nhận nghiên cứu cho lượt vừa chạy.
 * fb: góp ý đọc lại SAU lượt chạy (có research, messages, agentRuns chưa cộng lượt này).
 */
export function receivedForRun({ fb, runStartedAt, hasCommit, delivered }) {
  const research = fb?.research;
  if (!research?.assigned) return [];
  const out = [];
  const already = research.received || {};
  const msgs = (fb.messages || []).filter((m) => m.role === "ai" && m.kind === "chat" && new Date(m.createdAt) >= runStartedAt);
  if ("clarify-v1" in research.assigned && !already["clarify-v1"]) {
    const how = classifyClarify({ firstRun: (fb.agentRuns || 0) === 0, hasCommit, statusAfter: fb.status, aiChatsAfterStart: msgs.length });
    if (how) out.push({ key: "clarify-v1", arm: how === "no_action" ? research.assigned["clarify-v1"] : armForClarify(how), how });
  }
  if ("explain-v1" in research.assigned && !already["explain-v1"] && delivered) {
    const how = classifyExplain(msgs.map((m) => m.body));
    out.push({ key: "explain-v1", arm: armForExplain(how), how });
  }
  return out;
}
