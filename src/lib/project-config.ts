import type { Project } from "@prisma/client";
import { DEFAULT_FOLLOW_UP, type FollowUp } from "./followup";
import { DEFAULT_TYPES, type TypeDef } from "./status";
import { parseResearch, publicResearch } from "./research";
import { parseTheme } from "./theme";

export type Features = {
  scopePicker: boolean;
  elementPicker: boolean;
  voice: boolean;
  attachments: boolean;
  planApproval: boolean;
  successCriteria: boolean;
  /** Ảnh chụp trang kèm góp ý: off = không; optional = có ô chọn (mặc định bỏ chọn); default = có ô chọn (mặc định chọn). */
  screenshot: "off" | "optional" | "default";
  /** Mô hình người gửi được chọn cho từng góp ý (chỉ có nghĩa khi mode=execute). */
  models: { id: string; label: string }[];
  /**
   * Bôi đen chữ → hiện bong bóng "Góp ý đoạn này" ngay cạnh vùng chọn; bấm vào thì mở ngăn góp ý với đoạn chữ điền
   * sẵn. Ứng dụng chủ không phải viết thêm mã.
   */
  textSelection: boolean;
  /** Chỉ hiện bong bóng khi bôi đen bên trong vùng khớp bộ chọn CSS này (vd. "#lesson-content, article"). Rỗng = cả trang. */
  selectionScope: string;
  /** Chỉ những `role` (trong token) này mới thấy bong bóng bôi đen. Rỗng = mọi người gửi được góp ý. */
  selectionRoles: string[];
  /**
   * Tiền tố đường dẫn mà widget tự ẩn mọi lối vào (nút nổi, nút gắn trong trang, bong bóng bôi đen), vd. trang làm bài thi.
   * So với `location.pathname` của ứng dụng chủ (gồm cả tiền tố đường dẫn nếu ứng dụng chạy dưới đường dẫn con).
   */
  hidePaths: string[];
  /**
   * Cổng duyệt: khoá worker/reader (AI) chỉ thấy và nhận góp ý ĐÃ ĐƯỢC quản trị dự án duyệt. Góp ý chưa duyệt (có thể chứa
   * lời chèn lệnh) không bao giờ tới AI. Khoá operator vẫn thấy tất cả.
   */
  requireApproval: boolean;
  /**
   * Quy tắc tự duyệt (chỉ có nghĩa khi requireApproval bật): góp ý của người có `role` (trong token) thuộc danh sách này
   * được duyệt ngay lúc gửi, ghi nhận là "tự động" trong nhật ký. Do quản trị dự án đặt; máy không đặt được. Rỗng = tắt.
   */
  autoApproveRoles: string[];
  /** Tự nhắc người gửi lâu chưa trả lời, và tạm đóng nếu cho phép (xem lib/followup). KHÔNG đưa ra cấu hình công khai. */
  followUp: FollowUp;
  /** Cấu hình AI-dev (xem WorkerSettings). KHÔNG đưa ra cấu hình công khai. */
  worker: WorkerSettings;
};

/**
 * Cấu hình AI-dev do quản trị dự án đặt trên hub. CHỈ THẮT CHẶT / BỔ SUNG, không nới: worker lấy min(hub, trần cục bộ) cho
 * ngân sách và thời gian, cộng dồn ranh giới. Đường dẫn được sửa, lệnh dựng/triển khai, khoá và mức giao tối đa luôn ở máy chạy worker.
 */
export type WorkerSettings = {
  /** Ngân sách tối đa mỗi lượt (USD). null = theo trần cục bộ. */
  budgetUsd: number | null;
  /** Thời gian tối đa mỗi lượt (giây). null = theo trần cục bộ. */
  timeoutSec: number | null;
  /** Hướng dẫn riêng cho AI của dự án này (văn bản thuần, đi vào prompt; không thay được quy tắc an toàn). */
  instructions: string;
  /** Ranh giới bổ sung (mỗi dòng một điều), cộng thêm vào ranh giới cục bộ. */
  boundaries: string[];
};

export const DEFAULT_WORKER: WorkerSettings = { budgetUsd: null, timeoutSec: null, instructions: "", boundaries: [] };

export function workerSettings(p: Pick<Project, "features">): WorkerSettings {
  return { ...DEFAULT_WORKER, ...((projectFeatures(p) as { worker?: Partial<WorkerSettings> }).worker ?? {}) };
}

export const DEFAULT_FEATURES: Features = {
  scopePicker: true,
  elementPicker: true,
  voice: true,
  attachments: true,
  planApproval: false,
  successCriteria: false,
  screenshot: "optional",
  models: [],
  textSelection: false,
  selectionScope: "",
  selectionRoles: [],
  hidePaths: [],
  requireApproval: false,
  autoApproveRoles: [],
  followUp: DEFAULT_FOLLOW_UP,
  worker: DEFAULT_WORKER,
};

export function projectTypes(p: Pick<Project, "types">): TypeDef[] {
  const t = p.types as unknown;
  return Array.isArray(t) && t.length ? (t as TypeDef[]) : DEFAULT_TYPES;
}

export function projectFeatures(p: Pick<Project, "features">): Features {
  return { ...DEFAULT_FEATURES, ...((p.features as Partial<Features>) ?? {}) };
}

/** Phần cấu hình công khai mà widget cần — KHÔNG chứa khoá bí mật hay webhook. */
export function publicConfig(p: Project) {
  const theme = parseTheme(p.theme);
  return {
    slug: p.slug,
    name: p.name,
    mode: p.mode,
    anonymousSubmit: p.anonymousSubmit,
    types: projectTypes(p),
    // Cấu hình AI-dev là nội bộ (hướng dẫn, ranh giới) — widget không cần, không để lộ.
    // Duyệt kế hoạch chỉ có ở dự án "Làm ngay" (xem lib/approval) — widget không hiện ô chọn ở dự án chỉ thu nhận.
    features: (({ worker: _w, followUp: _u, ...f }) => ({ ...f, planApproval: f.planApproval && p.mode === "execute" }))(projectFeatures(p)),
    theme: theme.ok ? theme.value : {},
    /** Chỉ thông báo đồng ý nghiên cứu (phiên bản, liên kết); KHÔNG lộ thí nghiệm/nhánh/muối. null = không bật. */
    research: publicResearch(parseResearch(p.research)),
  };
}
