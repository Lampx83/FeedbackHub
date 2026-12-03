import { validGaId, validHistatsSid } from "./view-counter";

/**
 * Cấu hình từ biến môi trường. Thiếu khoá bí mật khi chạy thật là lỗi to, không rơi về giá trị
 * mặc định: một khoá đoán được còn tệ hơn không chạy.
 */
function secret(name: string): string {
  const v = process.env[name];
  if (v && v.length >= 16) return v;
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error(`Thiếu biến môi trường ${name} (tối thiểu 16 ký tự).`);
  }
  return `dev-only-${name}-0123456789abcdef`;
}

export const authSecret = () => secret("AUTH_SECRET");
export const encryptionKey = () => secret("HUB_ENCRYPTION_KEY");
export const dataDir = () => process.env.HUB_DATA_DIR || "./data";
/** Địa chỉ công khai của hub — để in vào đoạn mã nhúng. */
export const publicUrl = () => (process.env.HUB_PUBLIC_URL || "").replace(/\/$/, "");
/** Tên hiển thị của hệ thống (đặt HUB_NAME để mỗi nơi triển khai một tên). Chỉ là nhãn: URL, khoá và biến môi trường giữ nguyên. */
export const hubName = () => (process.env.HUB_NAME || "").replace(/\s+/g, " ").trim().slice(0, 60) || "Feedback Hub";
/** Mã khách OAuth (loại "Web") của Google để bật "Đăng nhập bằng Google". Là mã công khai (không phải bí mật); rỗng = tắt. */
export const googleClientId = () => (process.env.HUB_GOOGLE_CLIENT_ID || "").trim();
/** Bộ đếm lượt xem ở trang đăng nhập (mã công khai, không phải bí mật). Rỗng hoặc sai định dạng = tắt. */
export const viewCounterIds = () => ({
  histatsSid: validHistatsSid((process.env.HUB_HISTATS_SID || "").trim()),
  gaId: validGaId((process.env.HUB_GA_ID || "").trim()),
});
