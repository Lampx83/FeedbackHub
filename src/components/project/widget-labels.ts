import type { Theme } from "@/lib/theme";
import type { WidgetFeatures } from "@/lib/widget-config";

/** Nhãn tiếng Việt cho các lựa chọn của widget, dùng chung ở tab Giao diện, Tính năng và quy tắc theo trang. */
type L<T extends string> = Record<T, string>;
type T<K extends keyof Theme> = NonNullable<Theme[K]> & string;

export const DISPLAY_LABEL: L<T<"display">> = { drawer: "Ngăn bên cạnh (sidebar)", dialog: "Hộp thoại giữa màn hình", popover: "Khung nhỏ cạnh nút", sheet: "Tấm trượt từ dưới lên" };
export const LAUNCHER_LABEL: L<T<"launcher">> = { circle: "Nút tròn, chỉ biểu tượng", pill: "Nút dài, có chữ", tab: "Thẻ dọc bám mép màn hình", none: "Không vẽ nút" };
export const SIZE_LABEL: L<T<"size">> = { sm: "Nhỏ", md: "Vừa", lg: "Lớn" };
export const SIDE_LABEL: L<T<"side">> = { auto: "Cùng bên với nút", left: "Bên trái", right: "Bên phải" };
export const BACKDROP_LABEL: L<T<"backdrop">> = { auto: "Tự động (có, trừ khung nhỏ)", on: "Làm mờ trang phía sau", off: "Không, vẫn dùng được trang" };
export const POSITION_LABEL: L<T<"position">> = { "bottom-right": "Dưới bên phải", "bottom-left": "Dưới bên trái", "top-right": "Trên bên phải", "top-left": "Trên bên trái" };

export const TYPE_PICKER_LABEL: L<WidgetFeatures["typePicker"]> = { select: "Danh sách thả xuống", buttons: "Hàng nút bấm", hidden: "Ẩn, dùng loại chọn sẵn" };
export const BODY_LABEL: L<WidgetFeatures["bodyField"]> = { optional: "Có, không bắt buộc", required: "Có, bắt buộc", hidden: "Ẩn" };
export const CONTACT_LABEL: L<WidgetFeatures["contactFields"]> = { optional: "Có, không bắt buộc", required: "Có, bắt buộc", off: "Không hỏi" };
export const HISTORY_LABEL: L<WidgetFeatures["history"]> = { below: "Ngay dưới biểu mẫu", tab: "Thẻ riêng “Đã gửi”", off: "Không hiện" };
export const AFTER_SEND_LABEL: L<WidgetFeatures["afterSend"]> = { stay: "Giữ hộp mở", close: "Cảm ơn rồi tự đóng" };
export const DEVICE_LABEL: L<WidgetFeatures["devices"]> = { all: "Mọi thiết bị", desktop: "Chỉ máy tính, máy tính bảng", mobile: "Chỉ điện thoại" };
export const SHOT_LABEL = { default: "Có, chọn sẵn", optional: "Có, người gửi tự chọn", off: "Tắt" } as const;

export const options = <K extends string>(labels: Record<K, string>) => Object.entries(labels) as [K, string][];
