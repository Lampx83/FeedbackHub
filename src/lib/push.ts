/**
 * Thông báo đẩy của trình duyệt (Web Push, chuẩn VAPID): tới được cả khi đã đóng mọi tab hub.
 * Chỉ bật khi máy chủ có HUB_VAPID_PUBLIC / HUB_VAPID_PRIVATE (tạo bằng `npx web-push generate-vapid-keys`).
 * Nội dung góp ý là dữ liệu không đáng tin: chỉ đưa tiêu đề đã cắt ngắn vào thông báo (trình duyệt hiển thị dạng chữ thuần).
 */
import type { Feedback, Project } from "@prisma/client";
import webpush from "web-push";
import { withBase } from "./base-path";
import { publicUrl } from "./env";
import { prisma } from "./prisma";
import { assertPublicHttpUrl } from "./safe-url";
import { GUARDRAIL_LABEL, KIND_LABEL, type GuardrailKind } from "./status";

export const pushConfigured = () => Boolean(process.env.HUB_VAPID_PUBLIC && process.env.HUB_VAPID_PRIVATE);
export const vapidPublicKey = () => process.env.HUB_VAPID_PUBLIC ?? "";

/** Chỉ nhận địa chỉ đẩy của các dịch vụ trình duyệt đã biết — endpoint do máy khách gửi lên, không để hub gọi tới nơi tuỳ ý. */
const PUSH_HOSTS = ["googleapis.com", "mozilla.com", "push.apple.com", "notify.windows.com", ...(process.env.HUB_PUSH_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];
export function pushEndpointOk(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.username && !u.password && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const link = (slug: string, id: string) => withBase(`/board?project=${encodeURIComponent(slug)}&id=${encodeURIComponent(id)}`);

/** Đẩy tới mọi thiết bị đã đăng ký của quản trị viên CÒN quyền với dự án (kiểm lúc gửi, không lúc đăng ký). Nền, lỗi bị nuốt. */
export async function pushToAdmins(
  project: Pick<Project, "id" | "slug" | "name">,
  fb: Pick<Feedback, "id" | "title" | "kind" | "reporterName"> & Partial<Pick<Feedback, "body" | "pagePath" | "guardrailKind" | "guardrailDetail">>,
  event: "new" | "reply" | "guardrail",
  /** Nội dung tin vừa gửi (khi người gửi trả lời); các sự kiện khác lấy từ chính góp ý. */
  snippet?: string,
) {
  if (!pushConfigured()) return;
  const subs = await prisma.pushSubscription.findMany({
    where: { admin: { disabled: false, OR: [{ superAdmin: true }, { memberships: { some: { projectId: project.id } } }] } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
    take: 200,
  });
  if (!subs.length) return;
  const what = event === "guardrail" ? "Hàng rào chặn lượt AI" : event === "reply" ? "Trả lời mới" : fb.kind === "bug" ? "Báo lỗi mới" : "Góp ý mới";
  const icon = event === "guardrail" ? "🚧" : event === "reply" ? "💬" : fb.kind === "bug" ? "🐞" : "💡";
  const label = event === "guardrail" ? (GUARDRAIL_LABEL[fb.guardrailKind as GuardrailKind] ?? "hàng rào an toàn") : (KIND_LABEL[fb.kind as keyof typeof KIND_LABEL] ?? fb.kind);
  // Đủ ý để đọc ngay trên màn hình khoá: tiêu đề, đoạn đầu nội dung, rồi loại · người gửi · trang. Tất cả là chữ thuần đã cắt ngắn.
  const flat = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
  const title = flat(fb.title);
  const excerpt = flat(event === "reply" ? snippet : event === "guardrail" ? fb.guardrailDetail : fb.body);
  const meta = [label, clip(flat(fb.reporterName), 40), fb.pagePath && event === "new" ? clip(flat(fb.pagePath), 60) : ""].filter(Boolean).join(" · ");
  const payload = JSON.stringify({
    title: `${icon} ${what} · ${clip(project.name, 40)}`,
    body: [clip(title, 120), excerpt && excerpt !== title ? clip(excerpt, 220) : "", meta].filter(Boolean).join("\n"),
    url: link(project.slug, fb.id),
    tag: `${event}-${fb.id}`,
  });
  await deliverPush(subs, payload);
}

/** Đẩy một tin tới đúng những người được nêu, nếu họ còn quyền với dự án. Nền, lỗi bị nuốt. `path` là đường dẫn trong bảng điều khiển. */
export async function pushToPeople(project: Pick<Project, "id" | "name">, adminIds: string[], msg: { title: string; body: string; path: string; tag: string }) {
  if (!pushConfigured() || !adminIds.length) return;
  const subs = await prisma.pushSubscription.findMany({
    where: { adminId: { in: adminIds }, admin: { disabled: false, OR: [{ superAdmin: true }, { memberships: { some: { projectId: project.id } } }] } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
    take: 200,
  });
  await deliverPush(subs, JSON.stringify({ title: clip(`${msg.title} · ${project.name}`, 100), body: clip(msg.body, 300), url: withBase(msg.path), tag: msg.tag }));
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

/** Bảng đăng ký cần dọn khi thiết bị đã huỷ: của quản trị viên hay của người góp ý. */
export type PushTable = "admin" | "reporter";

/** Hàm gửi một thông báo tới một thiết bị; ném lỗi có `statusCode` khi dịch vụ đẩy từ chối. Tách ra để kiểm thử không cần mạng. */
export type PushSender = (sub: Sub, payload: string, ttl: number) => Promise<void>;

const sendWithWebPush: PushSender = async (s, payload, ttl) => {
  await assertPublicHttpUrl(s.endpoint);
  await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
    vapidDetails: { subject: process.env.HUB_VAPID_SUBJECT || publicUrl() || "mailto:admin@example.com", publicKey: process.env.HUB_VAPID_PUBLIC!, privateKey: process.env.HUB_VAPID_PRIVATE! },
    TTL: ttl,
    timeout: 8000,
  });
};

/**
 * Lõi gửi: gọi `send` cho từng thiết bị; thiết bị đã huỷ (404/410) hoặc endpoint không thuộc dịch vụ đẩy đã biết
 * thì gom lại và gọi `purge` xoá khỏi CSDL. Lỗi khác (mạng, 5xx) giữ nguyên đăng ký để lần sau thử lại. Trả số thiết bị gửi được.
 */
export async function deliverVia(send: PushSender, purge: (ids: string[]) => Promise<unknown>, subs: Sub[], payload: string, ttl = 3600): Promise<number> {
  const dead: string[] = [];
  let sent = 0;
  await Promise.allSettled(
    subs.map(async (s) => {
      if (!pushEndpointOk(s.endpoint)) return void dead.push(s.id);
      try {
        await send(s, payload, ttl);
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) dead.push(s.id); // thiết bị đã huỷ đăng ký
      }
    }),
  );
  if (dead.length) await Promise.resolve(purge(dead)).catch(() => {});
  return sent;
}

/** Gửi một nội dung tới các thiết bị đã đăng ký; thiết bị đã huỷ (404/410) hoặc endpoint không hợp lệ bị xoá. Trả số thiết bị gửi được. */
export async function deliverPush(subs: Sub[], payload: string, ttl = 3600, table: PushTable = "admin"): Promise<number> {
  if (!pushConfigured() || !subs.length) return 0;
  const purge = (ids: string[]) =>
    table === "reporter"
      ? prisma.reporterPushSubscription.deleteMany({ where: { id: { in: ids } } })
      : prisma.pushSubscription.deleteMany({ where: { id: { in: ids } } });
  return deliverVia(sendWithWebPush, purge, subs, payload, ttl);
}
