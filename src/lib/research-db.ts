/**
 * Ghi dữ liệu nghiên cứu — PHẦN ĐỤNG DB. Logic thuần ở ./research.ts.
 * Mọi hàm ở đây "nuốt lỗi": ghi nghiên cứu hỏng KHÔNG BAO GIỜ được làm hỏng việc gửi/xử lý góp ý của người dùng.
 */
import type { Feedback, Prisma, Project } from "@prisma/client";
import { prisma } from "./prisma";
import {
  assignExperiments,
  checkReceived,
  parseResearch,
  readFeedbackResearch,
  withReceived,
  type FeedbackResearch,
} from "./research";

export async function isOptedOut(projectId: string, reporterId: string) {
  const r = await prisma.researchOptOut.findUnique({ where: { projectId_reporterId: { projectId, reporterId } }, select: { id: true } });
  return Boolean(r);
}

/** Phân nhánh lúc tạo (gọi TRƯỚC khi ghi góp ý để có `research` ngay trong cùng lệnh tạo). */
export async function researchForNew(
  project: Project,
  f: { feedbackId: string; reporterId: string; reporterRole?: string | null; kind: string },
): Promise<FeedbackResearch | null> {
  try {
    const cfg = parseResearch(project.research);
    if (!cfg) return null;
    const anonymous = f.reporterId.startsWith("anon:");
    const optedOut = anonymous ? false : await isOptedOut(project.id, f.reporterId);
    return assignExperiments(cfg, {
      feedbackId: f.feedbackId,
      reporterId: f.reporterId,
      reporterRole: f.reporterRole,
      kind: f.kind,
      anonymous,
      optedOut,
      now: new Date(),
    });
  } catch {
    return null;
  }
}

/** Sự kiện nghiên cứu (assigned | received | exposure | verdict | run). */
export async function researchEvent(feedbackId: string, kind: string, actor: string, detail: Prisma.InputJsonValue) {
  await prisma.event.create({ data: { feedbackId, kind, actor, detail } }).catch(() => {});
}

/**
 * Ghi "thực nhận" cho một thí nghiệm. Chỉ ghi lần đầu; nhánh/thí nghiệm sai thì trả lỗi (cho API máy báo 400).
 * Cập nhật có điều kiện theo `updatedAt` cũ để hai bên ghi cùng lúc không đè mất của nhau.
 */
export async function recordReceived(
  project: Project,
  fb: Feedback,
  r: { key: string; arm: string; how: string },
  actor: string,
): Promise<{ ok: true; recorded: boolean } | { ok: false; error: string }> {
  const cfg = parseResearch(project.research);
  const fr = readFeedbackResearch(fb.research);
  const err = checkReceived(cfg, fr, r);
  if (err) return { ok: false, error: err };
  const next = withReceived(fr!, r, new Date());
  if (!next) return { ok: true, recorded: false };
  const u = await prisma.feedback.updateMany({
    where: { id: fb.id, updatedAt: fb.updatedAt },
    data: { research: next as unknown as Prisma.InputJsonValue },
  });
  if (u.count === 0) {
    // Có bên khác vừa ghi: đọc lại và thử một lần nữa.
    const fresh = await prisma.feedback.findUnique({ where: { id: fb.id } });
    if (!fresh) return { ok: false, error: "Không tìm thấy góp ý" };
    const fr2 = readFeedbackResearch(fresh.research);
    const n2 = fr2 && withReceived(fr2, r, new Date());
    if (!n2) return { ok: true, recorded: false };
    await prisma.feedback.update({ where: { id: fb.id }, data: { research: n2 as unknown as Prisma.InputJsonValue } });
  }
  await researchEvent(fb.id, "received", actor, { key: r.key, arm: r.arm, how: r.how, assigned: fr!.assigned[r.key] ?? null });
  return { ok: true, recorded: true };
}
