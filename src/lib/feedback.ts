/**
 * Nghiệp vụ góp ý: tạo, chuyển trạng thái, nhắn tin, webhook. MỌI thay đổi trạng thái đều đi qua
 * `transition()` để Event và webhook không bao giờ bị bỏ sót (DGXL từng phải dùng trigger DB vì
 * agent ghi thẳng bằng SQL; ở hub agent chỉ gọi API nên chặn được ở đây).
 */
import { AUTO_APPROVER, autoApproveRule, hasApproval } from "./approval";
import { notifyExternal } from "./notify";
import type { Feedback, Prisma, Project } from "@prisma/client";
import { decrypt, hmacHex } from "./crypto";
import type { HubUser } from "./auth-user";
import { prisma } from "./prisma";
import { notifyReporter } from "./reporter-push";
import { researchEvent, researchForNew } from "./research-db";
import { OPEN_STATUSES, type Actor, type GuardrailKind, type Status } from "./status";

export const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Mật độ quy chiếu: số tham chiếu MÁY phân giải được trong một góp ý. Công thức cố ý thô và cố
 * định (giống DGXL) để số liệu giữa các giai đoạn còn so sánh được.
 */
export function refDensity(v: { pagePath?: string | null; pageTarget?: string | null; body?: string | null }) {
  let n = 0;
  if (v.pagePath) n += 1;
  if (v.pageTarget) n += 1;
  if (v.body && /["«"''][^"»"'']{3,}["»"'']/.test(v.body)) n += 1;
  return n;
}

export type CreateInput = {
  kind: string;
  type?: string | null;
  title: string;
  body?: string | null;
  pagePath?: string | null;
  pageUrl?: string | null;
  scope?: "page" | "system";
  pageTarget?: string | null;
  suggestion?: { before: string; after: string } | null;
  contentRef?: string | null;
  extra?: Prisma.InputJsonValue | null;
  source?: string;
  successCriteria?: string | null;
  priority?: string | null;
  requirePlan?: boolean;
  aiProvider?: string | null;
  aiModel?: string | null;
};

export type Reporter = { id: string; name: string; email?: string | null; role?: string | null };

export function fromUser(u: HubUser): Reporter {
  return { id: u.uid, name: u.name, email: u.email, role: u.role };
}

/** Gửi lại y hệt một góp ý còn đang mở thì coi là trùng. Câu hỏi không bị tính trùng. */
export async function findDuplicate(projectId: string, reporterId: string, title: string, body: string | null | undefined) {
  const candidates = await prisma.feedback.findMany({
    where: {
      projectId,
      reporterId,
      status: { in: [...OPEN_STATUSES] },
      kind: { not: "question" },
      title: { equals: title.trim(), mode: "insensitive" },
    },
    select: { id: true, title: true, body: true, status: true },
    take: 20,
  });
  return candidates.find((c) => norm(c.title) === norm(title) && norm(c.body) === norm(body)) ?? null;
}

