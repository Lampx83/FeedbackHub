"use client";

import { useState } from "react";
import { AddButton, ConfirmDialog, Modal } from "../ui/Modal";
import { Alert, Button, Card, EmptyState, Field, Input, Select, Spinner, Switch, TagsInput, Textarea, Toolbar } from "../ui/primitives";
import type { Features } from "@/lib/project-config";
import { ChoiceField } from "./ChoiceField";
import { PageRulesSection } from "./PageRulesSection";
import { QuickSetup } from "./QuickSetup";
import { SaveBar, useSaveBar } from "./SaveBar";
import type { ProjectData, Save } from "./types";
import { AFTER_SEND_LABEL, BODY_LABEL, CONTACT_LABEL, DEVICE_LABEL, HISTORY_LABEL, SHOT_LABEL, TYPE_PICKER_LABEL } from "./widget-labels";
import { WidgetPreview } from "./WidgetPreview";

const FLAGS = [
  { key: "scopePicker", label: "Chọn phạm vi", description: "Người gửi chọn góp ý áp dụng cho trang đang xem hay cho toàn hệ thống." },
  { key: "elementPicker", label: "Chỉ vào phần tử", description: "Người gửi bấm chọn đúng chỗ trên trang cần sửa; hub ghi lại vị trí và đoạn chữ đó." },
  { key: "titleField", label: "Ô tiêu đề", description: "Tắt thì chỉ còn một ô nội dung, hub lấy dòng đầu làm tiêu đề." },
  { key: "voice", label: "Nhập bằng giọng nói", description: "Cho đọc nội dung góp ý thay vì gõ." },
  { key: "attachments", label: "Đính kèm tệp", description: "Cho đính kèm ảnh chụp màn hình hoặc tài liệu vào góp ý." },
  { key: "successCriteria", label: "Tiêu chí hoàn thành", description: "Cho người gửi mô tả thế nào là xong để kiểm chứng sau khi làm." },
  { key: "planApproval", label: "Duyệt kế hoạch trước khi làm", description: "Worker trình kế hoạch, được duyệt rồi mới sửa mã." },
  { key: "showPath", label: "Hiện đường dẫn trang", description: "Dòng “Đang ở trang …” dưới tiêu đề hộp góp ý." },
  { key: "pushPrompt", label: "Mời bật thông báo", description: "Ô mời người gửi bật thông báo trên điện thoại khi có trả lời." },
] as const;
const FORM_KEYS = [...FLAGS.map((f) => f.key), "typePicker", "defaultType", "bodyField", "contactFields", "history", "afterSend", "intro", "screenshot"] as const;
type FormDraft = Pick<Features, (typeof FORM_KEYS)[number]>;

const formOf = (f: Partial<Features>) => Object.fromEntries(FORM_KEYS.map((k) => [k, f[k]])) as FormDraft;

export function FeaturesTab({ project, save }: { project: ProjectData; save: Save }) {
  const [draft, setDraft] = useState<FormDraft>(() => formOf(project.features));
  // Tăng khi áp dụng mẫu/bản chép để mục có trạng thái riêng nạp lại giá trị vừa lưu.
  const [rev, setRev] = useState(0);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <div className="min-w-0 space-y-6">
        <QuickSetup project={project} save={save} onApplied={(s) => { setDraft((d) => formOf({ ...d, ...s.features })); setRev((n) => n + 1); }} />
        <FormSection project={project} save={save} draft={draft} setDraft={setDraft} />
        <EntryPointsSection key={rev} project={project} save={save} />
        <PageRulesSection project={project} save={save} />
        {project.mode === "execute" ? <ApprovalSection project={project} save={save} /> : null}
        <AnalysisSection project={project} save={save} />
        <ModelsSection project={project} save={save} />
      </div>
      <div className="min-w-0 max-xl:order-first">
        <div className="xl:sticky xl:top-4">
          <WidgetPreview project={project} theme={project.theme} features={draft} />
        </div>
      </div>
    </div>
  );
}

