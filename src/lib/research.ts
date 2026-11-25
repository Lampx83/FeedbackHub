/**
 * Ghi dữ liệu nghiên cứu — PHẦN THUẦN (không đụng DB, kiểm thử được bằng `npm run test:unit`).
 *
 * Mục đích: thí nghiệm ngẫu nhiên trong sản phẩm về vòng "góp ý → AI sửa → người gửi nghiệm thu" (docs/RESEARCH.md).
 * Ba nguyên tắc:
 *  1. Phân nhánh (`assigned`) do HUB đặt lúc tạo góp ý, tất định theo băm (tái lập được), máy không đặt được.
 *  2. Điều kiện người dùng THỰC NHẬN (`received`) ghi riêng, có bằng chứng (`how`), vì agent có thể không tuân thủ
 *     (vd. được bảo "hỏi trước" mà vẫn làm ngay) — phân tích theo ý định (ITT) dùng `assigned`, theo thực nhận dùng `received`.
 *  3. Người đã từ chối (opt-out) và vai trò bị loại (vd. học sinh dưới 18 tuổi) không bị phân nhánh: nhận nhánh đối chứng
 *     (arms[0], tức hành vi cũ) và bị loại khỏi tệp xuất.
 */
import { createHash, createHmac } from "node:crypto";

export type ExperimentDef = {
  /** Mã thí nghiệm, vd. "clarify-v1". Đổi thiết kế thì đổi mã, không sửa thí nghiệm đang chạy. */
  key: string;
  /** Các nhánh; arms[0] là ĐỐI CHỨNG (hành vi hiện tại). */
  arms: string[];
  /** Trọng số (cùng độ dài với arms); vắng = chia đều. */
  weights?: number[];
  /** Chỉ phân nhánh góp ý thuộc các kind này; vắng = mọi kind trừ question. */
  kinds?: string[];
  /** Đơn vị ngẫu nhiên: từng góp ý, hay từng người gửi (cùng người luôn cùng nhánh). */
  unit: "feedback" | "reporter";
  /** Muối riêng của thí nghiệm — không công khai, để không ai đoán trước nhánh. */
  salt: string;
  /** Khoảng hiệu lực (ISO). Ngoài khoảng thì không phân nhánh. */
  startAt?: string;
  endAt?: string;
};

export type ResearchConfig = {
  enabled: boolean;
  /** Phiên bản điều khoản nghiên cứu đang áp dụng (vd. "fh-research-v1"); chốt vào từng góp ý lúc gửi. */
  consentVersion: string;
  /** Liên kết tới mục điều khoản nghiên cứu, widget hiện cho người gửi. */
  noticeUrl: string | null;
  /** Vai trò (claim `role`) không bao giờ bị phân nhánh và bị loại khỏi tệp xuất (vd. học sinh dưới 18 tuổi). */
  excludeRoles: string[];
  experiments: ExperimentDef[];
};

/** Đọc cấu hình nghiên cứu của dự án; cấu hình hỏng hoặc vắng = tắt (không bao giờ làm hỏng việc gửi góp ý). */
export function parseResearch(raw: unknown): ResearchConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.enabled !== true) return null;
  const consentVersion = typeof r.consentVersion === "string" && r.consentVersion.trim() ? r.consentVersion.trim().slice(0, 60) : null;
  if (!consentVersion) return null;
  const experiments: ExperimentDef[] = [];
  for (const e of Array.isArray(r.experiments) ? r.experiments : []) {
    const d = validExperiment(e);
    if (d && !experiments.some((x) => x.key === d.key)) experiments.push(d);
  }
  return {
    enabled: true,
    consentVersion,
    noticeUrl: typeof r.noticeUrl === "string" && /^https:\/\//.test(r.noticeUrl) ? r.noticeUrl.slice(0, 500) : null,
    excludeRoles: Array.isArray(r.excludeRoles) ? r.excludeRoles.filter((x): x is string => typeof x === "string").slice(0, 50) : [],
    experiments,
  };
}

const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;

