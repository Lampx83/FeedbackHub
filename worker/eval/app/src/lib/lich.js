// Lịch học, buổi gần nhất trước. `ngay` dạng dd/mm/yyyy.
export const sapXep = (ds) => [...ds].sort((a, b) => (a.ngay < b.ngay ? -1 : 1));
export const lichHoc = (ds) => sapXep(ds).map((b) => `<li>${b.ngay} · ${b.gio} · ${b.phong} · ${b.noiDung}</li>`).join("\n");
