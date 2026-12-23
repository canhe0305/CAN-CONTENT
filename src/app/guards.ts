import { useEffect } from "react";

/** 整個視窗共用的防護：焦點不亂跑、按鍵不漏進別處、不出現瀏覽器自己的行為 */
export function useGuards() {
  useEffect(() => {
    // 按上面的按鈕不會打斷正在寫的游標
    const keep = (e: MouseEvent) => {
      const at = e.target as Element;
      if (document.activeElement?.closest(".cm-editor") && at.closest?.("header button, .page-name button, .history .row, .bar button")) e.preventDefault();
    };
    addEventListener("mousedown", keep);
    // 瀏覽器自己的右鍵選單裡有「重新載入」，不該出現在這裡
    const plain = (e: MouseEvent) => !(e.target as Element).closest?.("input, textarea") && e.preventDefault();
    addEventListener("contextmenu", plain);
    // 焦點離開編輯器後，WebKit 還會把鍵送到留在裡面的選取，字就打進正文；離開就放掉，回來時編輯器自己會還原
    const leave = (e: FocusEvent) => {
      const at = getSelection();
      const from = at?.anchorNode?.parentElement?.closest(".cm-editor");
      if (from && !from.contains(e.target as Node)) at!.removeAllRanges();
    };
    addEventListener("focusin", leave);
    // 不在打字的地方按 Backspace，瀏覽器會當成上一頁
    const back = (e: KeyboardEvent) => e.key === "Backspace" && !(e.target as Element).closest?.("input, textarea, [contenteditable=true]") && e.preventDefault();
    addEventListener("keydown", back);
    return () => {
      removeEventListener("mousedown", keep);
      removeEventListener("contextmenu", plain);
      removeEventListener("focusin", leave);
      removeEventListener("keydown", back);
    };
  }, []);
}
