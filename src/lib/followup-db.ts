import type { Prisma } from "@prisma/client";
import { addMessage, transition } from "./feedback";
import { CLOSE_NOTE, CLOSE_TEXT, isAutoClosed, MAX_PER_RUN, planFollowUp, remindText, type FollowUpDetail } from "./followup";
import { prisma } from "./prisma";
import { projectFeatures } from "./project-config";
import { AI_AUTHOR } from "./status";

const include = {
  messages: { where: { kind: "chat" }, orderBy: { createdAt: "asc" }, select: { id: true, role: true, createdAt: true } },
  events: { where: { kind: { in: ["status", "followup"] } }, orderBy: { createdAt: "asc" }, select: { kind: true, toStatus: true, detail: true, createdAt: true } },
} satisfies Prisma.FeedbackInclude;

export type FollowUpResult = { project: string; remind: number; close: number; items: { id: string; step: "remind" | "close"; waitedDays: number }[] };

let running = false;

/** Một lượt nhắc / tạm đóng cho mọi dự án đã bật. `dryRun` chỉ liệt kê việc sẽ làm, không ghi gì. */
export async function runFollowUps({ dryRun = false, now = new Date() } = {}): Promise<{ results: FollowUpResult[]; busy?: true }> {
  if (running) return { results: [], busy: true };
  running = true;
  try {
    const results: FollowUpResult[] = [];
    for (const project of await prisma.project.findMany()) {
      const cfg = projectFeatures(project).followUp;
      if (!cfg.enabled) continue;
      const out: FollowUpResult = { project: project.slug, remind: 0, close: 0, items: [] };
      const ids = await prisma.feedback.findMany({ where: { projectId: project.id, status: "awaiting_user", kind: { not: "question" }, source: { not: "system" } }, orderBy: { createdAt: "asc" }, select: { id: true } });
      for (const { id } of ids) {
        if (out.items.length >= MAX_PER_RUN) break;
        // Đọc lại ngay trước khi làm: người gửi có thể vừa trả lời.
        const row = await prisma.feedback.findUnique({ where: { id }, include });
        if (!row) continue;
        const { messages, events, ...fb } = row;
        const plan = planFollowUp({ ...fb, chats: messages, events }, cfg, now);
        if (!plan) continue;
        out.items.push({ id, step: plan.step, waitedDays: plan.waitedDays });
        out[plan.step]++;
        if (dryRun) continue;
        let detail: FollowUpDetail = { step: plan.step };
        if (plan.step === "remind") {
          const msg = await addMessage(project, fb, { role: "ai", authorName: AI_AUTHOR, body: remindText(plan) });
          detail = { ...detail, messageId: msg.id };
        } else {
          await transition(project, fb, "done", { actor: "system", autoClosed: true, fields: { adminNote: CLOSE_NOTE }, message: { role: "ai", authorName: AI_AUTHOR, body: CLOSE_TEXT } });
        }
        await prisma.event.create({ data: { feedbackId: id, kind: "followup", actor: "system", detail } });
      }
      results.push(out);
    }
    return { results };
  } finally {
    running = false;
  }
}

/** Người gửi nhắn vào góp ý do hub tạm đóng thì phải mở lại (đúng như lời hứa trong tin tạm đóng). */
export async function wasAutoClosed(fb: { id: string; status: string }): Promise<boolean> {
  if (fb.status !== "done") return false;
  const latest = await prisma.event.findFirst({ where: { feedbackId: fb.id, kind: { in: ["status", "followup"] } }, orderBy: { createdAt: "desc" }, select: { kind: true, detail: true } });
  return isAutoClosed(fb.status, latest);
}
