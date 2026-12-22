/**
 * Tin tóm tắt buổi sáng: mỗi quản trị viên đã đăng ký thiết bị (Web Push) nhận MỘT thông báo gom số liệu của các dự án
 * họ được thấy. Gọi từ cron của máy chủ qua POST /api/cron/digest (xem docs/DEPLOY.md). Chỉ đọc dữ liệu, không đổi gì.
 * Nội dung góp ý là dữ liệu không đáng tin: chỉ đưa tiêu đề đã gộp khoảng trắng và cắt ngắn, hiển thị dạng chữ thuần.
 */
import { attentionText, daysBetween, SILENT_DAYS } from "./attention";
import { loadAttention, type AttentionItem } from "./attention-db";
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
  /** Việc đang chờ phía mình, gấp nhất trước (xem lib/attention). */
  needs?: Pick<AttentionItem, "projectId" | "title" | "reason" | "days">[];
  /** Người gửi lâu chưa trả lời, theo dự án. */
  silent?: Map<string, number>;
  /** Trục trặc cần biết: webhook hỏng, worker im. */
  issues?: { projectId: string; text: string }[];
};

/** Worker của dự án "Làm ngay" im quá ngần này giờ thì báo. */
const WORKER_SILENT_HOURS = 6;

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
  const needs = (stats.needs ?? []).filter((n) => ids.has(n.projectId));
  const issues = (stats.issues ?? []).filter((i) => ids.has(i.projectId));
  const silent = [...(stats.silent ?? [])].reduce((n, [id, c]) => n + (ids.has(id) ? c : 0), 0);
  // Việc phải làm đứng trước số liệu: màn hình khoá chỉ hiện vài dòng đầu.
  for (const i of issues.slice(0, 2)) lines.push(`⚠️ ${clip(flat(name.get(i.projectId) ?? ""), 24)}: ${i.text}`);
  for (const n of needs.slice(0, 3)) lines.push(`• ${clip(flat(name.get(n.projectId) ?? ""), 24)}: ${clip(flat(n.title), 60)} (${attentionText(n)})`);
  if (needs.length > 3) lines.push(`… và ${needs.length - 3} việc nữa`);
  if (!created.length && !replies && !open) {
    lines.push("Không có góp ý mới và không còn việc nào đang mở.");
  } else {
    lines.push(`${hours} giờ qua: ${created.length} góp ý mới, ${replies} tin nhắn mới`);
    lines.push(`Còn mở: ${open}${unapproved ? ` (chưa duyệt ${unapproved})` : ""}`);
    if (perProject.length) lines.push(perProject.slice(0, 4).map((p) => `${clip(flat(p.name), 24)} ${p.n}`).join(" · ") + (perProject.length > 4 ? " · …" : ""));
    if (silent) lines.push(`${silent} góp ý chờ người gửi trả lời đã lâu`);
    if (created[0] && !needs.length) lines.push(`Mới nhất: ${clip(flat(created[0].title), 90)} (${clip(flat(name.get(created[0].projectId) ?? ""), 24)})`);
  }
  return { title: `📋 ${hubName()} · sáng ${d.label}${needs.length ? ` · ${needs.length} việc cần xem` : ""}`, body: lines.join("\n"), tag: `digest-${d.key}` };
}

async function loadStats(now: Date, hours: number): Promise<DigestStats> {
  const since = new Date(now.getTime() - hours * 3600_000);
  const live = { deletedAt: null };
  const [projects, created, replies, openAll, openUnapproved, needs, waiting, hookFails] = await Promise.all([
    prisma.project.findMany({ select: { id: true, slug: true, name: true, mode: true, workerSeenAt: true } }),
    prisma.feedback.findMany({ where: { ...live, createdAt: { gte: since }, source: { not: "import" } }, orderBy: { createdAt: "desc" }, take: 500, select: { projectId: true, title: true } }),
    prisma.message.findMany({ where: { role: "user", kind: "chat", createdAt: { gte: since }, feedback: live }, take: 1000, select: { feedback: { select: { projectId: true } } } }),
    prisma.feedback.groupBy({ by: ["projectId"], where: { ...live, status: { in: [...OPEN_STATUSES] } }, _count: { _all: true } }),
    prisma.feedback.groupBy({ by: ["projectId"], where: { ...live, status: { in: [...OPEN_STATUSES] }, approvedAt: null, project: { mode: "execute" } }, _count: { _all: true } }),
    loadAttention({}, now),
    prisma.feedback.findMany({
      where: { ...live, status: "awaiting_user", kind: { not: "question" } },
      select: { projectId: true, createdAt: true, messages: { where: { kind: "chat" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
    }),
    prisma.event.findMany({ where: { kind: "webhook_fail", createdAt: { gte: since }, feedback: live }, take: 1000, select: { feedback: { select: { projectId: true } } } }),
  ]);
  const count = (list: string[]) => list.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>());
  const silent = count(waiting.filter((f) => daysBetween(f.messages[0]?.createdAt ?? f.createdAt, now) >= SILENT_DAYS).map((f) => f.projectId));
  const issues = [...count(hookFails.map((e) => e.feedback.projectId))].map(([projectId, n]) => ({ projectId, text: `${n} lần báo cho ứng dụng bị lỗi` }));
  for (const p of projects) {
    // Chưa từng có worker thì không phải sự cố (dự án mới bật "Làm ngay").
    const h = p.mode === "execute" && p.workerSeenAt ? Math.floor((now.getTime() - p.workerSeenAt.getTime()) / 3600_000) : 0;
    if (h >= WORKER_SILENT_HOURS) issues.push({ projectId: p.id, text: `AI tự động im ${h >= 48 ? `${Math.floor(h / 24)} ngày` : `${h} giờ`}` });
  }
  const unapproved = new Map(openUnapproved.map((r) => [r.projectId, r._count._all]));
  const open = new Map(openAll.map((r) => [r.projectId, { total: r._count._all, unapproved: unapproved.get(r.projectId) ?? 0 }]));
  return { projects, created, replies: replies.map((m) => ({ projectId: m.feedback.projectId })), open, needs, silent, issues };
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
    sent += await deliverPush(a.pushSubs, JSON.stringify({ ...msg, url: withBase("/inbox") }), 12 * 3600);
  }
  return { admins: recipients, devices, sent };
}