export async function createFeedback(project: Project, reporter: Reporter, input: CreateInput) {
  const system = input.scope === "system";
  const pagePath = system ? null : (input.pagePath ?? null);
  const pageTarget = system ? null : (input.pageTarget ?? null);
  // Quy tắc tự duyệt do quản trị dự án đặt (vd. giảng viên gửi thì khỏi chờ). Vẫn ghi vào nhật ký để truy vết.
  const autoRule = autoApproveRule(project, reporter.role, input.source);
  const fb = await prisma.feedback.create({
    data: {
      projectId: project.id,
      kind: input.kind,
      type: input.type ?? null,
      title: input.title.trim(),
      body: input.body?.trim() || null,
      status: "pending",
      reporterId: reporter.id,
      reporterName: reporter.name,
      reporterEmail: reporter.email ?? null,
      reporterRole: reporter.role ?? null,
      pagePath,
      pageUrl: input.pageUrl ?? null,
      scope: input.scope ?? "page",
      pageTarget,
      suggestion: input.suggestion ?? undefined,
      contentRef: input.contentRef ?? null,
      extra: input.extra ?? undefined,
      source: input.source ?? "api",
      refDensity: refDensity({ pagePath, pageTarget, body: input.body }),
      successCriteria: input.successCriteria?.trim() || null,
      priority: input.priority ?? null,
      planApproval: input.requirePlan && hasApproval(project) ? "requested" : null,
      aiProvider: input.aiProvider ?? null,
      aiModel: input.aiModel ?? null,
      ...(autoRule ? { approvedAt: new Date(), approvedBy: AUTO_APPROVER } : {}),
      events: {
        create: [
          { kind: "created", toStatus: "pending", actor: "human" },
          ...(autoRule ? [{ kind: "approval", actor: "human", detail: { approved: true, by: AUTO_APPROVER, rule: autoRule } }] : []),
        ],
      },
    },
  });
  // Nghiên cứu: phân nhánh thí nghiệm (nếu dự án bật). Phải có id nên làm sau khi tạo; lỗi ở đây không làm hỏng việc gửi.
  let out: Feedback = fb;
  if (fb.source !== "system" && fb.source !== "import") {
    const research = await researchForNew(project, { feedbackId: fb.id, reporterId: fb.reporterId, reporterRole: fb.reporterRole, kind: fb.kind });
    if (research) {
      out = await prisma.feedback
        .update({ where: { id: fb.id }, data: { research: research as unknown as Prisma.InputJsonValue } })
        .catch(() => fb);
      await researchEvent(fb.id, "assigned", "system", {
        consentVersion: research.consentVersion,
        assigned: research.assigned,
        excluded: research.excluded ?? null,
      });
    }
  }
  // Báo cho người phụ trách (email/webhook theo cấu hình dự án). Máy tự lập (source=system|import) thì không báo.
  if (fb.source !== "system" && fb.source !== "import") notifyExternal(project, out, "new");
  return out;
}

/** Trường máy được phép đặt kèm khi chuyển trạng thái. */
export type MachineFields = {
  adminNote?: string | null;
  expectedString?: string | null;
  verifyResult?: "pass" | "fail" | "skipped";
  scopeViolation?: string | null;
  /** Hàng rào vừa chặn lượt chạy; null = xoá. */
  guardrail?: { kind: GuardrailKind; detail: string } | null;
  rolledBack?: boolean;
  codeDoneAt?: Date;
  addCostUsd?: number;
  addAgentRuns?: number;
  clearStop?: boolean;
  userVerdict?: "accepted" | "rejected";
  planApproval?: "requested" | "approved";
  /** Mô hình THẬT đã chạy, phiên bản agent, băm prompt của lượt vừa xong (nghiên cứu; do worker đọc từ đầu ra agent). */
  aiModelRun?: string | null;
  agentVersion?: string | null;
  promptHash?: string | null;
};