/** Có những ô nào trong hộp góp ý. */
function FormSection({ project, save, draft, setDraft }: { project: ProjectData; save: Save; draft: FormDraft; setDraft: React.Dispatch<React.SetStateAction<FormDraft>> }) {
  const bar = useSaveBar(save);
  const cur = formOf(project.features);
  const dirty = FORM_KEYS.some((k) => draft[k] !== cur[k]);
  const set = <K extends keyof FormDraft>(k: K) => (v: FormDraft[K] | undefined) => {
    if (v !== undefined) setDraft((s) => ({ ...s, [k]: v }));
  };
  const types = project.types.filter((t) => t.kind !== "question");

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Hộp góp ý có gì</h2>
      <p className="mt-1 text-sm text-muted">Chỉ bật những ô trang này cần. Khung xem trước đổi theo ngay khi sửa.</p>
      <div className="mt-2 divide-y divide-line">
        {FLAGS.filter((f) => f.key !== "planApproval" || project.mode === "execute").map((f) => (
          <Switch key={f.key} checked={draft[f.key]} onChange={set(f.key)} label={f.label} description={f.description} />
        ))}
      </div>
      <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
        <ChoiceField label="Chọn loại góp ý" labels={TYPE_PICKER_LABEL} value={draft.typePicker} onChange={set("typePicker")} />
        <Field label="Loại chọn sẵn">
          <Select value={types.some((t) => t.id === draft.defaultType) ? draft.defaultType : ""} onChange={(e) => set("defaultType")(e.target.value)}>
            <option value="">Loại đầu tiên</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <ChoiceField label="Ô mô tả" labels={BODY_LABEL} value={draft.titleField ? draft.bodyField : "required"} onChange={set("bodyField")} disabled={!draft.titleField} hint={draft.titleField ? undefined : "Không có ô tiêu đề thì ô này luôn bắt buộc."} />
        <ChoiceField label="Ảnh chụp trang" labels={SHOT_LABEL} value={draft.screenshot} onChange={set("screenshot")} hint={<>Chỉ quản trị dự án xem được ảnh. Ô mật khẩu luôn bị che; che thêm vùng khác bằng thuộc tính <code className="font-mono">data-feedbackhub-mask</code>.</>} />
        <ChoiceField label="Danh sách đã gửi" labels={HISTORY_LABEL} value={draft.history} onChange={set("history")} hint={draft.history === "off" ? "Người gửi sẽ không đọc được trả lời ngay trong trang." : undefined} />
        <ChoiceField label="Sau khi gửi" labels={AFTER_SEND_LABEL} value={draft.afterSend} onChange={set("afterSend")} />
        {project.anonymousSubmit ? <ChoiceField label="Hỏi tên và email của khách" labels={CONTACT_LABEL} value={draft.contactFields} onChange={set("contactFields")} hint="Chỉ áp dụng cho người chưa đăng nhập." /> : null}
      </div>
      <div className="mt-4">
        <Field label="Lời dẫn ở đầu hộp" hint="Ví dụ nói rõ muốn nhận góp ý về việc gì, ai sẽ trả lời. Để trống thì không hiện.">
          <Textarea rows={2} maxLength={300} value={draft.intro} onChange={(e) => set("intro")(e.target.value)} />
        </Field>
      </div>
      <SaveBar dirty={dirty} busy={bar.busy} error={bar.error} saved={bar.saved} onSave={() => void bar.run({ features: { ...draft, intro: draft.intro.trim() } }).then((r) => { if (r.ok) set("intro")(draft.intro.trim()); })} onReset={() => setDraft(cur)} />
    </Card>
  );
}