function validExperiment(e: unknown): ExperimentDef | null {
  if (!e || typeof e !== "object") return null;
  const x = e as Record<string, unknown>;
  if (typeof x.key !== "string" || !KEY_RE.test(x.key)) return null;
  if (!Array.isArray(x.arms) || x.arms.length < 2 || x.arms.length > 6) return null;
  const arms = x.arms.filter((a): a is string => typeof a === "string" && KEY_RE.test(a));
  if (arms.length !== x.arms.length || new Set(arms).size !== arms.length) return null;
  if (typeof x.salt !== "string" || x.salt.length < 16) return null;
  if (x.unit !== "feedback" && x.unit !== "reporter") return null;
  let weights: number[] | undefined;
  if (x.weights !== undefined) {
    if (!Array.isArray(x.weights) || x.weights.length !== arms.length) return null;
    if (!x.weights.every((w) => typeof w === "number" && Number.isFinite(w) && w >= 0)) return null;
    if ((x.weights as number[]).reduce((s, w) => s + w, 0) <= 0) return null;
    weights = x.weights as number[];
  }
  const date = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : undefined);
  return {
    key: x.key,
    arms,
    weights,
    kinds: Array.isArray(x.kinds) ? x.kinds.filter((k): k is string => typeof k === "string") : undefined,
    unit: x.unit,
    salt: x.salt,
    startAt: date(x.startAt),
    endAt: date(x.endAt),
  };
}

/** Số trong [0, 1) tất định từ băm — cùng đầu vào luôn cùng nhánh, tái lập được khi phân tích. */
export function bucket(salt: string, key: string, unitId: string): number {
  const h = createHash("sha256").update(`${salt}\u0000${key}\u0000${unitId}`).digest();
  return h.readUInt32BE(0) / 2 ** 32;
}

export function pickArm(def: ExperimentDef, unitId: string): string {
  const w = def.weights ?? def.arms.map(() => 1);
  const total = w.reduce((s, x) => s + x, 0);
  const b = bucket(def.salt, def.key, unitId) * total;
  let acc = 0;
  for (let i = 0; i < def.arms.length; i++) {
    acc += w[i];
    if (b < acc) return def.arms[i];
  }
  return def.arms[def.arms.length - 1];
}

export type AssignInput = {
  feedbackId: string;
  reporterId: string;
  reporterRole: string | null | undefined;
  kind: string;
  /** Góp ý ẩn danh ("anon:<ip>") không có danh tính ổn định → không phân nhánh theo người. */
  anonymous: boolean;
  optedOut: boolean;
  now: Date;
};

export type FeedbackResearch = {
  consentVersion: string;
  /** Vì sao không được phân nhánh (nếu có): opted_out | excluded_role | anonymous. */
  excluded?: "opted_out" | "excluded_role" | "anonymous";
  assigned: Record<string, string>;
  received: Record<string, { arm: string; how: string; at: string }>;
};

/**
 * Phân nhánh một góp ý mới. Trả null khi dự án không bật nghiên cứu (không ghi gì).
 * Góp ý không đủ điều kiện vẫn được ghi `consentVersion` và lý do loại, KHÔNG có nhánh (worker dùng hành vi đối chứng).
 */
export function assignExperiments(cfg: ResearchConfig | null, f: AssignInput): FeedbackResearch | null {
  if (!cfg) return null;
  const out: FeedbackResearch = { consentVersion: cfg.consentVersion, assigned: {}, received: {} };
  if (f.optedOut) return { ...out, excluded: "opted_out" };
  if (f.reporterRole && cfg.excludeRoles.includes(f.reporterRole)) return { ...out, excluded: "excluded_role" };
  for (const def of cfg.experiments) {
    if (def.startAt && f.now < new Date(def.startAt)) continue;
    if (def.endAt && f.now >= new Date(def.endAt)) continue;
    const kinds = def.kinds ?? ["function", "content", "bug", "other"];
    if (!kinds.includes(f.kind)) continue;
    if (def.unit === "reporter" && f.anonymous) {
      out.excluded = "anonymous";
      continue;
    }
    out.assigned[def.key] = pickArm(def, def.unit === "reporter" ? f.reporterId : f.feedbackId);
  }
  return out;
}

export function readFeedbackResearch(raw: unknown): FeedbackResearch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<FeedbackResearch>;
  if (typeof r.consentVersion !== "string") return null;
  return {
    consentVersion: r.consentVersion,
    ...(r.excluded ? { excluded: r.excluded } : {}),
    assigned: r.assigned && typeof r.assigned === "object" ? r.assigned : {},
    received: r.received && typeof r.received === "object" ? r.received : {},
  };
}

/** Cách "thực nhận" hợp lệ — danh sách đóng để số liệu không bị tự do hoá theo lời agent. */
export const RECEIVED_HOW = [
  // thí nghiệm hỏi lại (do worker quan sát từ kết quả lượt chạy đầu)
  "asked_before_code", // lượt đầu kết thúc ở awaiting_user, có câu hỏi/kế hoạch của AI, không có commit
  "code_without_asking", // lượt đầu ra commit mà không hỏi
  "no_action", // lượt đầu từ chối/lỗi môi trường: không ai nhận được điều kiện nào
  // thí nghiệm giải thích (worker phân loại tin AI đã gửi lúc giao; việc người gửi MỞ xem ghi riêng thành sự kiện exposure)
  "structured_sent",
  "standard_sent",
] as const;
export type ReceivedHow = (typeof RECEIVED_HOW)[number];

