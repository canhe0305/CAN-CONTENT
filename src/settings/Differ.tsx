import { useState } from "react";
import { say } from "../shared/language";
import { Setting } from "../shared/Setting";

/** 比對時標出不同的字用什麼顏色；是這台電腦的偏好，不屬於專案 */
const DIFFER = "differ-color";
export function applyDiffer(value = localStorage.getItem(DIFFER)) {
  const { style } = document.documentElement;
  for (const k of ["--differ", "--differ-mine"]) value ? style.setProperty(k, value) : style.removeProperty(k);
}

export function Differ() {
  const [differ, setDiffer] = useState(localStorage.getItem(DIFFER));
  const paintDiffer = (value: string | null) => {
    if (value) localStorage.setItem(DIFFER, value);
    else localStorage.removeItem(DIFFER);
    setDiffer(value);
    applyDiffer(value);
  };
  return (
    <Setting name={say.differing}>
      <input type="color" aria-label={say.differing} value={differ ?? "#ab473c"} onChange={(e) => paintDiffer(e.target.value)} />
      {differ && <button onClick={() => paintDiffer(null)}>{say.originalColor}</button>}
    </Setting>
  );
}
