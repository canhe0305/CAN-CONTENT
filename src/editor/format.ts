import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { loose } from "../shared/loose";
import { renderMarkdown } from "../shared/render";
import { HEAD, hiddenIn, type Hidden } from "./live";
import { afterFrontmatter } from "./titled";

/** 分段、換行、粗體、斜體、連結：按下去之後正文該怎麼變。看到的分段就是檔案裡的分段 */

type Mark = "**" | "*";

/** 這個位置最外面那一塊是什麼；空行是 null */
function blockAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  if (!line.text.trim()) {
    // 程式碼裡的空行也是程式碼
    let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
    while (n?.parent?.parent) n = n.parent;
    return n && n.from < line.from && n.to > line.to && n.name !== "Document" ? n.name : null;
  }
  let n: SyntaxNode = syntaxTree(state).resolveInner(line.from + /^\s*/.exec(line.text)![0].length, 1);
  while (n.parent?.parent) n = n.parent;
  return n.name;
}
const flowing = (name: string | null) => name === null || name === "Paragraph" || name.startsWith("ATXHeading");
/** 開頭的 YAML 與 $$ 公式不是段落 */
function special(state: EditorState, pos: number): boolean {
  if (state.doc.lineAt(pos).number < afterFrontmatter(state.doc)) return true;
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) if (n.name === "Paragraph") return state.sliceDoc(n.from, n.from + 2) === "$$";
  return false;
}