/** Cổng duyệt: AI chỉ thấy góp ý đã được quản trị dự án duyệt. */
function ApprovalSection({ project, save }: { project: ProjectData; save: Save }) {
  const cur = project.features.requireApproval ?? false;
  const curRoles = project.features.autoApproveRoles ?? [];
  const [v, setV] = useState(cur);
  const [roles, setRoles] = useState<string[]>(curRoles);
  const bar = useSaveBar(save);
  const dirty = v !== cur || roles.join("\n") !== curRoles.join("\n");
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Duyệt góp ý trước khi AI xử lý</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Quản trị dự án đọc từng góp ý rồi bấm “Duyệt để AI xử lý” trong khung chi tiết (mục “Góp ý”), hoặc duyệt hàng loạt ở mục “Cần quyết định”. Khi bật, mọi khoá của AI (khoá chỉ đọc, khoá worker) <strong>chỉ thấy góp ý đã duyệt</strong>: góp ý chưa duyệt không xuất hiện trong danh sách, hàng đợi hay khi gọi theo mã. Nhờ vậy người lạ không thể đưa lời chèn lệnh vào tay AI, và bạn quyết định góp ý nào đáng làm. Khoá operator vẫn thấy tất cả.
      </p>
      <div className="mt-2">
        <Switch checked={v} onChange={setV} label="Cần duyệt trước khi AI thấy" description="Tắt = AI thấy mọi góp ý như trước (người gửi vẫn thấy góp ý của mình, quản trị vẫn thấy tất cả)." />
      </div>
      {v ? (
        <div className="mt-4">
          <Field label="Tự duyệt theo vai trò" hint="Góp ý của người có vai trò (role trong token của ứng dụng chủ) nằm trong danh sách này được duyệt ngay, ghi là “tự động (quy tắc)” trong nhật ký. Chỉ nên cho các vai trò mà bạn tin, vd. giảng viên, nhân sự nội bộ — đừng thêm vai trò mà người lạ có thể tự nhận. Để trống = mọi góp ý đều chờ người duyệt.">
            <TagsInput value={roles} onChange={setRoles} placeholder="vd. INSTRUCTOR  (Enter để thêm)" />
          </Field>
        </div>
      ) : null}
      <SaveBar dirty={dirty} busy={bar.busy} error={bar.error} saved={bar.saved} onSave={() => void bar.run({ features: { requireApproval: v, autoApproveRoles: roles } })} onReset={() => { setV(cur); setRoles(curRoles); }} />
    </Card>
  );
}

const linesOf = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

