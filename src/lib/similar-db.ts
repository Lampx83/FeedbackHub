import type { Feedback, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { rankSimilar } from "./similar";

export type SimilarItem = { id: string; title: string; kind: string; status: string; createdAt: Date; score: number; lastReply: string | null };

/**
 * Góp ý tương tự TRONG CÙNG dự án (không bao giờ sang dự án khác), kèm câu trả lời gần nhất để dùng lại.
 * `extra` để nơi gọi siết thêm phạm vi, vd. khoá worker chỉ được thấy góp ý đã duyệt.
 */
export async function findSimilar(fb: Pick<Feedback, "id" | "projectId" | "title" | "body" | "contentRef" | "pageTarget">, extra: Prisma.FeedbackWhereInput = {}): Promise<SimilarItem[]> {
  const pool = await prisma.feedback.findMany({
    where: { AND: [extra], projectId: fb.projectId, id: { not: fb.id }, kind: { not: "question" } },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, title: true, body: true, contentRef: true, pageTarget: true, kind: true, status: true, createdAt: true },
  });
  const top = rankSimilar(fb, pool);
  if (!top.length) return [];
  const replies = await prisma.message.findMany({
    where: { feedbackId: { in: top.map((t) => t.id) }, kind: "chat", role: { not: "user" } },
    orderBy: { createdAt: "desc" },
    distinct: ["feedbackId"],
    select: { feedbackId: true, body: true },
  });
  const last = new Map(replies.map((r) => [r.feedbackId, r.body.replace(/\s+/g, " ").trim().slice(0, 300)]));
  return top.map((t) => ({ id: t.id, title: t.title, kind: t.kind, status: t.status, createdAt: t.createdAt, score: t.score, lastReply: last.get(t.id) ?? null }));
}
