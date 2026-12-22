"use client";

import { useEffect, useState } from "react";
import type { Features } from "@/lib/project-config";
import { parseTheme, type Theme } from "@/lib/theme";
import { COPY_FEATURES, DEFAULT_WIDGET_FEATURES, PRESETS } from "@/lib/widget-config";
import { api } from "../api";
import { Alert, Button, Card, Field, Select, Spinner } from "../ui/primitives";
import type { ProjectData, Save } from "./types";

type Setup = { theme: Theme; features: Partial<Features> };

/** Đổi nhanh cách hiển thị và biểu mẫu: chọn mẫu dựng sẵn hoặc chép từ dự án khác. Bấm là lưu; có hoàn tác. */
export function QuickSetup({ project, save, onApplied }: { project: ProjectData; save: Save; onApplied: (s: Setup) => void }) {
  const [sources, setSources] = useState<{ slug: string; name: string }[]>([]);
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ name: string; before: Setup } | null>(null);

  useEffect(() => {
    const c = new AbortController();
    void api<{ projects: { slug: string; name: string }[] }>("/api/admin/projects", { signal: c.signal }).then((r) => {
      if (r.ok) setSources(r.data.projects.filter((p) => p.slug !== project.slug));
    });
    return () => c.abort();
  }, [project.slug]);

  async function apply(name: string, next: Setup, undoable: boolean) {
    const before: Setup = { theme: project.theme, features: Object.fromEntries(COPY_FEATURES.map((k) => [k, project.features[k]])) };
    const r = await save(next);
    if (!r.ok) return setError(r.error);
    setUndo(undoable ? { name, before } : null);
    onApplied(next);
  }
  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    setError(null);
    await fn();
    setBusy(null);
  }

  async function copy() {
    const r = await api<{ project: { name: string; theme: unknown; features: Partial<Features> | null } }>(`/api/admin/projects/${from}`);
    if (!r.ok) return setError(r.error);
    const src = parseTheme(r.data.project.theme);
    // Nhãn và câu chữ là của riêng từng ứng dụng nên giữ lại.
    const theme: Theme = { ...(src.ok ? src.value : {}), label: project.theme.label, strings: project.theme.strings };
    // Dự án nguồn có thể chưa từng lưu khoá mới: lấy mặc định để bản chép giống hệt cái đang chạy ở đó.
    const base = { scopePicker: true, elementPicker: true, voice: true, attachments: true, successCriteria: false, textSelection: false, screenshot: "optional", ...DEFAULT_WIDGET_FEATURES, ...(r.data.project.features ?? {}) } as Features;
    await apply(`cấu hình của ${r.data.project.name}`, { theme: JSON.parse(JSON.stringify(theme)), features: Object.fromEntries(COPY_FEATURES.map((k) => [k, base[k]])) }, true);
  }

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Bắt đầu nhanh</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">Chọn một mẫu gần với nhu cầu của trang rồi chỉnh tiếp bên dưới. Mẫu chỉ đổi cách hiển thị và các ô trong biểu mẫu; màu, nhãn, loại góp ý, đường dẫn và vai trò giữ nguyên. Bấm là áp dụng ngay.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {PRESETS.map((p) => (
          <div key={p.id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <div className="flex-1">
              <div className="text-sm font-medium">{p.name}</div>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">{p.description}</p>
            </div>
            <div>
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void run(p.id, () => apply(`mẫu “${p.name}”`, { theme: { ...project.theme, ...p.theme }, features: p.features as Partial<Features> }, true))}>
                {busy === p.id ? <Spinner /> : null}
                Dùng mẫu này
              </Button>
            </div>
          </div>
        ))}
      </div>
      {sources.length ? (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <Field label="Hoặc chép từ dự án khác">
              <Select value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Chọn dự án</option>
                {sources.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button variant="secondary" disabled={!from || !!busy} onClick={() => void run("copy", copy)}>
            {busy === "copy" ? <Spinner /> : null}
            Chép sang đây
          </Button>
          <p className="basis-full text-[13px] leading-snug text-muted">Chép cả màu sắc. Nhãn, câu chữ, loại góp ý, đường dẫn và vai trò của dự án này không đổi.</p>
        </div>
      ) : null}
      {error ? <Alert tone="error" className="mt-4">{error}</Alert> : null}
      {undo ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-emerald-700 dark:text-emerald-300">Đã áp dụng {undo.name}.</span>
          <Button size="sm" icon="undo" variant="secondary" disabled={!!busy} onClick={() => void run("undo", () => apply("", undo.before, false))}>
            Hoàn tác
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
