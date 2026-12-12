/**
 * Tin tóm tắt buổi sáng: mỗi quản trị viên đã đăng ký thiết bị (Web Push) nhận MỘT thông báo gom số liệu của các dự án
 * họ được thấy. Gọi từ cron của máy chủ qua POST /api/cron/digest (xem docs/DEPLOY.md). Chỉ đọc dữ liệu, không đổi gì.
 * Nội dung góp ý là dữ liệu không đáng tin: chỉ đưa tiêu đề đã gộp khoảng trắng và cắt ngắn, hiển thị dạng chữ thuần.
 */
import { withBase } from "./base-path";
import { hubName } from "./env";
import { prisma } from "./prisma";
import { deliverPush, pushConfigured } from "./push";
import { OPEN_STATUSES } from "./status";

export type DigestProject = { id: string; slug: string; name: string };
export type DigestStats = {
  projects: DigestProject[];
  /** Góp ý mới trong cửa sổ, mới nhất trước. */
  created: { projectId: string; title: string }[];
  /** Tin nhắn mới của người gửi trong cửa sổ, theo dự án. */
  replies: { projectId: string }[];
  /** Số góp ý còn mở theo dự án và số trong đó chưa duyệt (chỉ dự án "Làm ngay" mới có Duyệt). */
  open: Map<string, { total: number; unapproved: number }>;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** Ngày dd/mm theo giờ Việt Nam, và khoá ngày yyyy-mm-dd làm `tag` để thông báo lặp thay thế nhau. */
export function vnDate(now: Date): { label: string; key: string } {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const g = (t: string) => f.find((p) => p.type === t)?.value ?? "";
  return { label: `${g("day")}/${g("month")}`, key: `${g("year")}-${g("month")}-${g("day")}` };
}

/** Phần thuần của tin tóm tắt (kiểm thử được không cần DB): thu hẹp số liệu về các dự án được phép rồi dựng chữ. Trả null nếu không có dự án nào. */
export function composeDigest(stats: DigestStats, allowed: Set<string> | "all", now: Date, hours = 24): { title: string; body: string; tag: string } | null {
  const projects = stats.projects.filter((p) => allowed === "all" || allowed.has(p.id));
  if (!projects.length) return null;
  const ids = new Set(projects.map((p) => p.id));
  const name = new Map(projects.map((p) => [p.id, p.name]));
  const created = stats.created.filter((c) => ids.has(c.projectId));
  const replies = stats.replies.filter((r) => ids.has(r.projectId)).length;
  let open = 0;
  let unapproved = 0;
  const perProject: { name: string; n: number }[] = [];
  for (const p of projects) {
    const o = stats.open.get(p.id);
    if (!o?.total) continue;
    open += o.total;
    unapproved += o.unapproved;
    perProject.push({ name: p.name, n: o.total });
  }
  perProject.sort((a, b) => b.n - a.n);
  const d = vnDate(now);
  const lines: string[] = [];
  if (!created.length && !replies && !open) {
    lines.push("Không có góp ý mới và không còn việc nào đang mở.");
  } else {
    lines.push(`${hours} giờ qua: ${created.length} góp ý mới, ${replies} tin nhắn mới`);
    lines.push(`Còn mở: ${open}${unapproved ? ` (chưa duyệt ${unapproved})` : ""}`);
    if (perProject.length) lines.push(perProject.slice(0, 4).map((p) => `${clip(flat(p.name), 24)} ${p.n}`).join(" · ") + (perProject.length > 4 ? " · …" : ""));
    if (created[0]) lines.push(`Mới nhất: ${clip(flat(created[0].title), 90)} (${clip(flat(name.get(created[0].projectId) ?? ""), 24)})`);
  }
  return { title: `📋 ${hubName()} · sáng ${d.label}`, body: lines.join("\n"), tag: `digest-${d.key}` };
}

async function loadStats(now: Date, hours: number): Promise<DigestStats> {
  const since = new Date(now.getTime() - hours * 3600_000);
  const live = { deletedAt: null };
  const [projects, created, replies, openAll, openUnapproved] = await Promise.all([
    prisma.project.findMany({ select: { id: true, slug: true, name: true } }),
    prisma.feedback.findMany({ where: { ...live, createdAt: { gte: since }, source: { not: "import" } }, orderBy: { createdAt: "desc" }, take: 500, select: { projectId: true, title: true } }),
    prisma.message.findMany({ where: { role: "user", kind: "chat", createdAt: { gte: since }, feedback: live }, take: 1000, select: { feedback: { select: { projectId: true } } } }),
    prisma.feedback.groupBy({ by: ["projectId"], where: { ...live, status: { in: [...OPEN_STATUSES] } }, _count: { _all: true } }),
    prisma.feedback.groupBy({ by: ["projectId"], where: { ...live, status: { in: [...OPEN_STATUSES] }, approvedAt: null, project: { mode: "execute" } }, _count: { _all: true } }),
  ]);
  const unapproved = new Map(openUnapproved.map((r) => [r.projectId, r._count._all]));
  const open = new Map(openAll.map((r) => [r.projectId, { total: r._count._all, unapproved: unapproved.get(r.projectId) ?? 0 }]));
  return { projects, created, replies: replies.map((m) => ({ projectId: m.feedback.projectId })), open };
}

/** Gửi tin tóm tắt tới mọi quản trị viên còn quyền và có ít nhất một thiết bị đã đăng ký. Mỗi người chỉ thấy số liệu của dự án mình được xem. */
export async function sendDailyDigest(now = new Date(), hours = 24): Promise<{ admins: number; devices: number; sent: number; skipped?: string }> {
  if (!pushConfigured()) return { admins: 0, devices: 0, sent: 0, skipped: "máy chủ chưa có khoá VAPID" };
  const admins = await prisma.adminUser.findMany({
    where: { disabled: false, pushSubs: { some: {} } },
    select: { superAdmin: true, memberships: { select: { projectId: true } }, pushSubs: { select: { id: true, endpoint: true, p256dh: true, auth: true } } },
  });
  if (!admins.length) return { admins: 0, devices: 0, sent: 0, skipped: "chưa có thiết bị nào đăng ký" };
  const stats = await loadStats(now, hours);
  let devices = 0;
  let sent = 0;
  let recipients = 0;
  for (const a of admins) {
    const msg = composeDigest(stats, a.superAdmin ? "all" : new Set(a.memberships.map((m) => m.projectId)), now, hours);
    if (!msg) continue;
    recipients++;
    devices += a.pushSubs.length;
    // TTL dài: điện thoại tắt máy lúc 7h vẫn nhận được khi mở lại trong ngày.
    sent += await deliverPush(a.pushSubs, JSON.stringify({ ...msg, url: withBase("/board") }), 12 * 3600);
  }
  return { admins: recipients, devices, sent };
}