export async function transition(
  project: Project,
  fb: Feedback,
  to: Status,
  /** `autoClosed`: hub tạm đóng vì người gửi im lặng — không tính là đã lên thật và không báo "đã hoàn thành". */
  opts: { actor: Actor; autoClosed?: boolean; fields?: MachineFields; message?: { role: string; kind?: string; authorName?: string; body: string } },
) {
  const f = opts.fields ?? {};
  const now = new Date();
  const requeued = fb.status === "awaiting_user" && to === "pending";
  const data: Prisma.FeedbackUpdateInput = {
    status: to,
    ...(to === "reviewing" && !fb.pickedAt ? { pickedAt: now } : {}),
    ...(to === "done" && !opts.autoClosed ? { liveAt: now } : {}),
    ...(to === "pending" || to === "awaiting_user" || to === "done" || to === "rejected"
      ? { claimedBy: null, claimedAt: null }
      : {}),
    ...(requeued ? { clarifyRounds: { increment: 1 } } : {}),
    ...(f.adminNote !== undefined ? { adminNote: f.adminNote?.slice(0, 500) ?? null } : {}),
    ...(f.expectedString !== undefined ? { expectedString: f.expectedString } : {}),
    ...(f.verifyResult ? { verifyResult: f.verifyResult, verifiedAt: now } : {}),
    ...(f.scopeViolation !== undefined ? { scopeViolation: f.scopeViolation } : {}),
    ...(f.guardrail === null ? { guardrailKind: null, guardrailDetail: null, guardrailAt: null } : f.guardrail ? { guardrailKind: f.guardrail.kind, guardrailDetail: f.guardrail.detail.slice(0, 500), guardrailAt: now } : {}),
    ...(f.rolledBack !== undefined ? { rolledBack: f.rolledBack } : {}),
    ...(f.codeDoneAt ? { codeDoneAt: f.codeDoneAt } : {}),
    ...(f.addCostUsd ? { costUsd: { increment: f.addCostUsd } } : {}),
    ...(f.addAgentRuns ? { agentRuns: { increment: f.addAgentRuns } } : {}),
    // Cờ Dừng chỉ có nghĩa với lượt đang chạy. Để sót thì lần mở lại sau bị dừng ngay dù không ai bấm.
    ...(f.clearStop || (to !== "reviewing" && to !== "deploying") ? { stopRequestedAt: null } : {}),
    ...(f.userVerdict ? { userVerdict: f.userVerdict, userVerdictAt: now } : {}),
    ...(f.planApproval ? { planApproval: f.planApproval } : {}),
    ...(f.aiModelRun !== undefined ? { aiModelRun: f.aiModelRun?.slice(0, 120) ?? null } : {}),
    ...(f.agentVersion !== undefined ? { agentVersion: f.agentVersion?.slice(0, 120) ?? null } : {}),
    ...(f.promptHash !== undefined ? { promptHash: f.promptHash?.slice(0, 80) ?? null } : {}),
    events: {
      create: [
        { kind: "status", fromStatus: fb.status, toStatus: to, actor: opts.actor },
        // Nghiệm thu là kết cục chính của nghiên cứu: luôn có một sự kiện riêng (kể cả khi trạng thái đổi theo).
        ...(f.userVerdict ? [{ kind: "verdict", actor: opts.actor, detail: { verdict: f.userVerdict, fromStatus: fb.status } }] : []),
      ],
    },
    ...(opts.message
      ? {
          messages: {
            create: {
              role: opts.message.role,
              kind: opts.message.kind ?? "chat",
              authorName: opts.message.authorName,
              body: opts.message.body,
            },
          },
        }
      : {}),
  };
  const updated = await prisma.feedback.update({ where: { id: fb.id }, data });
  // Góp ý sinh từ kiểm thử đã xong: chức năng chuyển "đã sửa", người kiểm thấy nó trong danh sách cần kiểm lại.
  // Dựa vào liên kết do hub tự ghi ở kết quả kiểm, không dựa vào contentRef (người gửi đặt được).
  if (to === "done" && !opts.autoClosed) {
    await prisma.testFunction.updateMany({ where: { projectId: project.id, devState: { not: "out_of_scope" }, results: { some: { feedbackId: fb.id } } }, data: { devState: "fixed", fixedAt: now } });
  } else if (fb.status === "done" && to !== "done") {
    // Mở lại góp ý đã xong: chức năng chưa thật sự sửa xong.
    await prisma.testFunction.updateMany({ where: { projectId: project.id, devState: "fixed", results: { some: { feedbackId: fb.id } } }, data: { devState: "open" } });
  }
  if (f.guardrail) notifyExternal(project, updated, "guardrail");
  // Người gửi trả lời câu hỏi (góp ý về lại hàng đợi) hoặc báo chưa đúng ý: người phụ trách phải được báo như mọi tin nhắn khác.
  const said = opts.message?.role === "user" && (opts.message.kind ?? "chat") === "chat" ? opts.message.body : f.userVerdict === "rejected" ? "Người gửi báo kết quả chưa đúng ý." : null;
  if (said && fb.kind !== "question") notifyExternal(project, updated, "reply", said);
  if (fb.status !== to && (to === "awaiting_user" || to === "done" || to === "rejected")) {
    dispatchWebhook(project, "feedback.status", updated);
  }
  if (opts.message && opts.message.role !== "user" && (opts.message.kind ?? "chat") === "chat") {
    dispatchWebhook(project, "feedback.reply", updated, opts.message);
  }
  // Người góp ý nhận thông báo đẩy khi góp ý của chính họ có trả lời mới / hoàn thành / không thực hiện (nền, lỗi bị nuốt).
  notifyReporter(project, updated, { from: fb.status, to: opts.autoClosed ? null : to, message: opts.message });
  return updated;
}

