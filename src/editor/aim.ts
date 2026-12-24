import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { bodyStart } from "./titled";

/** 要請人改的一段，或要寫新字的地方（from 等於 to） */
export type Aim = { from: number; to: number };

/** 看不見的記號不能只選到一半：跨行就整行，同一行就把切到的粗體、連結整個包進來。名字不算在內 */
export function whole(state: EditorState, from: number, to: number): Aim | null {
  const { doc } = state;
  from = Math.max(from, bodyStart(state));
  if (from >= to) return null;
  const text = doc.sliceString(from, to);
  if (!text.trim()) return null;
  from += text.length - text.trimStart().length;
  to -= text.length - text.trimEnd().length;
  const [a, b] = [doc.lineAt(from), doc.lineAt(to)];
  if (a.number !== b.number) return { from: a.from, to: b.to };
  for (const at of [from, to])
    for (let n = syntaxTree(state).resolveInner(at, at === from ? 1 : -1); n.parent; n = n.parent)
      if (/^(Emphasis|StrongEmphasis|Strikethrough|Link|Image|InlineCode)$/.test(n.name) && n.from >= a.from && n.to <= a.to) {
        // 剛好是裡面的字，就連記號一起
        from = Math.min(from, n.from);
        to = Math.max(to, n.to);
      }
  return { from, to };
}

export const setAsked = StateEffect.define<(Aim & { busy: boolean }) | null>();
const line = (busy: boolean) => Decoration.mark({ class: "cm-asked", attributes: busy ? { "data-busy": "" } : {} });
/** 正在問或請人改的那一段襯一點底，等它的時候輕輕地亮著；只是樣子，不進文件也不進撤銷 */
export const asked = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setAsked)) value = e.value && e.value.to > e.value.from ? Decoration.set(line(e.value.busy).range(e.value.from, e.value.to)) : Decoration.none;
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});
