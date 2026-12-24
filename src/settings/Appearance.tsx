import { useState } from "react";
import { api } from "../shared/api";
import { say } from "../shared/language";
import { Pick, Setting } from "../shared/Setting";
import type { SectionProps } from "./section";

/** 淺色、深色，或跟著系統；是這台電腦的偏好 */
const KEY = "appearance";
export type Look = "auto" | "light" | "dark";
export function appearance(): Look {
  const kept = localStorage.getItem(KEY);
  return kept === "light" || kept === "dark" ? kept : "auto";
}
/** 換的是 `base.css` 開頭的兩條規則。寫成元素的樣式沒有用：打包會把 light-dark() 改寫，只認樣式表裡的 */
export function applyAppearance(to: Look = appearance()) {
  const { dataset } = document.documentElement;
  if (to === "auto") delete dataset.look;
  else dataset.look = to;
}

export function Appearance({ fail }: SectionProps) {
  const [now, setNow] = useState(appearance);
  const change = (to: Look) => {
    localStorage.setItem(KEY, to);
    setNow(to);
    applyAppearance(to);
    // 標題列、選單和別的視窗
    void api.appearance(to).catch(fail);
  };
  return (
    <Setting name={say.appearance}>
      <Pick name={say.appearance} value={now} options={[["light", say.light], ["dark", say.dark], ["auto", say.asSystem]]} onChange={(to) => change(to as Look)} />
    </Setting>
  );
}