export async function addMessage(
  project: Project,
  fb: Feedback,
  m: { role: string; kind?: string; authorName?: string | null; body: string },
) {
  const msg = await prisma.message.create({
    data: { feedbackId: fb.id, role: m.role, kind: m.kind ?? "chat", authorName: m.authorName ?? null, body: m.body },
  });
  // Chạm updatedAt để widget đang mở biết có nội dung mới mà tải lại luồng.
  const updated = await prisma.feedback.update({ where: { id: fb.id }, data: { updatedAt: new Date() } });
  if (m.role !== "user" && (m.kind ?? "chat") === "chat") dispatchWebhook(project, "feedback.reply", updated, m);
  if (m.role === "user" && (m.kind ?? "chat") === "chat") notifyExternal(project, updated, "reply", m.body);
  notifyReporter(project, updated, { from: updated.status, to: null, message: m });
  return msg;
}

/** Khoảng chờ trước mỗi lần gửi lại webhook. */
const WEBHOOK_RETRY_MS = [5_000, 60_000];

/**
 * Báo ứng dụng chủ (POST, ký HMAC-SHA256 bằng khoá dự án trong header X-Hub-Signature). Gửi nền,
 * hỏng thì ghi Event `webhook_fail` chứ không làm hỏng thao tác chính — người dùng không nên mất
 * câu trả lời chỉ vì ứng dụng chủ đang bảo trì.
 */
export function dispatchWebhook(
  project: Project,
  event: "feedback.reply" | "feedback.status",
  fb: Feedback,
  message?: { role: string; kind?: string; authorName?: string | null; body: string },
) {
  if (!project.webhookUrl) return;
  void (async () => {
    try {
      const body = JSON.stringify({
        event,
        project: project.slug,
        at: new Date().toISOString(),
        feedback: {
          id: fb.id,
          title: fb.title,
          status: fb.status,
          kind: fb.kind,
          type: fb.type,
          reporterId: fb.reporterId,
          reporterName: fb.reporterName,
          adminNote: fb.adminNote,
        },
        ...(message
          ? { message: { role: message.role, kind: message.kind ?? "chat", authorName: message.authorName ?? null, body: message.body } }
          : {}),
      });
      const send = () => fetch(project.webhookUrl!, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Hub-Event": event,
          "X-Hub-Signature": `sha256=${hmacHex(decrypt(project.signingSecretEnc), body)}`,
        },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      // Ứng dụng đang khởi động lại (không kết nối được, 502/503/504) thì thử lại. KHÔNG thử lại khi hết giờ hay lỗi khác:
      // bên kia có thể đã nhận, gửi nữa là người dùng nhận trùng thông báo.
      for (let attempt = 0; ; attempt++) {
        const res = await send().catch((e: unknown) => e as Error);
        const err = res instanceof Error ? res : res.status >= 300 ? new Error(`HTTP ${res.status}`) : null;
        if (!err) break;
        const refused = res instanceof Error && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes((res.cause as { code?: string } | undefined)?.code ?? "");
        const busy = !(res instanceof Error) && [502, 503, 504].includes(res.status);
        const wait = WEBHOOK_RETRY_MS[attempt];
        if (wait === undefined || !(refused || busy)) throw err;
        await new Promise((r) => setTimeout(r, wait));
      }
    } catch (e) {
      await prisma.event
        .create({ data: { feedbackId: fb.id, kind: "webhook_fail", actor: "system", detail: { event, error: String(e).slice(0, 300) } } })
        .catch(() => {});
    }
  })();
}

export const canSeeFeedback = (fb: Feedback, project: Project, user: HubUser | null) =>
  !!user && (fb.reporterId === user.uid || (!!user.role && project.adminRoles.includes(user.role)));

const INTERNAL_FIELDS = [
  "approvedBy", "claimedBy", "claimedAt", "costUsd", "agentRuns", "scopeViolation", "rolledBack", "guardrailKind", "guardrailDetail", "guardrailAt",
  "reporterEmail", "priority",
  // Nghiên cứu: người gửi không được biết mình ở nhánh nào (biết thì đổi hành vi, hỏng phép so sánh).
  "research", "aiModelRun", "agentVersion", "promptHash",
] as const;

/** Bỏ các trường vận hành nội bộ (chi phí, ai đang giữ việc, email…) trước khi trả cho người gửi thường. */
export function forEndUser<T extends object>(fb: T): Omit<T, (typeof INTERNAL_FIELDS)[number]> {
  const out = { ...fb } as Record<string, unknown>;
  for (const k of INTERNAL_FIELDS) delete out[k];
  return out as Omit<T, (typeof INTERNAL_FIELDS)[number]>;
}
