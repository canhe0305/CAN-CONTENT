import { EditorState, StateField, type Text, type Transaction } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";

/**
 * 正文開頭的大標題就是文檔的名字，顯示在頂欄，這裡不重複。
 * 檔案裡一個字都沒少：只是不畫出來，游標與刪除鍵也碰不到。
 */

/** 跳過開頭的 YAML frontmatter（Obsidian 筆記常見），不把它藏掉也不誤當大標題 */
export function afterFrontmatter(doc: Text): number {
  if (doc.line(1).text.trim() !== "---") return 1;
  for (let n = 2; n <= doc.lines; n++) {
    const t = doc.line(n).text.trim();
    if (t === "---" || t === "...") return n + 1;
  }
  return 1;
}

/** 內容從哪裡開始；沒有大標題，或後面還沒有地方可以寫時是 0 */
function start(doc: Text): number {
  const first = afterFrontmatter(doc);
  if (first !== 1 || !/^#[ \t]+\S/.test(doc.line(1).text) || doc.lines < 2) return 0;
  let n = 2;
  while (n < doc.lines && !doc.line(n).text.trim()) n++;
  return doc.line(n).from;
}
type Titled = { to: number; /** 正在正文裡打這個標題，離開這一行才收上去 */ writing: boolean };
const field = StateField.define<Titled>({
  create: (s) => ({ to: start(s.doc), writing: false }),
  update(v, tr) {
    if (!tr.docChanged && !tr.selection) return v;
    const to = tr.docChanged ? start(tr.newDoc) : v.to;
    const inside = tr.newSelection.main.head <= tr.newDoc.line(1).to;
    const writing = to > 0 && inside && (v.writing || (!v.to && tr.isUserEvent("input")));
    return to === v.to && writing === v.writing ? v : { to, writing };
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v) => (v.to && !v.writing ? Decoration.set(Decoration.replace({ block: true }).range(0, v.to - 1)) : Decoration.none)),
});
/** 看不見的標題佔到哪裡 */
export const bodyStart = (s: EditorState) => ((v) => (v && !v.writing ? v.to : 0))(s.field(field, false));

const touches = (tr: Transaction, to: number) => {
  let hit = false;
  tr.changes.iterChanges((from) => (hit ||= from < to));
  return hit;
};
export const titled = [
  field,
  EditorState.changeFilter.of((tr) => {
    const to = bodyStart(tr.startState);
    return !to || !(tr.isUserEvent("delete") || tr.isUserEvent("move") || tr.isUserEvent("input.drop")) || !touches(tr, to);
  }),
  EditorState.transactionFilter.of((tr) => {
    const old = bodyStart(tr.startState);
    if (!old || !tr.selection) return tr;
    const to = tr.changes.mapPos(old, -1);
    const { anchor, head } = tr.newSelection.main;
    return anchor < to || head < to ? [tr, { selection: { anchor: Math.max(anchor, to), head: Math.max(head, to) }, sequential: true }] : tr;
  }),
];
/** 換一個名字；還沒有大標題就在最前面加上 */
export function rename(s: EditorState, name: string) {
  const line = s.doc.line(1);
  const mark = /^#[ \t]+(?=\S)/.exec(line.text)?.[0];
  return mark ? { from: mark.length, to: line.to, insert: name } : { from: 0, insert: `# ${name}\n\n` };
}
