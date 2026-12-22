import { rejectCron } from "@/lib/cron-auth";
import { sendDailyDigest } from "@/lib/digest";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kích hoạt tin tóm tắt buổi sáng (thông báo đẩy). Cron của máy chủ gọi mỗi ngày, xem scripts/cron-digest.sh. */
export async function POST(req: Request) {
  return rejectCron(req) ?? json({ ok: true, ...(await sendDailyDigest()) });
}
