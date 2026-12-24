import { useEffect, useReducer } from "react";
import { say } from "../shared/language";
import { Pick, Setting } from "../shared/Setting";
import { onWidth, PAGES, setWidth, widthOf } from "../shared/width";

/** 正文多寬。也可以直接拖正文的邊；拖出來的寬度就多一項 */
export function Width() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onWidth(again), []);
  const now = widthOf("page");
  const names = [say.pageNarrow, say.pageMedium, say.pageWide, say.pageFull];
  const all = PAGES.map((n, i): [string, string] => [String(n), names[i]]);
  return (
    <Setting name={say.pageWidth}>
      <Pick name={say.pageWidth} value={String(now)} options={PAGES.some((n) => n === now) ? all : [...all, [String(now), say.ownWidth(now)]]} onChange={(n) => setWidth("page", Number(n))} />
    </Setting>
  );
}
