"use client";

import { Field, Select } from "../ui/primitives";
import { options } from "./widget-labels";

/** Ô chọn một giá trị trong danh sách có nhãn. `inherit` thêm lựa chọn đầu "Theo cấu hình chung" (giá trị undefined). */
export function ChoiceField<K extends string>({ label, hint, labels, value, onChange, inherit, disabled }: { label: string; hint?: React.ReactNode; labels: Record<K, string>; value: K | undefined; onChange: (v: K | undefined) => void; inherit?: string; disabled?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      <Select value={value ?? ""} disabled={disabled} onChange={(e) => onChange((e.target.value || undefined) as K | undefined)}>
        {inherit ? <option value="">{inherit}</option> : null}
        {options(labels).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
    </Field>
  );
}
