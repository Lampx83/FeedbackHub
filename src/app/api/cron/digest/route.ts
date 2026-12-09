import { safeEqual } from "@/lib/crypto";
import { sendDailyDigest } from "@/lib/digest";
import { fail, json } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Kích hoạt tin tóm tắt buổi sáng (thông báo đẩy). Cron của máy chủ gọi mỗi ngày, xem scripts/cron-digest.sh.
 * Chỉ bật khi đặt HUB_CRON_SECRET (≥ 24 ký tự); khoá gửi qua `Authorization: Bearer …`. Không bật thì 404 như chưa có route.
 */
export async function POST(req: Request) {
  const secret = process.env.HUB_CRON_SECRET ?? "";
  if (secret.length < 24) return fail(404, "Chưa bật");
  if (!rateLimit(`cron:${clientIp(req)}`, 20, 10 * 60_000)) return fail(429, "Thử quá nhiều lần, vui lòng đợi ít phút");
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!got || !safeEqual(got, secret)) return fail(401, "Khoá không đúng");
  return json({ ok: true, ...(await sendDailyDigest()) });
}
