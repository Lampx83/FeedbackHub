/**
 * "Việc cần xem trước": từ các góp ý còn mở, chọn ra những việc đang chờ PHÍA MÌNH (người phụ trách hoặc AI) và xếp theo độ gấp.
 * Phần thuần, không đụng CSDL (kiểm thử: `npm run test:unit`); phần đọc CSDL ở attention-db.ts.
 * Dùng chung cho tin tóm tắt buổi sáng, trang "Cần quyết định" và API máy, để ba nơi không mỗi nơi một kiểu.
 */
const DAY = 86_400_000;

/** Người gửi im lặng quá ngần này ngày thì coi là "im lâu". */
export const SILENT_DAYS = 7;
/** Chưa ai trả lời quá ngần này ngày thì coi là trễ (lỗi và câu hỏi gấp hơn góp ý thường). */
export const LATE_DAYS = { bug: 1, question: 1, other: 3 } as const;
/** Người gửi nhắn thêm vào góp ý đã đóng (xong hoặc không thực hiện): chỉ nhắc trong ngần này ngày. */
export const DONE_REPLY_DAYS = 14;

export type AttentionReason = "replied" | "urgent" | "late";
export const ATTENTION_LABEL: Record<AttentionReason, string> = {
  replied: "người gửi vừa trả lời",
  urgent: "mức gấp",
  late: "chưa ai trả lời",
};

export type AttentionInput = {
  status: string;
  kind: string;
  priority: string | null;
  createdAt: Date;
  /** Tin đối thoại (kind=chat) theo thời gian tăng dần. */
  chats: { role: string; createdAt: Date }[];
};
export type Attention = { reason: AttentionReason; since: Date; days: number; score: number };

export const daysBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY);

/** Góp ý này có đang chờ phía mình không, vì sao, từ bao giờ. null = không phải việc của mình lúc này. */
export function attentionFor(f: AttentionInput, now: Date): Attention | null {
  const last = f.chats[f.chats.length - 1];
  const answered = f.chats.some((c) => c.role !== "user");
  const make = (reason: AttentionReason, since: Date, base: number): Attention => {
    const days = Math.max(0, daysBetween(since, now));
    // Chờ càng lâu càng gấp, nhưng chặn ở 14 ngày để một việc cũ không đè mãi lên việc mới.
    return { reason, since, days, score: base + Math.min(days, 14) };
  };
  const prio = f.priority === "urgent" ? 30 : f.priority === "high" ? 15 : f.priority === "low" ? -5 : 0;
  const kind = f.kind === "bug" ? 8 : 0;

  if (f.status === "done" || f.status === "rejected") {
    return last?.role === "user" && answered && daysBetween(last.createdAt, now) < DONE_REPLY_DAYS ? make("replied", last.createdAt, 10 + prio) : null;
  }
  if (f.status !== "pending" && f.status !== "reviewing") return null;
  if (last?.role === "user" && answered) return make("replied", last.createdAt, 20 + prio + kind);
  // "Đang làm" là đã có người nhận; chỉ lo tiếp nếu người gửi vừa nhắn (ở trên).
  if (f.status === "reviewing" || answered) return null;
  if (f.priority === "urgent" || f.priority === "high") return make("urgent", f.createdAt, prio + kind);
  const limit = f.kind === "bug" ? LATE_DAYS.bug : f.kind === "question" ? LATE_DAYS.question : LATE_DAYS.other;
  return daysBetween(f.createdAt, now) >= limit ? make("late", f.createdAt, prio + kind) : null;
}

/** "chưa ai trả lời, 6 ngày" / "người gửi vừa trả lời, hôm nay". */
export const attentionText = (a: Pick<Attention, "reason" | "days">) => `${ATTENTION_LABEL[a.reason]}, ${a.days ? `${a.days} ngày` : "hôm nay"}`;
