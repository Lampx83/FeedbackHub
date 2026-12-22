"use client";

import { useState } from "react";
import { Alert, Card, Field, Input, Select } from "../ui/primitives";
import { SaveBar, useSaveBar } from "./SaveBar";
import { FONTS, ICONS, parseTheme, type Theme } from "@/lib/theme";
import { ChoiceField } from "./ChoiceField";
import type { ProjectData, Save } from "./types";
import { BACKDROP_LABEL, DISPLAY_LABEL, LAUNCHER_LABEL, POSITION_LABEL, SIDE_LABEL, SIZE_LABEL } from "./widget-labels";
import { WidgetPreview } from "./WidgetPreview";

type ColorKey = "primary" | "primaryText" | "bg" | "fg" | "border";

// Gợi ý trong ô trống; widget có mặc định riêng theo chế độ sáng/tối.
const LIGHT = { primary: "#1d4ed8", primaryText: "#ffffff", bg: "#ffffff", fg: "#1e293b", border: "#cbd5e1" } as const;

const COLOR_FIELDS: { key: ColorKey; label: string; hint: string }[] = [
  { key: "primary", label: "Màu chính", hint: "Nền nút nổi và nút Gửi." },
  { key: "primaryText", label: "Chữ trên nút", hint: "Chữ và biểu tượng nằm trên màu chính." },
  { key: "bg", label: "Màu nền", hint: "Nền của ngăn kéo góp ý." },
  { key: "fg", label: "Màu chữ", hint: "Chữ trong ngăn kéo." },
  { key: "border", label: "Màu viền", hint: "Viền ngăn kéo và các ô nhập." },
];

const FONT_LABEL: Record<string, string> = { inherit: "Theo trang của ứng dụng", system: "Phông hệ thống", serif: "Có chân (serif)", mono: "Đơn cách (mono)" };
const ICON_LABEL: Record<string, string> = { lightbulb: "Bóng đèn", chat: "Hội thoại", pencil: "Bút", flag: "Cờ", plus: "Dấu cộng" };
/** Câu chữ hay cần đổi. Một ô có thể ghi vào vài khoá của widget. */
const TEXTS: { keys: string[]; label: string; placeholder: string; mode?: "collect" | "execute" }[] = [
  { keys: ["title"], label: "Tiêu đề hộp góp ý", placeholder: "Theo nhãn trên nút" },
  { keys: ["title_ph_page"], label: "Gợi ý trong ô đầu tiên", placeholder: "Cần sửa gì ở trang này?" },
  { keys: ["body_ph", "body_ph_plain"], label: "Gợi ý trong ô mô tả", placeholder: "Mô tả cụ thể: chỗ nào, hiện đang thế nào…" },
  { keys: ["submit"], label: "Chữ trên nút gửi", placeholder: "Gửi góp ý", mode: "collect" },
  { keys: ["submit_ai"], label: "Chữ trên nút gửi", placeholder: "Gửi tới AI", mode: "execute" },
  { keys: ["sent"], label: "Lời cảm ơn sau khi gửi", placeholder: "Đã gửi. Cảm ơn bạn đã góp ý!", mode: "collect" },
  { keys: ["sent_ai"], label: "Lời báo sau khi gửi", placeholder: "Đã gửi — AI sẽ nhận trong khoảng 1 phút.", mode: "execute" },
];

const hex6 = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? "#" + v.slice(1).split("").map((c) => c + c).join("") : "#000000");

