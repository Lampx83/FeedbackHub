// Tách khỏi project-config vì giao diện (client) cũng dùng: project-config kéo theo mã chỉ chạy ở máy chủ (node:crypto).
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