/** Lối vào hộp góp ý ngoài nút nổi — đều cấu hình ở đây, ứng dụng chủ không phải viết thêm mã. */
function EntryPointsSection({ project, save }: { project: ProjectData; save: Save }) {
  const init = () => ({
    textSelection: project.features.textSelection ?? false,
    selectionScope: project.features.selectionScope ?? "",
    selectionRoles: project.features.selectionRoles ?? [],
    hidePaths: (project.features.hidePaths ?? []).join("\n"),
    showPaths: (project.features.showPaths ?? []).join("\n"),
    visibleRoles: project.features.visibleRoles ?? [],
    devices: project.features.devices ?? "all",
  });
  const [v, setV] = useState(init);
  const bar = useSaveBar(save);
  const cur = init();
  const dirty = v.textSelection !== cur.textSelection || v.selectionScope.trim() !== cur.selectionScope || v.selectionRoles.join("\n") !== cur.selectionRoles.join("\n") || linesOf(v.hidePaths).join("\n") !== cur.hidePaths || linesOf(v.showPaths).join("\n") !== cur.showPaths || v.visibleRoles.join("\n") !== cur.visibleRoles.join("\n") || v.devices !== cur.devices;
  const bad = (s: string) => linesOf(s).find((p) => !p.startsWith("/") || /\s/.test(p));
  const badHide = bad(v.hidePaths);
  const badShow = bad(v.showPaths);
  const pathError = (p: string | undefined) => (p ? `“${p}” phải bắt đầu bằng “/” và không có khoảng trắng` : null);
  const code = (s: string) => <code className="font-mono text-[13px]">{s}</code>;

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Ai thấy, ở đâu</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Ngoài nút nổi, người dùng còn mở được hộp góp ý từ một nút đặt sẵn trong trang (ví dụ cạnh chuông thông báo ở header): ứng dụng chỉ cần thêm {code("<span data-feedbackhub-launcher hidden></span>")} vào đúng chỗ, widget tự vẽ nút cùng màu chữ của chỗ đó và chỉ hiện khi người dùng gửi được góp ý. Muốn có chữ cạnh biểu tượng thì đặt giá trị {code('"label"')}. Tắt nút nổi ở tab Giao diện, mục “Nút mở”.
      </p>
      <div className="mt-2 divide-y divide-line">
        <Switch
          checked={v.textSelection}
          onChange={(x) => setV((s) => ({ ...s, textSelection: x }))}
          label="Góp ý khi bôi đen chữ"
          description="Người dùng bôi đen một đoạn chữ thì hiện bong bóng “Góp ý đoạn này” ngay dưới đoạn đó; bấm vào là mở hộp góp ý với đoạn chữ điền sẵn (loại “nội dung” nếu dự án có, kèm vị trí trên trang). Hợp nhất để báo sai nội dung."
        />
      </div>
      <div className="mt-4 space-y-4">
        <ChoiceField label="Thiết bị" labels={DEVICE_LABEL} value={v.devices} onChange={(d) => setV((s) => ({ ...s, devices: d ?? "all" }))} />
        <Field label="Ai thấy góp ý (vai trò, tuỳ chọn)" hint={<>Giá trị {code("role")} trong token của người dùng. Để trống = mọi người gửi được góp ý. Đây là cách ẩn giao diện; muốn chặn hẳn thì đặt “Vai trò được gửi góp ý” ở tab Chung.</>}>
          <TagsInput value={v.visibleRoles} onChange={(r) => setV((s) => ({ ...s, visibleRoles: r }))} placeholder="vd. INSTRUCTOR  (Enter để thêm)" />
        </Field>
        <Field label="Chỉ hiện bong bóng trong vùng (bộ chọn CSS, tuỳ chọn)" hint={<>Ví dụ {code("#lesson-content, article")}. Để trống = cả trang. Ô nhập liệu không bao giờ hiện bong bóng.</>}>
          <Input value={v.selectionScope} disabled={!v.textSelection} maxLength={200} placeholder="#lesson-content" onChange={(e) => setV((s) => ({ ...s, selectionScope: e.target.value }))} />
        </Field>
        <Field label="Ai được góp ý khi bôi đen (vai trò, tuỳ chọn)" hint={<>Giá trị {code("role")} trong token của người dùng, ví dụ {code("INSTRUCTOR")}. Để trống = mọi người gửi được góp ý đều thấy bong bóng. Nút góp ý chung không phụ thuộc ô này.</>}>
          <TagsInput value={v.selectionRoles} onChange={(r) => setV((s) => ({ ...s, selectionRoles: r }))} placeholder="vd. INSTRUCTOR  (Enter để thêm)" />
        </Field>
        <Field label="Chỉ hiện ở các trang" hint={<>Mỗi dòng một đường dẫn, gồm cả trang con; {code("*")} thay cho một đoạn, ví dụ {code("/khoa-hoc/*/bai-tap")}. Để trống = mọi trang.</>} error={pathError(badShow)}>
          <Textarea rows={2} value={v.showPaths} placeholder="/bai-hoc" className="font-mono text-[13px]" onChange={(e) => setV((s) => ({ ...s, showPaths: e.target.value }))} />
        </Field>
        <Field
          label="Trang không hiện lối vào nào"
          hint={<>Mỗi dòng một tiền tố đường dẫn, ví dụ {code("/thi")} ẩn cả {code("/thi/abc")}. Áp dụng cho nút nổi, nút đặt trong trang và bong bóng bôi đen — dùng cho trang làm bài thi, trang trình chiếu.</>}
          error={pathError(badHide)}
        >
          <Textarea rows={4} value={v.hidePaths} placeholder={"/thi\n/exam-take"} className="font-mono text-[13px]" onChange={(e) => setV((s) => ({ ...s, hidePaths: e.target.value }))} />
        </Field>
      </div>
      <SaveBar
        dirty={dirty}
        busy={bar.busy}
        error={bar.error}
        saved={bar.saved}
        onSave={() => {
          if (badHide || badShow) return;
          void bar.run({ features: { textSelection: v.textSelection, selectionScope: v.selectionScope.trim(), selectionRoles: v.selectionRoles, hidePaths: linesOf(v.hidePaths), showPaths: linesOf(v.showPaths), visibleRoles: v.visibleRoles, devices: v.devices } });
        }}
        onReset={() => setV(init())}
      />
    </Card>
  );
}

