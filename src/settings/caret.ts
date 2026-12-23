import { EditorView } from "@codemirror/view";

/** 記住現在寫到哪裡；叫一次就回去 */
export function caret() {
  const was = document.activeElement as HTMLElement | null;
  const field = was instanceof HTMLTextAreaElement || (was instanceof HTMLInputElement && was.type === "text") ? was : null;
  const at = field && ([field.selectionStart, field.selectionEnd] as const);
  const range = !field && was?.closest(".cm-table") && getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).cloneRange() : null;
  const view = (el: Element | null | undefined) => (el ? EditorView.findFromDOM(el as HTMLElement) : null);
  return () => {
    if (!was || was === document.body) return;
    // 原來的格子不在了，就回正文
    if (!was.isConnected) return view(document.querySelector(".editor .cm-editor"))?.focus();
    if (was.matches(".cm-content")) return view(was)?.focus();
    was.focus({ preventScroll: true });
    if (at) field.setSelectionRange(...at);
    if (range && was.contains(range.startContainer)) getSelection()!.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
  };
}
