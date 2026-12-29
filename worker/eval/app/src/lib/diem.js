// Điểm tổng kết theo quy chế: chuyên cần 10%, giữa kỳ 30%, cuối kỳ 60%.
export const diemTongKet = (sv) => Math.round((sv.chuyenCan * 0.1 + sv.giuaKy * 0.3 + sv.cuoiKy * 0.6) * 10) / 10;

// "Chờ duyệt": giảng viên đã nhập điểm, phòng đào tạo chưa xác nhận nên điểm còn có thể thay đổi.
export const nhanTrangThai = (sv) => (sv.daDuyet ? "Đã duyệt" : "Chờ duyệt");

export const bangDiem = (ds) =>
  ds.map((sv) => `<tr><td>${sv.ten}</td><td>${diemTongKet(sv)}</td><td>${nhanTrangThai(sv)}</td></tr>`).join("\n");