/** Enter：另起一段。清單、引用、表格與程式碼照它們自己的規矩 */
export function newParagraph(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  if (!flowing(blockAt(state, from)) || !flowing(blockAt(state, to)) || special(state, from)) return false;
  const [a, b] = [state.doc.lineAt(from), state.doc.lineAt(to)];
  const before = state.sliceDoc(a.from, from).trimEnd();
  const start = before ? a.from + before.length : from;
  const end = to + /^[ \t]*/.exec(state.sliceDoc(to, b.to))![0].length;
  // 已經在空行上，再按就只多一行
  const gap = a.text.trim() ? "\n\n" : "\n";
  view.dispatch({ changes: { from: start, to: end, insert: gap }, selection: { anchor: start + gap.length }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** ⇧Enter：同一段裡換一行 */
export function newLine(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const name = blockAt(state, from);
  if (!line.text.trim() || !(name === "Paragraph" || name === "BulletList" || name === "OrderedList") || special(state, from) || !state.sliceDoc(line.from, from).trim()) return false;
  const pad = name === "Paragraph" ? "" : " ".repeat(HEAD.exec(line.text)![0].replace(/\[[ xX]\]\s+$/, "").length);
  const start = line.from + state.sliceDoc(line.from, from).trimEnd().length;
  const insert = `  \n${pad}`;
  view.dispatch({ changes: { from: start, to, insert }, selection: { anchor: start + insert.length }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** 段首按 ⌫、段尾按 ⌦：和隔壁那段接起來，中間的空行一次拿掉 */
export const join = (side: -1 | 1) => (view: EditorView): boolean => {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  if (!main.empty || main.head !== (side < 0 ? line.from : line.to)) return false;
  const n = line.number + side * 2;
  if (n < 1 || n > state.doc.lines || state.doc.line(line.number + side).text) return false;
  const [upper, lower] = side < 0 ? [state.doc.line(n), line] : [line, state.doc.line(n)];
  const plain = (l: typeof line) => blockAt(state, l.from) === "Paragraph";
  if (!upper.text.trim() || !flowing(blockAt(state, upper.from)) || !(plain(lower) || !lower.text) || special(state, lower.from)) return false;
  view.dispatch({ changes: { from: upper.to, to: lower.from }, selection: { anchor: upper.to }, scrollIntoView: true, userEvent: "delete" });
  return true;
};

/** 中文標點貼著符號、外面又緊接著字時，標準認不出粗體：把兩端的標點留在符號外面 */
const EDGE = /^[^\p{L}\p{N}\s[\]()<>\\*~_`!#]$/u;
const tight = (c: string) => !!c && !/\s/.test(c) && (/[*~_\p{L}\p{N}]/u.test(c) || !EDGE.test(c));
function snug(state: EditorState, a: number, b: number): [number, number] {
  const at = (n: number) => state.sliceDoc(Math.max(0, n), n + 1);
  let [from, to] = [a, b];
  if (tight(at(to))) while (to > from && EDGE.test(at(to - 1))) to--;
  if (from > 0 && tight(at(from - 1))) while (from < to && EDGE.test(at(from))) from++;
  return from < to ? [from, to] : [a, b];
}

const same = (state: EditorState, mark: Mark) => (h: Hidden) => {
  const s = state.sliceDoc(...h.open);
  return mark === "**" ? s === "**" || s === "__" : s === "*" || s === "_";
};

/** ⌘B、⌘I：加上或拿掉。只選到一部分就只動那一部分 */
export function toggle(state: EditorState, mark: Mark): TransactionSpec | null {
  const { from, to, empty } = state.selection.main;
  const len = mark.length;
  const mine = same(state, mark);
  if (empty) {
    if (!flowing(blockAt(state, from)) && !/List$|^Blockquote$/.test(blockAt(state, from) ?? "")) return null;
    const line = state.doc.lineAt(from);
    const h = hiddenIn(state, line.from, line.to).find((h) => mine(h) && h.open[1] <= from && from <= h.close[0]);
    // 寫完粗體再按一次：走到外面接著寫平常的字
    if (h) return from === h.close[0] ? { selection: { anchor: h.close[1] } } : { changes: [h.open, h.close].map(([a, b]) => ({ from: a, to: b })) };
    if (state.sliceDoc(from - len, from + len) === mark + mark && state.sliceDoc(from - len - 1, from - len) !== "*") return { changes: { from: from - len, to: from + len } };
    return { changes: { from, insert: mark + mark }, selection: { anchor: from + len } };
  }
  const bits: Bit[] = [];
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    const line = state.doc.line(n);
    if (/^(FencedCode|CodeBlock|Table|HTMLBlock)$/.test(blockAt(state, line.from) ?? "")) continue;
    let a = Math.max(from, line.from + HEAD.exec(line.text)![0].length);
    let b = Math.min(to, line.to);
    const text = state.sliceDoc(a, Math.max(a, b));
    if (!text.trim()) continue;
    a += text.length - text.trimStart().length;
    b -= text.length - text.trimEnd().length;
    const pairs = hiddenIn(state, line.from, line.to);
    const cover = ([a, b]: [number, number]) => pairs.find((h) => mine(h) && h.open[0] <= a && b <= h.close[1]);
    const inner = snug(state, a, b);
    const inside = cover([a, b]) ?? cover(inner);
    if (inside && !cover([a, b])) [a, b] = inner;
    bits.push({ a, b, inside, pairs, mine });
  }
  if (!bits.length) return null;
  const off = bits.every((x) => x.inside);
  const changes = bits.filter((x) => off || !x.inside).flatMap((x) => clean(state, x, (a, b) => (off ? drop(state, x, a, b) : put(state, x, a, b, mark))));
  if (!changes.length) return null;
  const set = state.changes(changes);
  return { changes: set, selection: { anchor: set.mapPos(from, 1), head: Math.max(set.mapPos(from, 1), set.mapPos(to, -1)) } };
}

type Edit = { from: number; to?: number; insert?: string };
/** 一行裡選到的那一截；pairs 是這一行所有成對的符號，inside 是包著它的那一對 */
type Bit = { a: number; b: number; inside: Hidden | undefined; pairs: Hidden[]; mine: (h: Hidden) => boolean };

const seen = (line: string) => renderMarkdown(line, () => null).replace(/<[^>]*>/g, "").replace(/\s+/g, "");
/** 先試排一次：字要一個不差，符號也不能露出來。不行就往兩邊多帶幾個字，最後才是整行 */
function clean(state: EditorState, { a, b }: Bit, make: (a: number, b: number) => Edit[]): Edit[] {
  const line = state.doc.lineAt(a);
  const first = line.from + HEAD.exec(line.text)![0].length;
  const last = line.from + line.text.trimEnd().length;
  const was = seen(line.text);
  const tries: [number, number][] = [[a, b]];
  for (let i = 1; i <= 12; i++) tries.push([a, b + i], [a - i, b], [a - i, b + i]);
  for (const [x, y] of [...tries, [first, last]]) {
    const edits = make(Math.max(first, x), Math.min(last, y));
    const set = state.changes(edits);
    if (seen(set.apply(state.doc).lineAt(set.mapPos(line.from, -1)).text) === was) return edits;
  }
  return [];
}

/** 拿掉：左右剩下的字還是原來的樣子 */
function drop(state: EditorState, { inside, pairs }: Bit, a: number, b: number): Edit[] {
  const { open, close } = inside!;
  let left = Math.max(a, open[1]);
  let right = Math.min(b, close[0]);
  // 切在裡面另一對符號或網址中間：退到它外面
  for (let was = -1; was !== right - left; ) {
    was = right - left;
    for (const h of pairs) {
      if (h.open[0] < open[1] || h.close[1] > close[0]) continue;
      if (left > h.open[0] && left < h.close[1]) left = h.open[0];
      if (right > h.open[0] && right < h.close[1]) right = h.close[1];
    }
  }
  // 符號不能貼著空白
  while (left > open[1] && /\s/.test(state.sliceDoc(left - 1, left))) left--;
  while (right < close[0] && /\s/.test(state.sliceDoc(right, right + 1))) right++;
  const s = state.sliceDoc(...open);
  return [
    left <= open[1] ? { from: open[0], to: open[1] } : { from: left, insert: s },
    right >= close[0] ? { from: close[0], to: close[1] } : { from: right, insert: s },
  ];
}

/** 加上 */
function put(state: EditorState, { pairs, mine }: Bit, a: number, b: number, mark: Mark): Edit[] {
  const out: Edit[] = [];
  // 只切到一對裡的一個，或整個在程式碼裡：擴到外面，符號才不會交錯
  for (let again = true; again; ) {
    again = false;
    for (const { open, close } of pairs) {
      const [l, r] = [a < open[1] && b > open[0], a < close[1] && b > close[0]];
      const code = state.sliceDoc(open[0], open[0] + 1) === "`" && open[1] <= a && b <= close[0];
      if (l === r && !code && !(l && (a > open[0] || b < close[1]))) continue;
      const [na, nb] = [Math.min(a, open[0]), Math.max(b, close[1])];
      again ||= na !== a || nb !== b;
      [a, b] = [na, nb];
    }
  }
  [a, b] = snug(state, a, b);
  // 裡面原來那一對貼著標點的，外面再包一層就認不出來了：一起收緊
  const line = state.doc.lineAt(a);
  for (const l of loose(line.text)) {
    const [open, close] = [line.from + l.from, line.from + l.to - l.mark.length];
    const h = pairs.find((h) => h.open[0] === open);
    if (!h || mine(h) || open < a || close + l.mark.length > b) continue;
    const from = open + l.mark.length;
    let [p, q] = [from, close];
    while (q > p && EDGE.test(state.sliceDoc(q - 1, q))) q--;
    while (p < q && EDGE.test(state.sliceDoc(p, p + 1))) p++;
    if (p === q) continue;
    if (p > from) out.push({ from: open, to: from }, { from: p, insert: l.mark });
    if (q < close) out.push({ from: q, insert: l.mark }, { from: close, to: close + l.mark.length });
  }
  for (const h of pairs) if (mine(h) && h.open[0] >= a && h.close[1] <= b) for (const [p, q] of [h.open, h.close]) out.push({ from: p, to: q });
  return [...out, { from: a, insert: mark }, { from: b, insert: mark }];
}

/** ⌘K：選著字就變成連結，游標停在放網址的地方；已經在連結裡就選起網址來改 */
export function link(state: EditorState): TransactionSpec | null {
  const { from, to } = state.selection.main;
  const name = blockAt(state, from);
  if (/^(FencedCode|CodeBlock|Table|HTMLBlock)$/.test(name ?? "") || state.doc.lineAt(from).to < to) return null;
  for (const side of [1, -1] as const)
    for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(from, side); n; n = n.parent) {
      const url = n.name === "Link" && n.to >= to ? n.getChild("URL") : null;
      if (url) return { selection: { anchor: url.from, head: url.to } };
    }
  const text = state.sliceDoc(from, to);
  return { changes: { from, to, insert: `[${text}]()` }, selection: { anchor: text ? from + text.length + 3 : from + 1 } };
}

/** 貼上的好幾段放在游標這裡：前後和原來的字隔開；第一段是普通文字就接在正在寫的這一段 */
export function place(state: EditorState, text: string): TransactionSpec {
  const { from, to } = state.selection.main;
  const [a, b] = [state.doc.lineAt(from), state.doc.lineAt(to)];
  const before = state.sliceDoc(a.from, from);
  const after = state.sliceDoc(to, b.to);
  const blocks = text.split(/\n{2,}/);
  const plain = (s: string) => !/^\s*(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|```|~~~|\||!\[)/.test(s);
  const rest = before.slice(HEAD.exec(before)![0].length);
  const joins = plain(blocks[0]);
  const above = a.number > 1 && state.doc.line(a.number - 1).text.trim();
  const below = b.number < state.doc.lines && state.doc.line(b.number + 1).text.trim();
  // 空的標題、清單符號後面貼上的不是普通文字：原來的符號就不要了
  const start = !rest.trim() && !joins ? a.from : from;
  const lead = rest.trim() ? (joins ? "" : "\n\n") : before.trim() && joins ? "" : above ? "\n" : "";
  const tail = after.trim() ? (blocks.length === 1 && joins ? "" : "\n\n") : below ? "\n" : /^\s*[|!]/.test(blocks.at(-1)!) ? "\n\n" : "";
  const insert = lead + text + tail;
  const grid = /^\s*[|!]/.test(blocks.at(-1)!) && !after.trim() && !below;
  return { changes: { from: start, to, insert }, selection: { anchor: start + insert.length - (grid ? 0 : tail.length) } };
}
