/** Đang có AI xử lý (worker giữ lượt trong 3 giờ gần đây): không bỏ vào thùng rác dưới chân worker. */
export const BUSY_MESSAGE = "AI đang xử lý góp ý này. Hãy yêu cầu dừng hoặc đợi xong rồi mới bỏ vào thùng rác.";
export function isBeingWorked(fb: { status: string; claimedBy: string | null; claimedAt: Date | null }): boolean {
  return (fb.status === "reviewing" || fb.status === "deploying") && Boolean(fb.claimedBy) && Boolean(fb.claimedAt) && Date.now() - fb.claimedAt!.getTime() < 3 * 3600_000;
}
