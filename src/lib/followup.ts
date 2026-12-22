/**
 * Theo dõi góp ý "chờ người gửi trả lời": nhắc MỘT lần, rồi (nếu dự án cho phép) tạm đóng. Phần thuần, không đụng CSDL.
 * Mặc định TẮT ở mọi dự án: đây là tin gửi tới người thật, phải do quản trị dự án bật.
 */
export type FollowUp = {
  enabled: boolean;
  /** Người gửi im lặng ngần này ngày thì nhắc. */
  remindDays: number;
  /** Im lặng ngần này ngày thì tạm đóng; null = chỉ nhắc, không bao giờ tự đóng. */
  closeDays: number | null;
};
export const DEFAULT_FOLLOW_UP: FollowUp = { enabled: false, remindDays: 7, closeDays: null };
/** Luôn cách lời nhắc ít nhất ngần này ngày mới được đóng, kể cả khi góp ý đã im từ lâu trước lúc bật tính năng. */
export const CLOSE_GRACE_DAYS = 7;
/** Mỗi dự án mỗi lượt xử lý tối đa ngần này góp ý: bật lên không dội hàng chục thông báo cùng lúc. */
export const MAX_PER_RUN = 20;

const DAY = 86_400_000;
export type FollowUpDetail = { step: "remind" | "close"; messageId?: string };
export type FollowUpInput = {
  status: string;
  kind: string;
  createdAt: Date;
  chats: { id: string; role: string; createdAt: Date }[];
  events: { kind: string; toStatus: string | null; detail: unknown; createdAt: Date }[];
};
export type FollowUpPlan = { step: "remind" | "close"; waitedDays: number; closeInDays: number | null };

export const followUpDetail = (e: { kind: string; detail: unknown }): FollowUpDetail | null =>
  e.kind === "followup" && e.detail && typeof e.detail === "object" ? (e.detail as FollowUpDetail) : null;

export function planFollowUp(f: FollowUpInput, cfg: FollowUp, now: Date): FollowUpPlan | null {
  if (!cfg.enabled || f.status !== "awaiting_user" || f.kind === "question") return null;
  const reminders = f.events.filter((e) => followUpDetail(e)?.step === "remind");
  // Chính lời nhắc cũng là một tin của AI: không được tính, không thì mỗi lần nhắc lại đặt đồng hồ về 0.
  const reminderIds = new Set(reminders.map((e) => followUpDetail(e)?.messageId));
  const asks = f.chats.filter((c) => c.role !== "user" && !reminderIds.has(c.id)).map((c) => c.createdAt.getTime());
  const waits = f.events.filter((e) => e.kind === "status" && e.toStatus === "awaiting_user").map((e) => e.createdAt.getTime());
  const since = Math.max(f.createdAt.getTime(), ...asks, ...waits);
  // Người gửi nhắn sau cùng thì bóng ở phía mình, không được nhắc họ.
  if (f.chats.some((c) => c.role === "user" && c.createdAt.getTime() > since)) return null;
  const waited = (now.getTime() - since) / DAY;
  const reminded = reminders.map((e) => e.createdAt.getTime()).filter((t) => t > since).sort((a, b) => b - a)[0];
  if (reminded === undefined) {
    if (waited < cfg.remindDays) return null;
    return { step: "remind", waitedDays: Math.floor(waited), closeInDays: cfg.closeDays === null ? null : Math.max(CLOSE_GRACE_DAYS, Math.ceil(cfg.closeDays - waited)) };
  }
  if (cfg.closeDays === null || waited < cfg.closeDays || (now.getTime() - reminded) / DAY < CLOSE_GRACE_DAYS) return null;
  return { step: "close", waitedDays: Math.floor(waited), closeInDays: null };
}

export const remindText = (p: Pick<FollowUpPlan, "closeInDays">) =>
  `Tôi nhắc lại góp ý này vì đang chờ bạn trả lời tin nhắn ở trên. Nếu mọi thứ đã ổn, bạn chỉ cần nhắn “đã ổn”.${
    p.closeInDays === null ? "" : ` Nếu chưa nhận được phản hồi, khoảng ${p.closeInDays} ngày nữa tôi sẽ tạm đóng góp ý; bạn vẫn mở lại được bằng cách nhắn vào đây.`
  }`;
export const CLOSE_TEXT = "Tôi tạm đóng góp ý này vì chưa nhận được phản hồi của bạn. Nếu vẫn cần xử lý, bạn nhắn vào đây, góp ý sẽ tự mở lại.";
/** public/widget.js nhận ra góp ý tạm đóng nhờ phần đầu "Tạm đóng vì": đổi chữ ở đây thì đổi cả bên đó. */
export const CLOSE_NOTE = "Tạm đóng vì chưa nhận được phản hồi của người gửi.";

/** Góp ý đang đóng là do hub tạm đóng (chứ không phải đã làm xong)? `events` mới nhất trước. */
export const isAutoClosed = (status: string, latest: { kind: string; detail: unknown } | null | undefined) => status === "done" && Boolean(latest) && followUpDetail(latest!)?.step === "close";
