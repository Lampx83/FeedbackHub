/**
 * Thông báo đẩy cho NGƯỜI GÓP Ý (sinh viên…): khi góp ý của chính họ có trả lời mới từ quản trị viên (hoặc AI),
 * hoặc được chuyển sang hoàn thành / không thực hiện, máy của họ nhận một thông báo.
 *
 * Nguyên tắc (xem CLAUDE.md, quy tắc 3 và 5):
 *  - Người nhận chỉ là những thiết bị đăng ký dưới ĐÚNG cặp (projectId, reporterId) của góp ý; lọc lại một lần nữa ở đây
 *    chứ không tin hoàn toàn vào truy vấn, để một lỗi ở tầng lưu trữ không biến thành rò rỉ sang người khác.
 *  - Nội dung chỉ gồm tiêu đề góp ý CỦA CHÍNH người nhận và đoạn đầu của câu trả lời, đã cắt ngắn, dạng chữ thuần.
 *  - Phần logic không đụng mạng/CSDL trực tiếp (nhận `deps`) để kiểm thử được: `npm run test:unit`.
 */
import type { Feedback, Project } from "@prisma/client";
import { withBase } from "./base-path";
import { deliverPush, pushConfigured, pushEndpointOk } from "./push";
import { prisma } from "./prisma";

/** Mỗi người góp ý (trong một dự án) đăng ký tối đa ngần này thiết bị. */
export const MAX_REPORTER_DEVICES = 5;

export type ReporterEvent =
  | { kind: "reply"; snippet?: string }
  | { kind: "awaiting"; snippet?: string }
  | { kind: "done"; snippet?: string }
  | { kind: "rejected"; snippet?: string };

type MessageLike = { role: string; kind?: string | null; body?: string | null };

/**
 * Quyết định có báo người góp ý không và báo gì. `to` là trạng thái mới (nếu vừa đổi), `from` là trạng thái cũ.
 * Chỉ báo khi có TIN TRÒ CHUYỆN từ người khác (quản trị/AI, không phải chính người gửi; không phải tiến trình `progress`
 * hay mốc `system`), hoặc khi góp ý vừa sang hoàn thành / không thực hiện. Mục hỏi đáp (`question`) không báo:
 * người dùng đang ở ngay trong khung chat đó.
 */
export function reporterEventFor(input: { feedbackKind: string; from?: string | null; to?: string | null; message?: MessageLike | null }): ReporterEvent | null {
  if (input.feedbackKind === "question") return null;
  const m = input.message;
  const chat = m && m.role !== "user" && (m.kind ?? "chat") === "chat" && m.body?.trim() ? m : null;
  const snippet = chat?.body ?? undefined;
  const changed = Boolean(input.to) && input.to !== input.from;
  if (changed && input.to === "done") return { kind: "done", snippet };
  if (changed && input.to === "rejected") return { kind: "rejected", snippet };
  if (!chat) return null;
  return { kind: input.to === "awaiting_user" ? "awaiting" : "reply", snippet };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const flat = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * Địa chỉ mở khi bấm thông báo: chính trang của ứng dụng chủ nơi gửi góp ý (widget ở đó tự mở đúng góp ý nhờ `#fh-open=<id>`).
 * Chỉ nhận http(s); bỏ thông tin đăng nhập trong URL và phần `#` cũ. Không có thì về trang thiết lập của hub.
 */
export function openLinkFor(fb: Pick<Feedback, "id" | "pageUrl">): string {
  try {
    if (fb.pageUrl) {
      const u = new URL(fb.pageUrl);
      if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password) {
        u.hash = `fh-open=${encodeURIComponent(fb.id)}`;
        return u.href;
      }
    }
  } catch {
    /* rơi xuống mặc định */
  }
  return withBase("/notify");
}

const HEADLINE: Record<ReporterEvent["kind"], string> = {
  reply: "💬 Có trả lời mới cho góp ý của bạn",
  awaiting: "❓ Góp ý của bạn cần bạn trả lời",
  done: "✅ Góp ý của bạn đã hoàn thành",
  rejected: "ℹ️ Góp ý của bạn không được thực hiện",
};

/** Nội dung thông báo (chuỗi JSON cho service worker). Ngắn: tiêu đề góp ý của chính người nhận + đoạn đầu câu trả lời. */
export function reporterPayload(project: Pick<Project, "name">, fb: Pick<Feedback, "id" | "title" | "pageUrl">, ev: ReporterEvent): string {
  const excerpt = flat(ev.snippet);
  const hint = ev.kind === "done" && !excerpt ? "Mở lên xem và cho biết đã đúng ý bạn chưa." : "";
  return JSON.stringify({
    title: `${HEADLINE[ev.kind]}`,
    body: [`«${clip(flat(fb.title), 80)}»`, excerpt ? clip(excerpt, 110) : hint, clip(flat(project.name), 40)].filter(Boolean).join("\n"),
    url: openLinkFor(fb),
    // Cùng một góp ý thì thông báo mới thay thông báo cũ, không chất đống trên màn hình khoá.
    tag: `rp-${fb.id}`,
    // Địa chỉ nằm ở ứng dụng chủ (có thể khác nguồn với hub): service worker chỉ cho mở khi có cờ này, mà cờ chỉ hub đặt được.
    app: true,
  });
}

