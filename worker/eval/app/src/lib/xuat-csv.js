import { diemTongKet, nhanTrangThai } from "./diem.js";
const o = (v) => `"${String(v).replaceAll('"', '""')}"`;
export const xuatCsv = (ds) =>
  [["Họ tên", "Điểm tổng kết", "Trạng thái"], ...ds.map((sv) => [sv.ten, diemTongKet(sv), nhanTrangThai(sv)])]
    .map((r) => r.map(o).join(","))
    .join("\r\n");
