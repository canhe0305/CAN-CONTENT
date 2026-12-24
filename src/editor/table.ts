import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { Facet, Prec, StateField, type EditorState, type Extension, type Range, type StateEffect } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { inkedHtml, inks } from "./inks";
import { renderInline, type Asset } from "../shared/render";
import { say } from "../shared/language";

/**
 * 表格永遠是表格：點哪一格就在哪一格寫。檔案裡只改動那一格的字，其他行一個字元都不動。
 */

/** 一行裡每一格的範圍，含兩側空白；不認跳脫過的 | */
export function slots(text: string): [number, number][] {
  const cuts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "|") cuts.push(i);
  }
  const start = text.search(/\S/);
  if (start < 0) return [];
  const end = text.trimEnd().length - 1;
  if (cuts[0] !== start) cuts.unshift(start - 1);
  if (cuts.at(-1) !== end || cuts.length === 1) cuts.push(end + 1);
  return cuts.slice(1).map((to, i) => [cuts[i] + 1, to]);
}
const cellsOf = (text: string) => slots(text).map(([a, b]) => text.slice(a, b).trim());
const rowOf = (cells: string[]) => `| ${cells.join(" | ")} |`;

// ── 一格的內容：畫面 ↔ Markdown ──

const escape = (s: string) => s.replace(/[\\`*[\]<|]/g, "\\$&").replace(/~~/g, "\\~\\~").replace(/(^|\s)_|_(?=\s|$)/g, (m) => m.replace("_", "\\_"));
const wrap = (s: string, mark: string) => s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, t, b) => (t ? a + mark + t + mark + b : a + b));
export function serialize(n: Node): string {
  if (n.nodeType === 3) return escape(n.textContent!.replace(/[\s\u00a0]+/g, " "));
  if (!(n instanceof HTMLElement)) return "";
  if (n.dataset.md !== undefined && n.tagName !== "TD" && n.tagName !== "TH") return n.dataset.md;
  if (n.tagName === "CODE") return n.textContent ? `\`${n.textContent.replace(/`/g, "'").replace(/\|/g, "\\|")}\`` : "";
  const s = [...n.childNodes].map(serialize).join("");
  if (n.tagName === "BR") return " ";
  if (/^(STRONG|B)$/.test(n.tagName)) return wrap(s, "**");
  if (/^(EM|I)$/.test(n.tagName)) return wrap(s, "*");
  if (/^(DEL|S|STRIKE)$/.test(n.tagName)) return wrap(s, "~~");
  if (n.tagName === "A") {
    const [href, text] = [n.getAttribute("href") ?? "", n.textContent ?? ""];
    return href === text || href === `http://${text}` || href === `mailto:${text}` ? text : text.trim() ? `[${s}](${href})` : "";
  }
  return s;
}
const plain = (s: string) => s.replace(/[\s\u00a0]+/g, " ").replace(/(^|[^\\])\|/g, "$1\\|").trim();

type Cell = { md: string; html: string };
/** 畫好的格子；沒有上色的可以重複使用 */
const drawn = new WeakMap<Asset, Map<string, string>>();

function cellOf(state: EditorState, from: number, to: number, asset: Asset): Cell {
  const raw = state.sliceDoc(from, to);
  const a = from + (raw.length - raw.trimStart().length);
  const md = raw.trim();
  const b = a + md.length;
  if (state.field(inks).spans.some((s) => s.from < b && s.to > a)) return { md, html: inkedHtml(state, a, b, (m) => renderInline(m, asset)) };
  let known = drawn.get(asset);
  if (!known) drawn.set(asset, (known = new Map()));
  let html = known.get(md);
  if (html === undefined) known.set(md, (html = renderInline(md, asset)));
  return { md, html };
}

const caretIn = (el: HTMLElement) => {
  const s = getSelection();
  if (!s?.rangeCount || !el.contains(s.focusNode)) return null;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(s.focusNode!, s.focusOffset);
  return r.toString().length;
};
function setCaret(el: HTMLElement, at: number) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = at;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (left <= n.length) return void getSelection()?.collapse(n, left);
    left -= n.length;
  }
  getSelection()?.selectAllChildren(el);
  getSelection()?.collapseToEnd();
}

