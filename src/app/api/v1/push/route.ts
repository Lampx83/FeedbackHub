import { z } from "zod";
import { NOTIFY_LINK_AUDIENCE, TOKEN_AUDIENCE, authenticateUser, bearerAudience } from "@/lib/auth-user";
import { preflight, withCors } from "@/lib/cors";
import { fail, json, readBody } from "@/lib/http";
import { pushConfigured, vapidPublicKey } from "@/lib/push";
import { clientIp, rateLimit } from "@/lib/rate";
import { prismaStore, registerReporterDevice, unregisterReporterDevice } from "@/lib/reporter-push";

export const runtime = "nodejs";
export const OPTIONS = (req: Request) => preflight(req);

/**
 * Thông báo đẩy của NGƯỜI GÓP Ý. Xác thực bằng token người dùng của ứng dụng chủ (widget) hoặc token liên kết
 * thông báo (trang /notify của hub, xem mintNotifyLink). Mọi thao tác chỉ chạm vào đăng ký của CHÍNH người trong token.
 */
async function identify(req: Request) {
  const audience = bearerAudience(req) === NOTIFY_LINK_AUDIENCE ? NOTIFY_LINK_AUDIENCE : TOKEN_AUDIENCE;
  const a = await authenticateUser(req, audience);
  if (!a.ok) return a;
  if (!a.user) return { ok: false as const, response: fail(401, "Cần đăng nhập") };
  return { ok: true as const, project: a.project, who: { projectId: a.project.id, reporterId: a.user.uid } };
}

/** Trạng thái: máy chủ có bật không, khoá công khai (để trình duyệt đăng ký), số thiết bị của người gọi. */
export async function GET(req: Request) {
  const a = await identify(req);
  if (!a.ok) return a.response;
  const cors = <T extends Response>(r: T) => withCors(req, a.project.allowedOrigins, r);
  if (!pushConfigured()) return cors(json({ enabled: false }));
  return cors(json({ enabled: true, publicKey: vapidPublicKey(), devices: await prismaStore.count(a.who) }));
}

const sub = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

/** Đăng ký một thiết bị của chính mình. Chỉ nhận địa chỉ của dịch vụ đẩy trình duyệt đã biết (chống SSRF). */
export async function POST(req: Request) {
  const a = await identify(req);
  if (!a.ok) return a.response;
  const cors = <T extends Response>(r: T) => withCors(req, a.project.allowedOrigins, r);
  if (!pushConfigured()) return cors(fail(503, "Máy chủ chưa bật thông báo đẩy"));
  if (!rateLimit(`rpush:${a.who.projectId}:${a.who.reporterId}`, 20, 10 * 60_000) || !rateLimit(`rpush-ip:${clientIp(req)}`, 60, 10 * 60_000)) {
    return cors(fail(429, "Thao tác quá nhanh, thử lại sau ít phút"));
  }
  const body = await readBody(req, sub);
  if (!body.ok) return cors(body.response);
  const { endpoint, keys } = body.value;
  const r = await registerReporterDevice(prismaStore, a.who, { endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: req.headers.get("user-agent") });
  if (!r.ok) return cors(fail(r.status, r.error));
  return cors(json({ ok: true }));
}

/** Tắt thông báo ở một thiết bị của chính mình. Đăng ký của người khác không bao giờ bị chạm tới (trả ok như nhau, không lộ có hay không). */
export async function DELETE(req: Request) {
  const a = await identify(req);
  if (!a.ok) return a.response;
  const cors = <T extends Response>(r: T) => withCors(req, a.project.allowedOrigins, r);
  const body = await readBody(req, z.object({ endpoint: z.string().max(2000) }));
  if (!body.ok) return cors(body.response);
  await unregisterReporterDevice(prismaStore, a.who, body.value.endpoint);
  return cors(json({ ok: true }));
}