/** Bảng quy trình và kiểm thử: phần nội bộ trên hub, không đổi gì ở hộp góp ý của người dùng. */
function AnalysisSection({ project, save }: { project: ProjectData; save: Save }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function set(features: { processTable?: boolean; testing?: boolean }) {
    setBusy(true);
    const r = await save({ features });
    setBusy(false);
    setError(r.ok ? null : r.error);
  }
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Phân tích nghiệp vụ và kiểm thử</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">Dành cho nhóm phân tích và nhóm kiểm thử, làm ngay trên hub. Hộp góp ý của người dùng không thay đổi. Tắt đi thì dữ liệu vẫn được giữ.</p>
      <div className="mt-2 divide-y divide-line">
        <Switch checked={project.features.processTable} disabled={busy} onChange={(v) => void set({ processTable: v })} label="Bảng quy trình nghiệp vụ" description="Quy trình, từng bước theo vai trò, điểm cần xác nhận, sơ đồ tự vẽ. Nhập và xuất Excel." />
        <Switch checked={project.features.testing} disabled={busy} onChange={(v) => void set({ testing: v })} label="Kiểm thử" description="Danh mục chức năng, kịch bản, đợt kiểm, ma trận kết quả của từng người, danh sách cần kiểm lại. Kết quả chưa đạt chuyển thành góp ý được." />
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </Card>
  );
}

function ModelsSection({ project, save }: { project: ProjectData; save: Save }) {
  const models = project.features.models ?? [];
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);

  return (
    <section>
      <h2 className="text-base font-semibold">Mô hình AI cho người gửi chọn</h2>
      <p className="mb-3 mt-1 text-sm leading-relaxed text-muted">
        Danh sách mô hình hiện ở nút nổi để người gửi chọn cho từng góp ý. Chỉ có nghĩa ở chế độ “Làm ngay”{project.mode === "collect" ? " — dự án này đang ở chế độ “Chỉ thu nhận” nên chưa dùng tới" : ""}. Để trống thì không có ô chọn.
      </p>
      <Toolbar right={<AddButton onClick={() => setAdding(true)}>Thêm mô hình</AddButton>} />
      {models.length === 0 ? (
        <EmptyState title="Chưa có mô hình nào" />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {models.map((m, i) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="truncate font-medium">{m.label}</div>
                  <div className="font-mono text-xs text-muted">{m.id}</div>
                </div>
                <Button iconOnly icon="trash" variant="secondary" size="sm" onClick={() => setRemoving(i)}>
                  Xoá
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {adding ? (
        <ModelForm
          taken={models.map((m) => m.id)}
          atLimit={models.length >= 10}
          onClose={() => setAdding(false)}
          onSubmit={async (m) => {
            const r = await save({ features: { models: [...models, m] } });
            if (!r.ok) return r.error;
            setAdding(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        danger
        title="Xoá mô hình khỏi danh sách"
        message={<>Người gửi sẽ không còn chọn được <strong>{removing !== null ? models[removing]?.label : ""}</strong>.</>}
        confirmLabel="Xoá"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          const r = await save({ features: { models: models.filter((_, i) => i !== removing) } });
          if (!r.ok) return r.error;
          setRemoving(null);
        }}
      />
    </section>
  );
}

function ModelForm({ taken, atLimit, onClose, onSubmit }: { taken: string[]; atLimit: boolean; onClose: () => void; onSubmit: (m: { id: string; label: string }) => Promise<string | void> }) {
  const [id, setId] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dup = taken.includes(id.trim());
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await onSubmit({ id: id.trim(), label: label.trim() });
    setBusy(false);
    if (typeof err === "string") setError(err);
  }
  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title="Thêm mô hình"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button icon="plus" type="submit" form="model-form" disabled={busy || atLimit || dup || !id.trim() || !label.trim()}>
            {busy ? <Spinner /> : null}
            Thêm
          </Button>
        </>
      }
    >
      <form id="model-form" onSubmit={submit} className="space-y-4">
        {atLimit ? <Alert tone="warn">Tối đa 10 mô hình.</Alert> : null}
        <Field label="Nhãn hiển thị" hint="Tên người gửi thấy, ví dụ “Nhanh và rẻ”.">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} />
        </Field>
        <Field label="Mã mô hình" error={dup ? "Mã này đã có." : null} hint="Mã worker dùng để chọn mô hình, ví dụ claude-opus-5-6. Mã phải có trong allowedModels của worker, nếu không worker dùng mô hình mặc định.">
          <Input value={id} onChange={(e) => setId(e.target.value)} className="font-mono" maxLength={60} />
        </Field>
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </Modal>
  );
}
