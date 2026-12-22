import { rejectCron } from "@/lib/cron-auth";
import { runFollowUps } from "@/lib/followup-db";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Nhắc người gửi lâu chưa trả lời / tạm đóng, ở các dự án đã bật. `?dry=1` chỉ liệt kê, không gửi gì. */
export async function POST(req: Request) {
  return rejectCron(req) ?? json({ ok: true, ...(await runFollowUps({ dryRun: new URL(req.url).searchParams.get("dry") === "1" })) });
}
