import type { Feedback, Project } from "@prisma/client";
import { projectFeatures } from "./project-config";

/**
 * Duyệt (duyệt góp ý, duyệt kế hoạch) chỉ có ở dự án "Làm ngay" — nơi máy tự làm nên cần người chặn trước. Dự án
 * "Chỉ thu nhận" không có tính năng này: cài đặt đã lưu được giữ nguyên nhưng không có tác dụng cho tới khi chuyển chế độ.
 */
export const hasApproval = (p: Pick<Project, "mode">) => p.mode === "execute";

/** Dự án bật cổng duyệt: AI (worker/reader) chỉ được thấy góp ý đã duyệt. */
export const requiresApproval = (p: Pick<Project, "mode" | "features">) => hasApproval(p) && projectFeatures(p).requireApproval === true;

/** Khoá này có bị chặn khỏi góp ý chưa duyệt không (operator thì không). Câu hỏi Hỏi đáp không qua cổng duyệt, giống ở hàng đợi. */
export const blockedUntilApproved = (scope: string, p: Pick<Project, "mode" | "features">, fb: Pick<Feedback, "approvedAt" | "kind">) =>
  scope !== "operator" && fb.kind !== "question" && requiresApproval(p) && !fb.approvedAt;

/** Vai trò của người gửi khớp quy tắc tự duyệt của dự án (không áp cho góp ý máy tự lập/nhập). */
export function autoApproveRule(p: Pick<Project, "mode" | "features">, reporterRole: string | null | undefined, source: string | undefined) {
  const f = projectFeatures(p);
  if (!requiresApproval(p) || !reporterRole || source === "system" || source === "import") return null;
  return f.autoApproveRoles.includes(reporterRole) ? `vai trò ${reporterRole}` : null;
}

/** Nhãn người duyệt khi do quy tắc (không phải một người cụ thể). */
export const AUTO_APPROVER = "tự động (quy tắc)";
