import type { Prisma } from "@prisma/client";
import { attentionFor, DONE_REPLY_DAYS, type Attention } from "./attention";
import { prisma } from "./prisma";

export type AttentionItem = Attention & { id: string; projectId: string; title: string; kind: string; status: string };

/** Đọc các góp ý đang chờ phía mình trong phạm vi `where` (nơi gọi phải tự ràng theo dự án được phép), gấp nhất trước. */
export async function loadAttention(where: Prisma.FeedbackWhereInput, now = new Date()): Promise<AttentionItem[]> {
  const rows = await prisma.feedback.findMany({
    where: {
      AND: [
        where,
        { source: { notIn: ["system", "import"] } },
        { OR: [{ status: { in: ["pending", "reviewing"] } }, { status: { in: ["done", "rejected"] }, updatedAt: { gte: new Date(now.getTime() - DONE_REPLY_DAYS * 86_400_000) } }] },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true, projectId: true, title: true, kind: true, status: true, priority: true, createdAt: true,
      messages: { where: { kind: "chat" }, orderBy: { createdAt: "asc" }, select: { role: true, createdAt: true } },
    },
  });
  return rows
    .flatMap((f) => {
      const a = attentionFor({ ...f, chats: f.messages }, now);
      return a ? [{ ...a, id: f.id, projectId: f.projectId, title: f.title, kind: f.kind, status: f.status }] : [];
    })
    .sort((a, b) => b.score - a.score || a.since.getTime() - b.since.getTime());
}
