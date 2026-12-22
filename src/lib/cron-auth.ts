import { safeEqual } from "./crypto";
import { fail } from "./http";
import { clientIp, rateLimit } from "./rate";

/**
 * Khoá cho cron của máy chủ (HUB_CRON_SECRET ≥ 24 ký tự, gửi qua `Authorization: Bearer …`). Trả phản hồi lỗi, hoặc null nếu được phép.
 * Chưa đặt khoá thì 404 như chưa có route. Phiên quản trị và khoá máy không thay được khoá này.
 */
export function rejectCron(req: Request) {
  const secret = process.env.HUB_CRON_SECRET ?? "";
  if (secret.length < 24) return fail(404, "Chưa bật");
  if (!rateLimit(`cron:${clientIp(req)}`, 20, 10 * 60_000)) return fail(429, "Thử quá nhiều lần, vui lòng đợi ít phút");
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return got && safeEqual(got, secret) ? null : fail(401, "Khoá không đúng");
}