export type ReporterSubRow = { id: string; projectId: string; reporterId: string; endpoint: string; p256dh: string; auth: string };

export type ReporterPushDeps = {
  configured: () => boolean;
  findSubs: (projectId: string, reporterId: string) => Promise<ReporterSubRow[]>;
  send: (subs: ReporterSubRow[], payload: string, ttl: number) => Promise<number>;
};

export const defaultDeps: ReporterPushDeps = {
  configured: pushConfigured,
  findSubs: (projectId, reporterId) =>
    prisma.reporterPushSubscription.findMany({
      where: { projectId, reporterId },
      select: { id: true, projectId: true, reporterId: true, endpoint: true, p256dh: true, auth: true },
      take: MAX_REPORTER_DEVICES * 2,
    }),
  send: (subs, payload, ttl) => deliverPush(subs, payload, ttl, "reporter"),
};

/** Báo người góp ý của `fb`. Trả số thiết bị đã gửi được. Không ném lỗi (chạy nền, không được làm hỏng thao tác chính). */
export async function pushToReporter(
  project: Pick<Project, "id" | "name">,
  fb: Pick<Feedback, "id" | "projectId" | "reporterId" | "title" | "pageUrl">,
  ev: ReporterEvent,
  deps: ReporterPushDeps = defaultDeps,
): Promise<number> {
  try {
    if (!deps.configured() || !fb.reporterId || fb.projectId !== project.id) return 0;
    // Lọc lại: chỉ thiết bị đúng dự án + đúng người gửi của góp ý này.
    const subs = (await deps.findSubs(project.id, fb.reporterId)).filter((s) => s.projectId === project.id && s.reporterId === fb.reporterId);
    if (!subs.length) return 0;
    // TTL 24 giờ: điện thoại tắt máy qua đêm vẫn nhận được khi bật lại, nhưng không đẩy tin quá cũ.
    return await deps.send(subs, reporterPayload(project, fb, ev), 24 * 3600);
  } catch {
    return 0;
  }
}

/** Gọi từ chỗ ghi tin nhắn / đổi trạng thái: tự quyết có báo không, chạy nền. */
export function notifyReporter(
  project: Project,
  fb: Feedback,
  change: { from?: string | null; to?: string | null; message?: MessageLike | null },
) {
  if (fb.deletedAt) return; // góp ý trong thùng rác: không báo
  const ev = reporterEventFor({ feedbackKind: fb.kind, ...change });
  if (ev) void pushToReporter(project, fb, ev).catch(() => {});
}

/* ───────────────────────────── Đăng ký / huỷ thiết bị ───────────────────────────── */

export type ReporterIdent = { projectId: string; reporterId: string };
export type DeviceInput = { endpoint: string; p256dh: string; auth: string; userAgent?: string | null };

/** Lưu trữ đăng ký. MỌI thao tác đều ràng theo (projectId, reporterId) của người gọi — không có đường nào theo endpoint trần. */
export type ReporterSubStore = {
  /** Số thiết bị khác (endpoint khác) của người này. */
  countOthers: (who: ReporterIdent, endpoint: string) => Promise<number>;
  upsert: (who: ReporterIdent, d: DeviceInput) => Promise<void>;
  /** Xoá đúng đăng ký có endpoint này CỦA người này; trả số dòng đã xoá. */
  remove: (who: ReporterIdent, endpoint: string) => Promise<number>;
  count: (who: ReporterIdent) => Promise<number>;
};

export const prismaStore: ReporterSubStore = {
  countOthers: (w, endpoint) => prisma.reporterPushSubscription.count({ where: { ...w, NOT: { endpoint } } }),
  upsert: async (w, d) => {
    // Cùng một thiết bị (endpoint) đổi người dùng đăng nhập thì thuộc về người đăng ký sau cùng.
    await prisma.reporterPushSubscription.upsert({
      where: { endpoint: d.endpoint },
      create: { ...w, endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, userAgent: d.userAgent ?? null },
      update: { ...w, p256dh: d.p256dh, auth: d.auth },
    });
  },
  remove: async (w, endpoint) => (await prisma.reporterPushSubscription.deleteMany({ where: { ...w, endpoint } })).count,
  count: (w) => prisma.reporterPushSubscription.count({ where: w }),
};

export type RegisterResult = { ok: true } | { ok: false; status: 400; error: string };

export async function registerReporterDevice(store: ReporterSubStore, who: ReporterIdent, d: DeviceInput): Promise<RegisterResult> {
  if (!pushEndpointOk(d.endpoint)) return { ok: false, status: 400, error: "Địa chỉ đẩy không được chấp nhận" };
  if ((await store.countOthers(who, d.endpoint)) >= MAX_REPORTER_DEVICES) {
    return { ok: false, status: 400, error: `Tối đa ${MAX_REPORTER_DEVICES} thiết bị — hãy tắt thông báo ở thiết bị cũ trước` };
  }
  await store.upsert(who, { ...d, userAgent: d.userAgent?.slice(0, 200) || null });
  return { ok: true };
}

export async function unregisterReporterDevice(store: ReporterSubStore, who: ReporterIdent, endpoint: string): Promise<number> {
  return store.remove(who, endpoint);
}