/** 能原樣還原的才在畫面上直接改；其餘（少見的寫法）編輯時顯示原文，才不會弄丟東西 */
function draw(td: HTMLElement, cell: Cell) {
  td.dataset.md = cell.md;
  td.innerHTML = cell.html;
  const sources = cell.md.match(/!\[[^\]]*\]\([^)]*\)/g) ?? [];
  const pictures = [...td.querySelectorAll<HTMLElement>("img, .no-image")];
  pictures.forEach((p, i) => {
    p.setAttribute("contenteditable", "false");
    if (sources[i]) p.dataset.md = sources[i];
  });
  td.toggleAttribute("data-raw", pictures.length !== sources.length || serialize(td).trim() !== cell.md);
}
const valueOf = (td: HTMLElement) => (td.hasAttribute("data-editing-raw") ? plain(td.textContent ?? "") : serialize(td).trim());

/** 加一行與加一欄的說明；換語言時再叫一次 */
export function label(root: ParentNode) {
  for (const [name, text] of [["more-row", say.addRow], ["more-col", say.addColumn]])
    for (const b of root.querySelectorAll<HTMLElement>(`button.${name}`)) (b.title = text), b.setAttribute("aria-label", text);
}

class Grid extends WidgetType {
  constructor(private rows: Cell[][], private aligns: string[], private open: (href: string) => void) {
    super();
  }
  eq(o: Grid) {
    return o.aligns.join() === this.aligns.join() && o.rows.length === this.rows.length && o.rows.every((r, i) => r.every((c, j) => c.md === this.rows[i][j]?.md && c.html === this.rows[i][j].html));
  }
  toDOM(view: EditorView) {
    const root = document.createElement("div");
    root.className = "cm-table";
    root.setAttribute("contenteditable", "false");
    const table = root.appendChild(document.createElement("div")).appendChild(document.createElement("table"));
    this.rows.forEach((row, r) => {
      const part = r < 2 ? table.appendChild(document.createElement(r ? "tbody" : "thead")) : table.lastElementChild!;
      const tr = part.appendChild(document.createElement("tr"));
      row.forEach((cell, c) => {
        const td = tr.appendChild(document.createElement(r ? "td" : "th"));
        td.setAttribute("contenteditable", "true");
        td.spellcheck = false;
        td.style.textAlign = this.aligns[c];
        draw(td, cell);
      });
    });
    for (const name of ["more-row", "more-col"]) {
      const b = root.firstElementChild!.appendChild(document.createElement("button"));
      b.className = name;
      b.textContent = "＋";
      b.tabIndex = -1;
    }
    label(root);
    root.addEventListener("load", () => view.requestMeasure(), true);
    listen(root, view, this.open);
    return root;
  }
  updateDOM(root: HTMLElement) {
    const trs = [...root.querySelectorAll("tr")];
    if (trs.length !== this.rows.length || trs[0].children.length !== this.rows[0].length) return false;
    this.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        const td = trs[r].children[c] as HTMLElement;
        td.style.textAlign = this.aligns[c];
        const active = document.activeElement === td;
        // 正在寫的那一格，畫面就是最新的
        if (active && valueOf(td) === cell.md) return void (td.dataset.md = cell.md);
        if (td.dataset.md === cell.md && !active && !cell.html.includes("ink") && !td.innerHTML.includes("ink") && !cell.html.includes("<img")) return;
        const at = active ? caretIn(td) : null;
        td.removeAttribute("data-editing-raw");
        draw(td, cell);
        if (at !== null) setCaret(td, at);
      }),
    );
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

// ── 編輯 ──