/** Lỗi của MỘT trường, dùng chính bộ kiểm của hub để khỏi lệch luật. */
function fieldError(key: keyof Theme, value: unknown): string | null {
  if (value === undefined) return null;
  const r = parseTheme({ [key]: value });
  return r.ok ? null : r.error.replace(/^[^:]+:\s*/, "");
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ThemeTab({ project, save, warnings }: { project: ProjectData; save: Save; warnings: string[] }) {
  const [draft, setDraft] = useState<Theme>(project.theme);
  const bar = useSaveBar(save);
  const dirty = !same(draft, project.theme);

  function set<K extends keyof Theme>(key: K, value: Theme[K] | "" | undefined) {
    setDraft((d) => {
      const next = { ...d };
      if (value === undefined || value === "" || (typeof value === "number" && Number.isNaN(value))) delete next[key];
      else next[key] = value as Theme[K];
      return next;
    });
  }

  function setText(keys: string[], value: string) {
    setDraft((d) => {
      const strings = { ...d.strings };
      for (const k of keys) {
        if (value) strings[k] = value;
        else delete strings[k];
      }
      const next = { ...d, strings };
      if (!Object.keys(strings).length) delete (next as Theme).strings;
      return next;
    });
  }

  const errors = (Object.keys(draft) as (keyof Theme)[]).filter((k) => k !== "strings").map((k) => [k, fieldError(k, draft[k])] as const).filter(([, e]) => e);
  const whole = parseTheme(draft);

  return (
    <div className="space-y-6">
      {warnings.length > 0 ? (
        <Alert tone="warn">
          <strong className="block">Cảnh báo tương phản (vẫn lưu được)</strong>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
        <Card className="p-5">
          <h2 className="text-base font-semibold">Cách hiển thị</h2>
          <p className="mb-4 mt-1 text-sm text-muted">Hộp góp ý mở ra thế nào và nút mở nằm ở đâu. Trên điện thoại, mọi kiểu trừ ngăn bên cạnh đều thành tấm trượt từ dưới lên. Thuộc tính <code className="font-mono">data-*</code> trong mã nhúng (nếu có) thắng cấu hình ở đây.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <ChoiceField label="Kiểu hộp góp ý" labels={DISPLAY_LABEL} value={draft.display ?? "drawer"} onChange={(v) => set("display", v)} />
            <ChoiceField label="Cỡ hộp" labels={SIZE_LABEL} value={draft.size ?? "md"} onChange={(v) => set("size", v)} />
            {(draft.display ?? "drawer") === "drawer" ? <ChoiceField label="Ngăn nằm bên" labels={SIDE_LABEL} value={draft.side ?? "auto"} onChange={(v) => set("side", v)} /> : null}
            <ChoiceField label="Trang phía sau" labels={BACKDROP_LABEL} value={draft.backdrop ?? "auto"} onChange={(v) => set("backdrop", v)} />
            <ChoiceField label="Nút mở" labels={LAUNCHER_LABEL} value={draft.launcher ?? "circle"} onChange={(v) => set("launcher", v)} hint={draft.launcher === "none" ? "Người dùng chỉ mở được bằng nút đặt sẵn trong trang hoặc khi bôi đen chữ." : draft.launcher === "tab" ? "Thẻ luôn nằm giữa chiều cao màn hình, ở bên trái hoặc phải theo vị trí." : undefined} />
            <ChoiceField label="Vị trí nút" labels={POSITION_LABEL} value={draft.position ?? "bottom-right"} onChange={(v) => set("position", v)} />
            <Field label="Biểu tượng">
              <Select value={draft.icon ?? ""} onChange={(e) => set("icon", e.target.value as Theme["icon"])}>
                <option value="">Mặc định</option>
                {ICONS.map((i) => (
                  <option key={i} value={i}>
                    {ICON_LABEL[i]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Cách mép ngang (px)" error={fieldError("offsetX", draft.offsetX)} hint="0 đến 200.">
              <Input type="number" min={0} max={200} step={1} value={draft.offsetX ?? ""} onChange={(e) => set("offsetX", e.target.value === "" ? undefined : Number(e.target.value))} placeholder="20" />
            </Field>
            <Field label="Cách mép dọc (px)" error={fieldError("offsetY", draft.offsetY)} hint="0 đến 200.">
              <Input type="number" min={0} max={200} step={1} value={draft.offsetY ?? ""} onChange={(e) => set("offsetY", e.target.value === "" ? undefined : Number(e.target.value))} placeholder="20" />
            </Field>
            <Field label="Nhãn" error={fieldError("label", draft.label)} hint="Chữ trên nút và tiêu đề hộp. Tối đa 24 ký tự.">
              <Input value={draft.label ?? ""} onChange={(e) => set("label", e.target.value)} maxLength={24} placeholder="Góp ý" />
            </Field>
            <Field label="Ngôn ngữ">
              <Select value={draft.locale ?? ""} onChange={(e) => set("locale", e.target.value as Theme["locale"])}>
                <option value="">Mặc định</option>
                <option value="vi">Tiếng Việt</option>
                <option value="en">Tiếng Anh</option>
              </Select>
            </Field>
          </div>


          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted">Câu chữ</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {TEXTS.filter((x) => !x.mode || x.mode === project.mode).map((x) => (
              <Field key={x.keys[0]} label={x.label}>
                <Input value={draft.strings?.[x.keys[0]] ?? ""} maxLength={200} placeholder={x.placeholder} onChange={(e) => setText(x.keys, e.target.value)} />
              </Field>
            ))}
          </div>

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted">Màu sắc</h3>
          <p className="-mt-1 mb-3 text-[13px] text-muted">Để trống thì dùng mặc định, tự hợp với nền sáng hoặc tối.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {COLOR_FIELDS.map((f) => (
              <ColorField key={f.key} label={f.label} hint={f.hint} value={draft[f.key]} placeholder={LIGHT[f.key]} onChange={(v) => set(f.key, v)} error={fieldError(f.key, draft[f.key])} />
            ))}
          </div>

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted">Hình dạng và chữ</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Bo góc" error={fieldError("radius", draft.radius)} hint="Có đơn vị: px, rem, em hoặc %. Ví dụ 12px.">
              <Input value={draft.radius ?? ""} onChange={(e) => set("radius", e.target.value)} placeholder="12px" />
            </Field>
            <Field label="Cỡ chữ" error={fieldError("fontSize", draft.fontSize)} hint="Ví dụ 14px hoặc 0.9rem.">
              <Input value={draft.fontSize ?? ""} onChange={(e) => set("fontSize", e.target.value)} placeholder="14px" />
            </Field>
            <Field label="Phông chữ">
              <Select value={draft.font ?? ""} onChange={(e) => set("font", e.target.value as Theme["font"])}>
                <option value="">Mặc định</option>
                {FONTS.map((f) => (
                  <option key={f} value={f}>
                    {FONT_LABEL[f]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Chế độ sáng/tối">
              <Select value={draft.colorScheme ?? ""} onChange={(e) => set("colorScheme", e.target.value as Theme["colorScheme"])}>
                <option value="">Mặc định</option>
                <option value="auto">Theo thiết bị</option>
                <option value="light">Luôn sáng</option>
                <option value="dark">Luôn tối</option>
              </Select>
            </Field>
          </div>

          <SaveBar
            dirty={dirty}
            busy={bar.busy}
            error={bar.error}
            saved={bar.saved}
            disabledReason={errors.length ? `Còn ${errors.length} trường chưa hợp lệ, sửa rồi mới lưu được.` : !whole.ok ? whole.error : null}
            onSave={() => void bar.run({ theme: draft })}
            onReset={() => setDraft(project.theme)}
          />
        </Card>

        <div className="min-w-0 max-xl:order-first">
          <div className="xl:sticky xl:top-4">
            <WidgetPreview project={project} theme={whole.ok ? draft : project.theme} features={{}} />
          </div>
        </div>
      </div>
    </div>
  );
}

function ColorField({ label, hint, value, placeholder, onChange, error }: { label: string; hint: string; value: string | undefined; placeholder: string; onChange: (v: string) => void; error: string | null }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`Chọn ${label.toLowerCase()}`}
          value={hex6(value ?? placeholder)}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-0.5"
        />
        <Input value={value ?? ""} onChange={(e) => onChange(e.target.value.trim())} placeholder={`${placeholder} (mặc định)`} className="font-mono" spellCheck={false} />
      </div>
    </Field>
  );
}
