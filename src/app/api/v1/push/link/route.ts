import { NOTIFY_LINK_TTL_SECONDS, authenticateUser, mintNotifyLink } from "@/lib/auth-user";
import { preflight, withCors } from "@/lib/cors";
import { fail, json } from "@/lib/http";
import { pushConfigured } from "@/lib/push";
import { rateLimit } from "@/lib/rate";

export const runtime = "nodejs";
export const OPTIONS = (req: Request) => preflight(req);

/**
 * Widget (đã có token người dùng) xin một token liên kết thông báo để mở trang /notify của hub. Token này chỉ dùng được
 * cho /api/v1/push, sống 23 giờ — an toàn hơn đưa token thường (đọc/gửi được góp ý) lên thanh địa chỉ.
 */
export async function POST(req: Request) {
  const a = await authenticateUser(req); // chỉ token thường, không nhận chính token liên kết (không tự gia hạn vô hạn)
  if (!a.ok) return a.response;
  const cors = <T extends Response>(r: T) => withCors(req, a.project.allowedOrigins, r);
  if (!a.user) return cors(fail(401, "Cần đăng nhập"));
  if (!pushConfigured()) return cors(fail(503, "Máy chủ chưa bật thông báo đẩy"));
  if (!rateLimit(`rpush-link:${a.project.id}:${a.user.uid}`, 30, 10 * 60_000)) return cors(fail(429, "Thao tác quá nhanh, thử lại sau ít phút"));
  return cors(json({ token: await mintNotifyLink(a.project, a.user), expiresIn: NOTIFY_LINK_TTL_SECONDS }));
}