const place = (td: Element) => {
  const tr = td.parentElement as HTMLTableRowElement;
  return { r: tr.rowIndex, c: [...tr.children].indexOf(td) };
};
/** 第 r 列在文件裡是哪一行；第二行是分隔線 */
const lineOf = (view: EditorView, root: HTMLElement, r: number) => {
  const { doc } = view.state;
  return doc.line(doc.lineAt(view.posAtDOM(root)).number + (r ? r + 1 : 0));
};
const gridAt = (view: EditorView, from: number) => [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-table")].find((e) => view.posAtDOM(e) === from);

export function focusCell(view: EditorView, from: number, r: number, c: number, at: "start" | "end" | number = "end") {
  const trs = gridAt(view, from)?.querySelectorAll("tr");
  const td = trs?.[Math.max(0, Math.min(r, trs.length - 1))]?.children;
  const el = td?.[Math.max(0, Math.min(c, td.length - 1))] as HTMLElement | undefined;
  if (!el) return false;
  el.focus({ preventScroll: true });
  setCaret(el, at === "start" ? 0 : at === "end" ? Infinity : at);
  el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return true;
}

function commit(view: EditorView, root: HTMLElement, td: HTMLElement) {
  const next = valueOf(td);
  if (next === td.dataset.md) return;
  const { r, c } = place(td);
  const line = lineOf(view, root, r);
  const all = slots(line.text);
  const from = view.posAtDOM(root);
  let [a, b, insert] = [0, line.length, ""];
  if (c < all.length) {
    [a, b] = all[c];
    insert = next ? ` ${next} ` : " ";
  } else {
    // 這一行原本就少了幾格
    const cells = cellsOf(line.text);
    while (cells.length <= c) cells.push("");
    cells[c] = next;
    insert = rowOf(cells);
  }
  // 只換真正不同的字，這一格其他字的顏色才留得住
  const old = line.text.slice(a, b);
  let head = 0;
  while (head < Math.min(old.length, insert.length) && old[head] === insert[head]) head++;
  let tail = 0;
  while (tail < Math.min(old.length, insert.length) - head && old.at(-1 - tail) === insert.at(-1 - tail)) tail++;
  const at = caretIn(td);
  view.dispatch({ changes: { from: line.from + a + head, to: line.from + b - tail, insert: insert.slice(head, insert.length - tail) }, userEvent: "input.type" });
  if (!td.isConnected) focusCell(view, from, r, c, at ?? "end");
}

type Act = "above" | "below" | "left" | "right" | "row" | "col" | "all";
function reshape(view: EditorView, root: HTMLElement, r: number, c: number, act: Act) {
  const from = view.posAtDOM(root);
  const trs = root.querySelectorAll("tr");
  const [rows, cols] = [trs.length, trs[0].children.length];
  const { doc } = view.state;
  const first = doc.lineAt(from).number;
  const last = doc.line(first + rows);
  const go = (changes: { from: number; to?: number; insert?: string } | { from: number; to?: number; insert?: string }[], r: number, c: number) => {
    view.dispatch({ changes, userEvent: "input" });
    focusCell(view, from, r, c);
  };
  // 標題那一行一定要在；上面加一行就等於加在它下面
  const blank = rowOf(Array(cols).fill(""));
  if (act === "above" || act === "below") {
    const after = act === "below" ? r : Math.max(0, r - 1);
    const line = doc.line(first + (after ? after + 1 : 1));
    return go({ from: line.to, insert: `\n${blank}` }, after + 1, c);
  }
  if (act === "row" && r > 0) {
    const line = lineOf(view, root, r);
    return go({ from: line.from - 1, to: line.to }, r, c);
  }
  if (act === "row" && rows > 1) {
    // 刪掉標題行：下一行補上來
    const second = doc.line(first + 2);
    return go([{ from: doc.line(first).from, to: doc.line(first).to, insert: second.text }, { from: second.from - 1, to: second.to }], 0, c);
  }
  if (act === "all" || act === "row" || (act === "col" && cols === 1)) {
    view.dispatch({ changes: { from, to: last.to }, selection: { anchor: from }, userEvent: "delete" });
    return view.focus();
  }
  const at = act === "left" ? c : c + 1;
  const changes = Array.from({ length: rows + 1 }, (_, i) => {
    const line = doc.line(first + i);
    const cells = cellsOf(line.text);
    while (cells.length < cols) cells.push("");
    if (act === "col") cells.splice(c, 1);
    else cells.splice(at, 0, i === 1 ? "---" : "");
    return { from: line.from, to: line.to, insert: rowOf(cells) };
  });
  go(changes, r, act === "col" ? Math.min(c, cols - 2) : at);
}

function menu(view: EditorView, root: HTMLElement, td: HTMLElement, x: number, y: number) {
  document.querySelector(".table-menu")?.remove();
  const el = document.body.appendChild(document.createElement("div"));
  el.className = "text-menu table-menu";
  el.dataset.narrow = "true";
  el.setAttribute("role", "menu");
  const { r, c } = place(td);
  const close = () => {
    el.remove();
    removeEventListener("pointerdown", away, true);
    removeEventListener("keydown", esc, true);
    view.scrollDOM.removeEventListener("scroll", close);
  };
  const away = (e: Event) => !el.contains(e.target as Node) && close();
  const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), close());
  const items: [Act, string][] = [...(r ? [["above", say.rowAbove] as [Act, string]] : []), ["below", say.rowBelow], ["left", say.columnLeft], ["right", say.columnRight], ["row", say.deleteRow], ["col", say.deleteColumn], ["all", say.deleteTable]];
  for (const [act, name] of items) {
    const b = el.appendChild(document.createElement("button"));
    b.textContent = name;
    b.setAttribute("role", "menuitem");
    b.onclick = () => (close(), reshape(view, root, r, c, act));
  }
  el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`;
  addEventListener("pointerdown", away, true);
  addEventListener("keydown", esc, true);
  view.scrollDOM.addEventListener("scroll", close);
}

function listen(root: HTMLElement, view: EditorView, open: (href: string) => void) {
  const cell = (e: Event) => (e.target as Element).closest?.<HTMLElement>("td, th") ?? null;
  const step = (td: HTMLElement, r: number, c: number, at: "start" | "end" = "end") => {
    const from = view.posAtDOM(root);
    const { doc } = view.state;
    const rows = root.querySelectorAll("tr").length;
    const cols = td.parentElement!.children.length;
    if (c < 0) (r--, (c = cols - 1));
    if (c >= cols) (r++, (c = 0));
    if (r >= 0 && r < rows) return void focusCell(view, from, r, c, at);
    // 走出表格，回到前後的正文
    const first = doc.lineAt(from).number;
    const n = r < 0 ? first - 1 : first + rows + 1;
    if (n < 1) return;
    if (n > doc.lines) view.dispatch({ changes: { from: doc.length, insert: "\n\n" }, selection: { anchor: doc.length + 2 } });
    else view.dispatch({ selection: { anchor: r < 0 ? doc.line(n).to : doc.line(n).from } });
    view.focus();
  };
  root.addEventListener("focusin", (e) => {
    const td = cell(e);
    if (!td) return;
    if (td.hasAttribute("data-raw") && !td.hasAttribute("data-editing-raw")) {
      td.setAttribute("data-editing-raw", "");
      td.textContent = td.dataset.md!;
      setCaret(td, Infinity);
    }
    // 正文的游標也算在這裡，旁邊的投影片才知道正在寫哪一段
    const from = view.posAtDOM(root);
    if (view.state.selection.main.head !== from || !view.state.selection.main.empty) view.dispatch({ selection: { anchor: from } });
  });
  root.addEventListener("focusout", (e) => {
    const td = cell(e);
    if (!td?.isConnected) return;
    commit(view, root, td);
    if (td.hasAttribute("data-editing-raw")) {
      td.removeAttribute("data-editing-raw");
      const line = lineOf(view, root, place(td).r);
      const s = slots(line.text)[place(td).c];
      if (s) draw(td, cellOf(view.state, line.from + s[0], line.from + s[1], view.state.facet(assetOf)()));
    }
  });
  root.addEventListener("input", (e) => {
    const td = cell(e);
    // 選字的途中不能動畫面
    if (td && !(e as InputEvent).isComposing) commit(view, root, td);
  });
  root.addEventListener("compositionend", (e) => {
    const td = cell(e);
    if (td) commit(view, root, td);
  });
  root.addEventListener("paste", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const text = e.clipboardData?.getData("text/plain").replace(/\s*[\r\n\t]+\s*/g, " ").trim();
    if (text) document.execCommand("insertText", false, text);
  });
  root.addEventListener("mousedown", (e) => {
    const link = (e.target as Element).closest("a");
    if (link && (e.metaKey || e.ctrlKey)) (e.preventDefault(), open(link.getAttribute("href")!));
    const more = (e.target as Element).closest<HTMLElement>(".more-row, .more-col");
    if (!more) return;
    e.preventDefault();
    const rows = root.querySelectorAll("tr").length;
    const cols = root.querySelector("tr")!.children.length;
    reshape(view, root, more.className === "more-row" ? rows - 1 : 0, cols - 1, more.className === "more-row" ? "below" : "right");
  });
  root.addEventListener("click", (e) => (e.target as Element).closest("a") && e.preventDefault());
  root.addEventListener("contextmenu", (e) => {
    const td = cell(e);
    if (!td) return;
    e.preventDefault();
    e.stopPropagation();
    menu(view, root, td, e.clientX, e.clientY);
  });
  root.addEventListener("keydown", (e) => {
    const td = cell(e);
    if (!td || e.isComposing || e.keyCode === 229) return;
    const { r, c } = place(td);
    const mod = e.metaKey || e.ctrlKey;
    const [at, end] = [caretIn(td) ?? 0, td.textContent!.length];
    const free = getSelection()?.isCollapsed ?? true;
    const key = e.key.toLowerCase();
    if (mod && key === "z") {
      const from = view.posAtDOM(root);
      (e.shiftKey ? redo : undo)(view);
      if (!td.isConnected && !focusCell(view, from, r, c)) view.focus();
    } else if (mod && key === "a") {
      // 放著不管，WebKit 會選到整份文件，接著一刪就全沒了。先選這一格，再按一次才是整份
      const here = getSelection()!;
      if (td.textContent && here.toString() === td.textContent) {
        view.focus();
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length }, userEvent: "select" });
      } else here.selectAllChildren(td);
    } else if (mod && key === "f") openSearchPanel(view);
    else if (mod) return;
    else if (key === "tab") {
      const cols = td.parentElement!.children.length;
      if (!e.shiftKey && c === cols - 1 && r === root.querySelectorAll("tr").length - 1) {
        reshape(view, root, r, c, "below");
        focusCell(view, view.posAtDOM(root.isConnected ? root : gridAt(view, view.state.selection.main.head) ?? root), r + 1, 0);
      } else if (e.shiftKey && !r && !c) return e.preventDefault();
      else step(td, r, c + (e.shiftKey ? -1 : 1));
    } else if (key === "enter") {
      if (r === root.querySelectorAll("tr").length - 1) reshape(view, root, r, c, "below");
      else step(td, r + 1, c);
    } else if (key === "escape") step(td, Infinity, c);
    else if (e.shiftKey || e.altKey || !free) return;
    else if (key === "arrowup") step(td, r - 1, c);
    else if (key === "arrowdown") step(td, r + 1, c);
    else if (key === "arrowleft" && at === 0) step(td, r, c - 1);
    else if (key === "arrowright" && at >= end) step(td, r, c + 1, "start");
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}

// ── 掛進編輯器 ──

const assetOf = Facet.define<() => Asset, () => Asset>({ combine: (v) => v[0] ?? (() => () => null) });

export function tables(asset: () => Asset, open: (href: string) => void, reload: (tr: { effects: readonly StateEffect<unknown>[] }) => boolean): Extension {
  const compute = (state: EditorState): DecorationSet => {
    const out: Range<Decoration>[] = [];
    for (let n: SyntaxNode | null = syntaxTree(state).topNode.firstChild; n; n = n.nextSibling) {
      if (n.name !== "Table") continue;
      const [first, last] = [state.doc.lineAt(n.from), state.doc.lineAt(n.to)];
      if (last.number <= first.number) continue;
      const aligns = cellsOf(state.doc.line(first.number + 1).text).map((s) => (/^:-*:$/.test(s) ? "center" : s.endsWith(":") ? "right" : s.startsWith(":") ? "left" : ""));
      const cols = slots(first.text).length;
      const rows: Cell[][] = [];
      for (let k = first.number; k <= last.number; k++) {
        if (k === first.number + 1) continue;
        const line = state.doc.line(k);
        const at = slots(line.text);
        rows.push(Array.from({ length: cols }, (_, c) => (at[c] ? cellOf(state, line.from + at[c][0], line.from + at[c][1], asset()) : { md: "", html: "" })));
      }
      out.push(Decoration.replace({ widget: new Grid(rows, aligns, open), block: true }).range(first.from, last.to));
    }
    return Decoration.set(out);
  };
  const field = StateField.define<DecorationSet>({
    create: compute,
    update: (value, tr) => (tr.docChanged || reload(tr) || tr.state.field(inks) !== tr.startState.field(inks) || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? compute(tr.state) : value),
    provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((view) => view.state.field(f))],
  });
  /** 碰到這個位置的表格 */
  const near = (state: EditorState, from: number, to: number) => {
    let hit: { from: number; to: number } | null = null;
    state.field(field).between(from, to, (a, b) => ((hit = { from: a, to: b }), false));
    return hit as { from: number; to: number } | null;
  };
  /** 上下鍵走進表格 */
  const into = (way: 1 | -1) => (view: EditorView) => {
    const { main } = view.state.selection;
    const line = view.state.doc.lineAt(main.head);
    const n = line.number + way;
    if (!main.empty || n < 1 || n > view.state.doc.lines) return false;
    // 折行的長段落裡，先走完自己的行
    const next = view.moveVertically(main, way > 0);
    if (next.head >= line.from && next.head <= line.to && next.head !== main.head && view.coordsAtPos(next.head)?.top !== view.coordsAtPos(main.head)?.top) return false;
    const t = near(view.state, view.state.doc.line(n).from, view.state.doc.line(n).to);
    return !!t && focusCell(view, t.from, way > 0 ? 0 : Infinity, 0, "start");
  };
  return [
    field,
    assetOf.of(asset),
    Prec.high(keymap.of([
      { key: "ArrowDown", run: into(1) },
      { key: "ArrowUp", run: into(-1) },
      {
        key: "Enter",
        run: (view) => {
          const { main } = view.state.selection;
          const t = main.empty && near(view.state, main.head, main.head);
          if (!t || t.to !== main.head) return false;
          view.dispatch({ changes: { from: t.to, insert: "\n\n" }, selection: { anchor: t.to + 2 }, userEvent: "input", scrollIntoView: true });
          return true;
        },
      },
    ])),
    // 緊貼著表格打字會被當成表格的一行，所以空出一行
    EditorView.inputHandler.of((view, from, to, text) => {
      if (from !== to || view.composing) return false;
      const { doc } = view.state;
      const line = doc.lineAt(from);
      const t = near(view.state, Math.max(0, line.from - 1), from);
      if (!t) return false;
      if (from === t.from) return focusCell(view, t.from, 0, 0) && document.execCommand("insertText", false, text);
      const gap = from <= t.to ? "\n\n" : !line.length && line.number === doc.lineAt(t.to).number + 1 ? "\n" : "";
      if (!gap) return false;
      const at = Math.max(from, t.to);
      // 後面緊接著一段時，也和它隔開
      const after = gap === "\n" && line.number < doc.lines && doc.line(line.number + 1).length ? "\n" : "";
      view.dispatch({ changes: { from: at, insert: gap + text + after }, selection: { anchor: at + gap.length + text.length }, userEvent: "input.type", scrollIntoView: true });
      return true;
    }),
    // 尋找時找到的字在表格裡：標出那一格
    ViewPlugin.define(() => ({
      update(u: ViewUpdate) {
        if (!u.selectionSet && !u.docChanged) return;
        const { main } = u.state.selection;
        const t = main.empty ? null : near(u.state, main.from, main.to);
        requestAnimationFrame(() => {
          u.view.contentDOM.querySelectorAll(".cm-table .found").forEach((e) => e.classList.remove("found"));
          if (!t || main.from < t.from || main.to > t.to || u.view.state.selection.main !== main) return;
          const line = u.view.state.doc.lineAt(main.from);
          const r = line.number - u.view.state.doc.lineAt(t.from).number;
          const c = slots(line.text).findIndex(([, b]) => main.from - line.from <= b);
          gridAt(u.view, t.from)?.querySelectorAll("tr")[r && r - 1]?.children[c]?.classList.add("found");
        });
      },
    })),
  ];
}
