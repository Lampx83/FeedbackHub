"use client";

import { useState } from "react";
import type { Theme } from "@/lib/theme";
import { normalizePath, pageRuleSchema, type PageRule } from "@/lib/widget-config";
import { AddButton, ConfirmDialog, Modal } from "../ui/Modal";
import { Alert, Button, Card, EmptyState, Field, Input, Select, Spinner, Switch, Textarea, Toolbar } from "../ui/primitives";
import { ChoiceField } from "./ChoiceField";
import type { ProjectData, Save } from "./types";
import { BODY_LABEL, DISPLAY_LABEL, HISTORY_LABEL, LAUNCHER_LABEL, POSITION_LABEL, SHOT_LABEL, SIZE_LABEL, TYPE_PICKER_LABEL } from "./widget-labels";

type RuleTheme = NonNullable<PageRule["theme"]>;
type RuleFeatures = NonNullable<PageRule["features"]>;
type BoolKey = { [K in keyof RuleFeatures]-?: NonNullable<RuleFeatures[K]> extends boolean ? K : never }[keyof RuleFeatures];

const BOOLS: { key: BoolKey; label: string }[] = [
  { key: "titleField", label: "Ô tiêu đề" },
  { key: "scopePicker", label: "Chọn phạm vi" },
  { key: "elementPicker", label: "Chỉ vào phần tử" },
  { key: "voice", label: "Nhập bằng giọng nói" },
  { key: "attachments", label: "Đính kèm tệp" },
  { key: "textSelection", label: "Góp ý khi bôi đen chữ" },
];
const ON_OFF = { on: "Bật", off: "Tắt" } as const;
const INHERIT = "Theo cấu hình chung";

function summary(r: PageRule, types: ProjectData["types"]): string {
  if (r.hide) return "Ẩn góp ý ở trang này";
  const t: RuleTheme = r.theme ?? {};
  const f: RuleFeatures = r.features ?? {};
  const out = [
    t.display && DISPLAY_LABEL[t.display],
    t.launcher && LAUNCHER_LABEL[t.launcher],
    t.position && POSITION_LABEL[t.position],
    t.size && `Cỡ ${SIZE_LABEL[t.size].toLowerCase()}`,
    t.label && `Nhãn “${t.label}”`,
    f.defaultType && `Loại chọn sẵn: ${types.find((x) => x.id === f.defaultType)?.label ?? f.defaultType}`,
    f.typePicker && `Chọn loại: ${TYPE_PICKER_LABEL[f.typePicker].toLowerCase()}`,
    f.bodyField && `Mô tả: ${BODY_LABEL[f.bodyField].toLowerCase()}`,
    f.screenshot && `Ảnh chụp trang: ${SHOT_LABEL[f.screenshot].toLowerCase()}`,
    f.history && `Đã gửi: ${HISTORY_LABEL[f.history].toLowerCase()}`,
    f.intro && "Lời dẫn riêng",
    ...BOOLS.filter((b) => f[b.key] !== undefined).map((b) => `${b.label}: ${f[b.key] ? "bật" : "tắt"}`),
  ].filter(Boolean);
  return out.join(" · ") || "Giống cấu hình chung";
}