/**
 * Kiểm một ghi nhận "thực nhận" do máy gửi lên: chỉ cho thí nghiệm mà góp ý ĐÃ được phân nhánh, nhánh phải thuộc
 * thí nghiệm đó. Trả lỗi dạng chuỗi để API báo 400.
 */
export function checkReceived(
  cfg: ResearchConfig | null,
  fr: FeedbackResearch | null,
  r: { key: string; arm: string; how: string },
): string | null {
  if (!cfg || !fr) return "Dự án không bật nghiên cứu";
  const def = cfg.experiments.find((d) => d.key === r.key);
  if (!def) return `Không có thí nghiệm ${r.key}`;
  if (!(r.key in fr.assigned)) return `Góp ý này không thuộc thí nghiệm ${r.key}`;
  if (!def.arms.includes(r.arm)) return `Nhánh ${r.arm} không thuộc thí nghiệm ${r.key}`;
  if (!(RECEIVED_HOW as readonly string[]).includes(r.how)) return `Cách ghi nhận ${r.how} không hợp lệ`;
  return null;
}

/** Ghi "thực nhận" — giữ lần ĐẦU cho mỗi thí nghiệm (lần nhận đầu là lần quyết định), trả bản mới hoặc null nếu đã có. */
export function withReceived(fr: FeedbackResearch, r: { key: string; arm: string; how: string }, at: Date): FeedbackResearch | null {
  if (fr.received[r.key]) return null;
  return { ...fr, received: { ...fr.received, [r.key]: { arm: r.arm, how: r.how, at: at.toISOString() } } };
}

/** Phần công khai cho widget: chỉ thông báo đồng ý, KHÔNG lộ thí nghiệm, nhánh hay muối. */
export function publicResearch(cfg: ResearchConfig | null) {
  return cfg ? { consentVersion: cfg.consentVersion, noticeUrl: cfg.noticeUrl } : null;
}

/** Bí danh người gửi trong tệp xuất: HMAC không đảo ngược, ổn định trong một dự án. */
export function pseudonym(secret: string, projectId: string, reporterId: string): string {
  return createHmac("sha256", secret).update(`${projectId}\u0000${reporterId}`).digest("hex").slice(0, 16);
}

// ── Tóm tắt một góp ý thành một dòng dữ liệu phân tích ─────────────────────────────────────────

type Ev = { kind: string; fromStatus: string | null; toStatus: string | null; actor: string; detail: unknown; createdAt: Date };
type Msg = { role: string; kind: string; createdAt: Date };
type Fb = {
  id: string;
  projectId: string;
  kind: string;
  reporterId: string;
  reporterRole: string | null;
  source: string;
  scope: string;
  refDensity: number;
  clarifyRounds: number;
  agentRuns: number;
  costUsd: number;
  rolledBack: boolean;
  verifyResult: string | null;
  scopeViolation: string | null;
  userVerdict: string | null;
  status: string;
  aiModel: string | null;
  aiModelRun: string | null;
  agentVersion: string | null;
  promptHash: string | null;
  research: unknown;
  createdAt: Date;
};

const mins = (a: Date | null, b: Date | null) => (a && b ? Math.round(((b.getTime() - a.getTime()) / 60000) * 10) / 10 : null);

/**
 * Một dòng/ góp ý — KHÔNG có tiêu đề, nội dung, tên, email (chỉ bí danh). Mốc thời gian lấy từ nhật ký sự kiện,
 * nên đúng cả khi góp ý bị mở lại nhiều lần (trường `liveAt` chỉ giữ lần cuối).
 */
