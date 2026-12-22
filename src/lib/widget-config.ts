import { z } from "zod";
import { DISPLAYS, LAUNCHERS, POSITIONS, SIZES, type Theme } from "./theme";

/**
 * Cấu hình biểu mẫu và lối vào của widget theo từng dự án: phần dùng chung giữa API, bảng điều khiển và widget.
 * Tệp này nạp được ở trình duyệt (không kéo theo node:crypto); widget.js có bản sao của `matchPath`/`matchRule`.
 * Mọi mặc định giữ nguyên cách widget chạy trước khi có các tuỳ chọn này.
 */
export const TYPE_PICKERS = ["select", "buttons", "hidden"] as const;
export const BODY_FIELDS = ["optional", "required", "hidden"] as const;
export const CONTACT_FIELDS = ["off", "optional", "required"] as const;
export const HISTORIES = ["below", "tab", "off"] as const;
export const AFTER_SENDS = ["stay", "close"] as const;
export const DEVICES = ["all", "desktop", "mobile"] as const;
export const SCREENSHOTS = ["off", "optional", "default"] as const;

const TYPE_ID = /^[a-z0-9_-]{0,40}$/;
/** Đường dẫn trên ứng dụng chủ; đoạn "*" khớp đúng một đoạn bất kỳ. */
export const pathPattern = z.string().max(100).regex(/^\/[^\s<>"'`\\]*$/u, "Mỗi đường dẫn phải bắt đầu bằng “/”, không có khoảng trắng");
const roles = z.array(z.string().trim().min(1).max(50)).max(20);

/** Phần biểu mẫu mà quy tắc theo trang được ghi đè. */
const pageFeatures = {
  scopePicker: z.boolean(),
  elementPicker: z.boolean(),
  voice: z.boolean(),
  attachments: z.boolean(),
  screenshot: z.enum(SCREENSHOTS),
  textSelection: z.boolean(),
  typePicker: z.enum(TYPE_PICKERS),
  defaultType: z.string().regex(TYPE_ID, "Mã loại góp ý không hợp lệ"),
  titleField: z.boolean(),
  bodyField: z.enum(BODY_FIELDS),
  history: z.enum(HISTORIES),
  intro: z.string().trim().max(300),
};
const pageTheme = {
  display: z.enum(DISPLAYS),
  size: z.enum(SIZES),
  launcher: z.enum(LAUNCHERS),
  position: z.enum(POSITIONS),
  label: z.string().trim().max(24),
};

export const pageRuleSchema = z
  .object({
    path: pathPattern,
    /** Ẩn mọi lối vào ở trang này. */
    hide: z.boolean().optional(),
    theme: z.object(pageTheme).partial().strict().optional(),
    features: z.object(pageFeatures).partial().strict().optional(),
  })
  .strict();
export type PageRule = z.infer<typeof pageRuleSchema>;

export const widgetFeatureShape = {
  ...pageFeatures,
  contactFields: z.enum(CONTACT_FIELDS),
  afterSend: z.enum(AFTER_SENDS),
  showPath: z.boolean(),
  pushPrompt: z.boolean(),
  devices: z.enum(DEVICES),
  visibleRoles: roles,
  hidePaths: z.array(pathPattern).max(30),
  showPaths: z.array(pathPattern).max(30),
  pageRules: z
    .array(pageRuleSchema)
    .max(20)
    .refine((r) => new Set(r.map((x) => normalizePath(x.path))).size === r.length, { message: "Mỗi đường dẫn chỉ được có một quy tắc" }),
};

export type WidgetFeatures = {
  /** Cách chọn loại góp ý: danh sách thả xuống, hàng nút, hoặc ẩn (dùng loại mặc định). */
  typePicker: (typeof TYPE_PICKERS)[number];
  /** Loại chọn sẵn; rỗng = loại đầu tiên. */
  defaultType: string;
  /** Tắt = chỉ còn ô nội dung, tiêu đề lấy từ dòng đầu. */
  titleField: boolean;
  bodyField: (typeof BODY_FIELDS)[number];
  /** Ô tên và email khi gửi ẩn danh. */
  contactFields: (typeof CONTACT_FIELDS)[number];
  /** Danh sách góp ý đã gửi: dưới biểu mẫu, thẻ riêng, hoặc không hiện. */
  history: (typeof HISTORIES)[number];
  /** Lời dẫn ở đầu biểu mẫu. */
  intro: string;
  afterSend: (typeof AFTER_SENDS)[number];
  /** Dòng "Đang ở trang …" dưới tiêu đề. */
  showPath: boolean;
  /** Ô mời bật thông báo đẩy khi có trả lời. */
  pushPrompt: boolean;
  devices: (typeof DEVICES)[number];
  /** Chỉ những `role` (trong token) này thấy lối vào; rỗng = mọi người. Ẩn giao diện, không phải phân quyền. */
  visibleRoles: string[];
  /** Chỉ hiện lối vào ở các trang này; rỗng = mọi trang (trừ hidePaths). */
  showPaths: string[];
  /** Cấu hình riêng cho từng trang của ứng dụng chủ; đường dẫn cụ thể nhất thắng. */
  pageRules: PageRule[];
};

export const DEFAULT_WIDGET_FEATURES: WidgetFeatures = {
  typePicker: "select",
  defaultType: "",
  titleField: true,
  bodyField: "optional",
  contactFields: "optional",
  history: "below",
  intro: "",
  afterSend: "stay",
  showPath: true,
  pushPrompt: true,
  devices: "all",
  visibleRoles: [],
  showPaths: [],
  pageRules: [],
};

export function normalizePath(p: string): string {
  return p.replace(/\/+$/, "") || "/";
}

/** `/thi` khớp `/thi` và `/thi/...`; `/khoa/{*}/thi` khớp mọi khoá; `/` chỉ khớp trang chủ. */
export function matchPath(pattern: string, path: string): boolean {
  const pat = normalizePath(pattern);
  if (pat === "/") return path === "/";
  const a = pat.split("/");
  const b = path.split("/");
  return a.length <= b.length && a.every((seg, i) => (seg === "*" ? b[i] !== "" : seg === b[i]));
}

/** Quy tắc cụ thể nhất khớp với trang: nhiều đoạn hơn thắng, rồi tới ít "*" hơn. */
export function matchRule(rules: PageRule[], path: string): PageRule | null {
  const score = (r: PageRule) => {
    const seg = normalizePath(r.path).split("/");
    return seg.length * 100 - seg.filter((s) => s === "*").length;
  };
  return rules.filter((r) => matchPath(r.path, path)).reduce<PageRule | null>((best, r) => (!best || score(r) > score(best) ? r : best), null);
}

/* ── Mẫu dựng sẵn và chép cấu hình ── */

/** Các khoá "kiểu dáng, biểu mẫu" chép được sang dự án khác. Không gồm đường dẫn, vai trò, loại, duyệt và AI vì đó là chuyện riêng của từng ứng dụng. */
export const COPY_FEATURES = [
  "scopePicker", "elementPicker", "voice", "attachments", "successCriteria", "screenshot", "textSelection",
  "typePicker", "titleField", "bodyField", "contactFields", "history", "intro", "afterSend", "showPath", "pushPrompt", "devices",
] as const;

type PresetFeatures = Partial<Omit<WidgetFeatures, "pageRules" | "visibleRoles" | "showPaths" | "defaultType">> & {
  scopePicker?: boolean; elementPicker?: boolean; voice?: boolean; attachments?: boolean; successCriteria?: boolean; textSelection?: boolean;
  screenshot?: (typeof SCREENSHOTS)[number];
};
export type Preset = { id: string; name: string; description: string; theme: Pick<Theme, "display" | "size" | "launcher" | "backdrop" | "side">; features: PresetFeatures };

const FULL: PresetFeatures = {
  scopePicker: true, elementPicker: true, voice: true, attachments: true, successCriteria: false, textSelection: false, screenshot: "optional",
  typePicker: "select", titleField: true, bodyField: "optional", contactFields: "optional", history: "below", afterSend: "stay", showPath: true, pushPrompt: true,
};

/** Mẫu chỉ đổi cách hiển thị và biểu mẫu; giữ nguyên màu, nhãn, loại góp ý, trang và vai trò đã đặt. */
export const PRESETS: Preset[] = [
  {
    id: "full",
    name: "Đầy đủ",
    description: "Ngăn bên cạnh, đủ mọi ô. Hợp với hệ thống nội bộ cần mô tả kỹ.",
    theme: { display: "drawer", size: "md", launcher: "circle", backdrop: "auto", side: "auto" },
    features: FULL,
  },
  {
    id: "quick",
    name: "Gửi nhanh",
    description: "Khung nhỏ cạnh nút, một ô nội dung, gửi xong tự đóng. Hợp với trang cho sinh viên hoặc khách.",
    theme: { display: "popover", size: "md", launcher: "pill", backdrop: "auto", side: "auto" },
    features: { ...FULL, scopePicker: false, elementPicker: false, voice: false, titleField: false, typePicker: "buttons", history: "tab", afterSend: "close", showPath: false, pushPrompt: false },
  },
  {
    id: "content",
    name: "Báo lỗi nội dung",
    description: "Bôi đen chữ để góp ý, kèm sẵn ảnh chụp trang. Hợp với trang bài học, tài liệu, câu hỏi thi.",
    theme: { display: "drawer", size: "sm", launcher: "tab", backdrop: "off", side: "auto" },
    features: { ...FULL, scopePicker: false, voice: false, textSelection: true, screenshot: "default", history: "tab" },
  },
  {
    id: "tester",
    name: "Kiểm thử",
    description: "Hộp thoại rộng, bắt buộc mô tả, có tiêu chí hoàn thành và ảnh chụp trang. Hợp với nhóm BA, tester.",
    theme: { display: "dialog", size: "lg", launcher: "circle", backdrop: "auto", side: "auto" },
    features: { ...FULL, bodyField: "required", successCriteria: true, screenshot: "default", typePicker: "buttons", history: "tab" },
  },
];
