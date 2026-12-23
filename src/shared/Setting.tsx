import type { ReactNode } from "react";

/** 設置裡的一列：左邊是名字，右邊是要填或要選的 */
export function Setting({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="setting">
      <span aria-hidden>{name}</span>
      <div>{children}</div>
    </div>
  );
}

/** 一個框，按下去選一個。options 是 [值, 名字, 語言代號] */
export function Pick({ name, value, options, onChange }: { name: string; value: string; options: (readonly [value: string, name: string, lang?: string])[]; onChange: (value: string) => void }) {
  return (
    <span className="pick">
      <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, n, lang]) => <option key={v} value={v} lang={lang}>{n}</option>)}
      </select>
    </span>
  );
}