export function summarize(fb: Fb, events: Ev[], messages: Msg[], reporterAlias: string) {
  const ev = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const firstTo = (s: string) => ev.find((e) => e.kind === "status" && e.toStatus === s)?.createdAt ?? null;
  const lastTo = (s: string) => [...ev].reverse().find((e) => e.kind === "status" && e.toStatus === s)?.createdAt ?? null;
  const verdicts = ev.filter((e) => e.kind === "verdict");
  const vOf = (e: Ev | undefined) => ((e?.detail as { verdict?: string } | null)?.verdict ?? null);
  // Mở lại sau khi xong: done → pending do người (nghiệm thu "chưa đúng" hoặc nhắn thêm).
  const reopens = ev.filter((e) => e.kind === "status" && e.fromStatus === "done" && e.toStatus === "pending" && e.actor === "human").length;
  const runs = ev.filter((e) => e.kind === "run");
  const exposures = ev.filter((e) => e.kind === "exposure");
  const firstDone = firstTo("done");
  // Ai xử lý: worker tự động (actor ai) hay Claude làm tay (ai_manual) — phân tích chính chỉ dùng "worker"
  // (worker mới quan sát được điều kiện thực nhận từ commit/kết thúc lượt chạy).
  const handlers = new Set(ev.filter((e) => e.kind === "status" && (e.actor === "ai" || e.actor === "ai_manual")).map((e) => e.actor));
  const handledBy = handlers.size === 0 ? null : handlers.size === 2 ? "mixed" : handlers.has("ai") ? "worker" : "manual";
  const fr = readFeedbackResearch(fb.research);
  const assigned = fr?.assigned ?? {};
  const received = fr?.received ?? {};
  return {
    feedback_id: fb.id,
    reporter: reporterAlias,
    reporter_role: fb.reporterRole,
    kind: fb.kind,
    source: fb.source,
    scope: fb.scope,
    ref_density: fb.refDensity,
    consent_version: fr?.consentVersion ?? null,
    excluded: fr?.excluded ?? null,
    assigned,
    received,
    status_now: fb.status,
    handled_by: handledBy,
    created_at: fb.createdAt.toISOString(),
    first_picked_at: firstTo("reviewing")?.toISOString() ?? null,
    first_awaiting_at: firstTo("awaiting_user")?.toISOString() ?? null,
    // Mã xong, chờ dựng/phát hành (giao "deploy", hoặc "branch" với branchRelease=hold) — tách thời gian AI làm khỏi thời gian chờ phát hành.
    first_deploying_at: firstTo("deploying")?.toISOString() ?? null,
    first_done_at: firstDone?.toISOString() ?? null,
    last_done_at: lastTo("done")?.toISOString() ?? null,
    min_to_first_pick: mins(fb.createdAt, firstTo("reviewing")),
    min_to_first_deploying: mins(fb.createdAt, firstTo("deploying")),
    min_to_first_done: mins(fb.createdAt, firstDone),
    clarify_rounds: fb.clarifyRounds,
    reopens,
    rolled_back: fb.rolledBack,
    verify_result: fb.verifyResult,
    scope_violation: Boolean(fb.scopeViolation),
    first_verdict: vOf(verdicts[0]),
    first_verdict_at: verdicts[0]?.createdAt.toISOString() ?? null,
    last_verdict: fb.userVerdict,
    min_done_to_first_verdict: mins(firstDone, verdicts[0]?.createdAt ?? null),
    viewed_after_done: exposures.some((e) => firstDone && e.createdAt >= firstDone),
    agent_runs: fb.agentRuns,
    cost_usd: Math.round(fb.costUsd * 10000) / 10000,
    model_requested: fb.aiModel,
    model_run: fb.aiModelRun,
    models_all_runs: [...new Set(runs.flatMap((r) => ((r.detail as { models?: string[] } | null)?.models ?? [])))],
    agent_version: fb.agentVersion,
    prompt_hash: fb.promptHash,
    msgs_user: messages.filter((m) => m.role === "user" && m.kind === "chat").length,
    msgs_ai_chat: messages.filter((m) => m.role === "ai" && m.kind === "chat").length,
  };
}

export type ResearchRow = ReturnType<typeof summarize>;

const CSV_COLS = [
  "feedback_id", "reporter", "reporter_role", "kind", "source", "scope", "ref_density", "consent_version", "excluded",
  "assigned", "received", "status_now", "handled_by", "created_at", "first_picked_at", "first_awaiting_at", "first_deploying_at", "first_done_at", "last_done_at",
  "min_to_first_pick", "min_to_first_deploying", "min_to_first_done", "clarify_rounds", "reopens", "rolled_back", "verify_result", "scope_violation",
  "first_verdict", "first_verdict_at", "last_verdict", "min_done_to_first_verdict", "viewed_after_done", "agent_runs", "cost_usd",
  "model_requested", "model_run", "models_all_runs", "agent_version", "prompt_hash", "msgs_user", "msgs_ai_chat",
] as const satisfies readonly (keyof ResearchRow)[];

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  // Chặn chèn công thức khi mở bằng Excel; thoát dấu nháy kép.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(rows: ResearchRow[]): string {
  return [CSV_COLS.join(","), ...rows.map((r) => CSV_COLS.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}