/** Cấu hình riêng cho từng trang bên trong ứng dụng chủ. */
export function PageRulesSection({ project, save }: { project: ProjectData; save: Save }) {
  const rules = project.features.pageRules ?? [];
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const store = async (pageRules: PageRule[]) => {
    const r = await save({ features: { pageRules } });
    return r.ok ? undefined : r.error;
  };

  return (
    <section>
      <h2 className="text-base font-semibold">Cấu hình riêng theo từng trang</h2>
      <p className="mb-3 mt-1 text-sm leading-relaxed text-muted">
        Trang nào cần khác cấu hình chung thì thêm một quy tắc ở đây, ví dụ trang bài học dùng thẻ dọc và bật bôi đen, còn trang chủ chỉ có khung nhỏ. Nhiều quy tắc cùng khớp thì đường dẫn cụ thể nhất được dùng.
      </p>
      <Toolbar right={<AddButton onClick={() => setEditing("new")}>Thêm quy tắc</AddButton>} />
      {rules.length === 0 ? (
        <EmptyState title="Mọi trang đang dùng cấu hình chung" />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {rules.map((r, i) => (
              <li key={r.path} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="truncate font-mono text-sm font-medium">{r.path}</div>
                  <div className="text-[13px] leading-snug text-muted">{summary(r, project.types)}</div>
                </div>
                <Button iconOnly icon="edit" variant="secondary" size="sm" onClick={() => setEditing(i)}>
                  Sửa
                </Button>
                <Button iconOnly icon="trash" variant="secondary" size="sm" onClick={() => setRemoving(i)}>
                  Xoá
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editing !== null ? (
        <RuleForm
          initial={editing === "new" ? { path: "" } : rules[editing]}
          isNew={editing === "new"}
          taken={rules.filter((_, i) => i !== editing).map((r) => normalizePath(r.path))}
          full={editing === "new" && rules.length >= 20}
          types={project.types}
          onClose={() => setEditing(null)}
          onSubmit={async (r) => {
            const err = await store(editing === "new" ? [...rules, r] : rules.map((x, i) => (i === editing ? r : x)));
            if (err) return err;
            setEditing(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        danger
        title="Xoá quy tắc"
        message={<>Trang <strong className="font-mono">{removing !== null ? rules[removing]?.path : ""}</strong> sẽ dùng lại cấu hình chung.</>}
        confirmLabel="Xoá"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          const err = await store(rules.filter((_, i) => i !== removing));
          if (err) return err;
          setRemoving(null);
        }}
      />
    </section>
  );
}

function RuleForm({ initial, isNew, taken, full, types, onClose, onSubmit }: { initial: PageRule; isNew: boolean; taken: string[]; full: boolean; types: ProjectData["types"]; onClose: () => void; onSubmit: (r: PageRule) => Promise<string | void> }) {
  const [path, setPath] = useState(initial.path);
  const [hide, setHide] = useState(initial.hide ?? false);
  const [theme, setTheme] = useState<RuleTheme>(initial.theme ?? {});
  const [features, setFeatures] = useState<RuleFeatures>(initial.features ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const t = <K extends keyof RuleTheme>(k: K) => (v: RuleTheme[K] | undefined) => setTheme((s) => ({ ...s, [k]: v }));
  const f = <K extends keyof RuleFeatures>(k: K) => (v: RuleFeatures[K] | undefined) => setFeatures((s) => ({ ...s, [k]: v }));

  // Bỏ khoá không đặt; quy tắc ẩn thì không cần phần còn lại.
  const clean = <O extends object>(o: O) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as O;
  const rule: PageRule = hide ? { path: path.trim(), hide: true } : { path: path.trim(), theme: clean(theme as Theme), features: clean(features) };
  const parsed = pageRuleSchema.safeParse(rule);
  const dup = taken.includes(normalizePath(path.trim()));
  const problem = !path.trim() ? null : dup ? "Đường dẫn này đã có quy tắc." : parsed.success ? null : parsed.error.issues[0].message;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.success || dup) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit(parsed.data);
    setBusy(false);
    if (typeof err === "string") setError(err);
  }

  return (
    <Modal
      open
      size="lg"
      persistent
      onClose={busy ? () => {} : onClose}
      title={isNew ? "Thêm quy tắc theo trang" : "Sửa quy tắc theo trang"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button icon="save" type="submit" form="rule-form" disabled={busy || full || dup || !parsed.success}>
            {busy ? <Spinner /> : null}
            Lưu quy tắc
          </Button>
        </>
      }
    >
      <form id="rule-form" onSubmit={submit} className="space-y-5">
        {full ? <Alert tone="warn">Tối đa 20 quy tắc.</Alert> : null}
        <Field label="Đường dẫn" error={problem} hint={<>Áp dụng cho cả trang con: <code className="font-mono">/bai-hoc</code> gồm <code className="font-mono">/bai-hoc/12</code>. Dấu <code className="font-mono">*</code> thay cho một đoạn bất kỳ, ví dụ <code className="font-mono">/khoa-hoc/*/thi</code>. Riêng <code className="font-mono">/</code> chỉ là trang chủ. Ứng dụng chạy dưới đường dẫn con thì ghi cả phần đó.</>}>
          <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/bai-hoc" className="font-mono" maxLength={100} />
        </Field>
        <div className="border-y border-line">
          <Switch checked={hide} onChange={setHide} label="Ẩn góp ý ở trang này" description="Không hiện nút nổi, nút trong trang hay bong bóng bôi đen." />
        </div>
        {hide ? null : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <ChoiceField label="Cách hiển thị" labels={DISPLAY_LABEL} value={theme.display} onChange={t("display")} inherit={INHERIT} />
              <ChoiceField label="Nút mở" labels={LAUNCHER_LABEL} value={theme.launcher} onChange={t("launcher")} inherit={INHERIT} />
              <ChoiceField label="Vị trí nút" labels={POSITION_LABEL} value={theme.position} onChange={t("position")} inherit={INHERIT} />
              <ChoiceField label="Cỡ hộp" labels={SIZE_LABEL} value={theme.size} onChange={t("size")} inherit={INHERIT} />
              <Field label="Nhãn nút" hint="Để trống = theo cấu hình chung.">
                <Input value={theme.label ?? ""} maxLength={24} onChange={(e) => t("label")(e.target.value || undefined)} />
              </Field>
              <Field label="Loại chọn sẵn">
                <Select value={features.defaultType ?? ""} onChange={(e) => f("defaultType")(e.target.value || undefined)}>
                  <option value="">{INHERIT}</option>
                  {types.filter((x) => x.kind !== "question").map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Lời dẫn" hint="Để trống = theo cấu hình chung.">
              <Textarea rows={2} value={features.intro ?? ""} maxLength={300} onChange={(e) => f("intro")(e.target.value || undefined)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <ChoiceField label="Chọn loại góp ý" labels={TYPE_PICKER_LABEL} value={features.typePicker} onChange={f("typePicker")} inherit={INHERIT} />
              <ChoiceField label="Ô mô tả" labels={BODY_LABEL} value={features.bodyField} onChange={f("bodyField")} inherit={INHERIT} />
              <ChoiceField label="Ảnh chụp trang" labels={SHOT_LABEL} value={features.screenshot} onChange={f("screenshot")} inherit={INHERIT} />
              <ChoiceField label="Danh sách đã gửi" labels={HISTORY_LABEL} value={features.history} onChange={f("history")} inherit={INHERIT} />
              {BOOLS.map((b) => (
                <ChoiceField key={b.key} label={b.label} labels={ON_OFF} value={features[b.key] === undefined ? undefined : features[b.key] ? "on" : "off"} onChange={(v) => f(b.key)(v === undefined ? undefined : v === "on")} inherit={INHERIT} />
              ))}
            </div>
          </>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </Modal>
  );
}
