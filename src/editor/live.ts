import { syntaxTree } from "@codemirror/language";
import { ChangeSet, EditorState, findClusterBreak, Prec, StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { loose } from "../shared/loose";
import { renderMarkdown, type Asset } from "../shared/render";
import { tables } from "./table";
import { say } from "../shared/language";

/**
 * 即時預覽：只在畫面上隱藏 Markdown 標記，文件內容一個字元都不動。
 * 粗體、斜體與刪除線的符號永遠不現出來；連結、程式碼這些，游標碰到時現出原文以供編輯。
 */

export const assetsChanged = StateEffect.define<null>();
const reload = (tr: { effects: readonly StateEffect<unknown>[] }) => tr.effects.some((e) => e.is(assetsChanged));

class Html extends WidgetType {
  constructor(
    private tag: string,
    private cls: string,
    private html: string,
  ) {
    super();
  }
  eq(o: Html) {
    return o.html === this.html && o.cls === this.cls;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.tag);
    el.className = this.cls;
    el.innerHTML = this.html;
    // 圖片載入後高度改變，通知編輯器重新量測
    el.querySelectorAll("img").forEach((i) => i.addEventListener("load", () => view.requestMeasure()));
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** 圖片是一個整體：點擊選取整張，游標一步跨過，刪除鍵整張移除 */
class Picture extends WidgetType {
  constructor(
    private html: string,
    private length: number,
    private selected: boolean,
  ) {
    super();
  }
  eq(o: Picture) {
    return o.html === this.html && o.length === this.length && o.selected === this.selected;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-image";
    el.innerHTML = this.html;
    this.sync(el);
    el.querySelectorAll("img").forEach((i) => {
      i.draggable = false;
      i.addEventListener("load", () => view.requestMeasure());
    });
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const from = view.posAtDOM(el);
      const head = from + Number(el.dataset.length);
      const anchor = e.shiftKey ? view.state.selection.main.anchor : from;
      view.dispatch({ selection: { anchor, head: e.shiftKey && anchor > from ? from : head } });
      view.focus();
    });
    return el;
  }
  /** 只改選取狀態，不重建圖片，避免閃爍 */
  updateDOM(el: HTMLElement, _: EditorView, from: Picture) {
    if (from.html !== this.html) return false;
    this.sync(el);
    return true;
  }
  private sync(el: HTMLElement) {
    el.classList.toggle("selected", this.selected);
    el.dataset.length = String(this.length);
  }
  ignoreEvent() {
    return true;
  }
}

class Checkbox extends WidgetType {
  constructor(private checked: boolean) {
    super();
  }
  eq(o: Checkbox) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("input");
    el.type = "checkbox";
    el.checked = this.checked;
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const at = view.posAtDOM(el);
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.checked ? " " : "x" } });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** 標題的層級，掛在左側留白；點它就能改 */
class Level extends WidgetType {
  constructor(private level: number, private here: boolean) {
    super();
  }
  eq(o: Level) {
    return o.level === this.level && o.here === this.here;
  }
  toDOM() {
    const el = document.createElement("button");
    el.className = this.here ? "cm-level here" : "cm-level";
    el.tabIndex = -1;
    el.textContent = `H${this.level}`;
    el.setAttribute("aria-label", say.heading(this.level));
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Html("span", "cm-bullet", "•") });
const rule = Decoration.replace({ widget: new Html("span", "cm-rule", "···") });
const linkMark = Decoration.mark({ class: "cm-link" });
const codeMark = Decoration.mark({ class: "cm-code" });
const LOOSE = { "**": Decoration.mark({ class: "cm-strong" }), "*": Decoration.mark({ class: "cm-em" }), "~~": Decoration.mark({ class: "cm-del" }) };

function touched(state: EditorState, from: number, to: number) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/**
 * 按著滑鼠時先不現出原文，放開才現出。
 * 否則一按下去標記就冒出來把字推開，點到、選到的都不是原本指著的地方。
 */
const setHeld = StateEffect.define<boolean>();
const held = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setHeld) ? e.value : v), value),
});
const holding = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0) return false;
    view.dispatch({ effects: setHeld.of(true) });
    addEventListener("mouseup", () => view.dispatch({ effects: setHeld.of(false) }), { once: true });
    return false;
  },
});
const released = (a: EditorState, b: EditorState) => a.field(held) && !b.field(held);

/** 剛按了 ⌘B、⌘I 還沒打字：游標在一對空的符號中間。只認自己放的，不猜使用者打的星號 */
const waiting = StateField.define<[number, number] | null>({
  create: () => null,
  update(value, tr) {
    if (!tr.docChanged) return tr.selection ? null : value;
    const { head, empty } = tr.newSelection.main;
    if (!empty || !tr.isUserEvent("input.format")) return null;
    let made: [number, number] | null = null;
    tr.changes.iterChanges((_a, _b, from, to, text) => {
      if (/^(\*{2}|\*{4})$/.test(text.toString()) && from + to === head * 2) made = [from, to];
    });
    return made;
  },
});

type Built = { all: DecorationSet; whole: DecorationSet };

/** still：連結、程式碼的符號也永遠不現出來，游標走進去也一樣 */
function build(view: EditorView, asset: () => Asset, still: boolean): Built {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const whole: Range<Decoration>[] = [];
  const active = (from: number, to: number) => !still && view.hasFocus && touched(state, from, to);
  const lineActive = (pos: number) => {
    const l = state.doc.lineAt(pos);
    return active(l.from, l.to);
  };
  const conceal = (from: number, to: number, deco = hide) => {
    if (from < to && state.doc.lineAt(from).to >= to) out.push(deco.range(from, to));
  };
  const skipSpace = (pos: number) => (/[ \t]/.test(state.sliceDoc(pos, pos + 1)) ? pos + 1 : pos);
  const lines = (from: number, to: number, cls: string) => {
    for (let p = Math.max(from, view.viewport.from); p <= Math.min(to, view.viewport.to); ) {
      const l = state.doc.lineAt(p);
      const edge = (l.from <= from ? " first" : "") + (l.to >= to ? " last" : "");
      out.push(Decoration.line({ class: cls + edge }).range(l.from));
      p = l.to + 1;
    }
  };

  const blank = state.field(waiting);
  if (blank) {
    conceal(blank[0], state.selection.main.head);
    conceal(state.selection.main.head, blank[1]);
  }

  for (const range of view.visibleRanges) {
    syntaxTree(state).iterate({
      ...range,
      enter(ref) {
        const { name, from, to } = ref;
        const parent = ref.node.parent;
        switch (name) {
          case "HeaderMark":
            // 開頭的 # 連同空格換成層級標示，看成一個整體；結尾的 # 連同前面的空格
            if (from === parent?.from) {
              const end = skipSpace(to);
              if (end === to && to < state.doc.lineAt(to).to) break;
              const deco = Decoration.replace({ widget: new Level(to - from, lineActive(from)) }).range(from, end);
              out.push(deco);
              whole.push(deco);
            } else if (parent?.name.startsWith("Setext")) break;
            else conceal(/\s/.test(state.sliceDoc(from - 1, from)) && state.doc.lineAt(from).from < from ? from - 1 : from, to);
            break;
          case "SetextHeading1":
          case "SetextHeading2":
            out.push(Decoration.widget({ widget: new Level(Number(name.at(-1)), lineActive(from)), side: -1 }).range(from));
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
            conceal(from, to);
            break;
          case "Escape":
            if (!active(from, to)) conceal(from, from + 1);
            break;
          case "InlineCode":
            out.push(codeMark.range(from, to));
            break;
          case "FencedCode":
            lines(from, to, "cm-codeblock");
            break;
          case "CodeMark":
            if (parent && !active(parent.from, parent.to)) conceal(from, to);
            break;
          case "Blockquote":
            if (parent?.name !== "Blockquote") lines(from, to, "cm-quote");
            break;
          case "QuoteMark":
            if (!lineActive(from)) conceal(from, skipSpace(to));
            break;
          case "ListMark": {
            if (parent?.parent?.name !== "BulletList" || active(from, to)) break;
            const task = parent.getChild("Task");
            if (task) conceal(from, task.from);
            else conceal(from, to, bullet);
            break;
          }
          case "TaskMarker":
            if (!active(from, to))
              conceal(from, to, Decoration.replace({ widget: new Checkbox(/x/i.test(state.sliceDoc(from, to))) }));
            break;
          case "HorizontalRule":
            if (!lineActive(from) && !(blank && blank[0] >= from && blank[1] <= to)) conceal(from, to, rule);
            break;
          case "Image": {
            const url = ref.node.getChild("URL");
            if (!url || state.doc.lineAt(from).to < to) return false;
            const selected = state.selection.ranges.some((r) => r.from <= from && r.to >= to);
            const html = renderMarkdown(state.sliceDoc(from, to), asset());
            const deco = Decoration.replace({ widget: new Picture(html, to - from, selected) }).range(from, to);
            out.push(deco);
            whole.push(deco);
            return false;
          }
          case "Link": {
            const marks = ref.node.getChildren("LinkMark");
            // 沒有網址的 [文字] 只是普通方括號，不動它
            if (marks.length < 2 || !(ref.node.getChild("URL") || ref.node.getChild("LinkLabel"))) break;
            out.push(linkMark.range(from, to));
            if (!active(from, to)) {
              conceal(marks[0].from, marks[0].to);
              conceal(marks[1].from, to);
            }
            break;
          }
          case "Table":
            return false;
        }
      },
    });
    // 標準認不出來的中文寫法
    for (let p = range.from; p <= range.to; ) {
      const l = state.doc.lineAt(p);
      p = l.to + 1;
      for (const { from, to, mark } of loose(l.text)) {
        const [a, b] = [l.from + from, l.from + to];
        const inside = [a + 1, b - 1].map((at) => syntaxTree(state).resolveInner(at, 0).name);
        if (inside.some((n) => /Mark|Code|URL|HTML|Escape|Table/.test(n))) continue;
        out.push(LOOSE[mark].range(a, b));
        conceal(a, a + mark.length);
        conceal(b - mark.length, b);
      }
    }
  }
  return { all: Decoration.set(out, true), whole: Decoration.set(whole, true) };
}

export type Hidden = { open: [number, number]; close: [number, number] };
/** 這個節點藏起來的頭尾 */
function hiddenOf(n: SyntaxNode): Hidden | null {
  if (n.name === "Link") {
    const marks = n.getChildren("LinkMark");
    return marks.length > 1 && (n.getChild("URL") || n.getChild("LinkLabel")) ? { open: [marks[0].from, marks[0].to], close: [marks[1].from, n.to] } : null;
  }
  if (!/^(StrongEmphasis|Emphasis|Strikethrough|InlineCode)$/.test(n.name)) return null;
  const [a, b] = [n.firstChild, n.lastChild];
  return a && b && a !== b ? { open: [a.from, a.to], close: [b.from, b.to] } : null;
}
/** 這一段裡所有看不見的成對符號 */
export function hiddenIn(state: EditorState, from: number, to: number): Hidden[] {
  const out: Hidden[] = [];
  const tree: Hidden[] = [];
  syntaxTree(state).iterate({ from, to, enter: (n) => void ((h) => h && tree.push(h))(hiddenOf(n.node)) });
  for (let l = state.doc.lineAt(from); ; l = state.doc.line(l.number + 1)) {
    for (const { from: a, to: b, mark } of loose(l.text)) out.push({ open: [l.from + a, l.from + a + mark.length], close: [l.from + b - mark.length, l.from + b] });
    // 標準把中文標點旁的結尾當成開頭時，配出來的那一對不算
    if (l.to >= to) return [...tree.filter((h) => !out.some((o) => o.close[0] === h.open[0] || o.open[0] === h.close[0])), ...out];
  }
}
/** 行首的標題、清單、引用與勾選符號 */
export const HEAD = /^\s*(?:(?:>|[-*+]|\d+[.)]|#{1,6})(?:\s+|$))*(?:\[[ xX]\]\s+)?/;
/** 永遠看不見的：粗體、斜體、刪除線。連結與程式碼走進去會現出來，除非 still */
const soft = (state: EditorState, h: Hidden) => /^[*_~]/.test(state.sliceDoc(...h.open));
const unseen = (state: EditorState, from: number, to: number, still: boolean) => hiddenIn(state, from, to).filter((h) => still || soft(state, h));
/** 從 pos 往一邊看，越過看不見的符號 */
function past(state: EditorState, pos: number, side: -1 | 1, still: boolean): number {
  const l = state.doc.lineAt(pos);
  const all = unseen(state, l.from, l.to, still).flatMap((h) => [h.open, h.close]);
  for (let m; (m = all.find(([a, b]) => (side < 0 ? b : a) === pos && a < b)); ) pos = side < 0 ? m[0] : m[1];
  return pos;
}
/** 符號看不見，所以刪除鍵刪的是看得見的那個字；裡面刪空了，符號一起走 */
const erase = (side: -1 | 1, still: boolean) => (view: EditorView) => {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return false;
  const at = past(state, main.head, side, still);
  const line = state.doc.lineAt(at);
  if (at === (side < 0 ? line.from : line.to)) return false;
  const next = line.from + findClusterBreak(line.text, at - line.from, side > 0);
  let [a, b] = side < 0 ? [next, at] : [at, next];
  let whole = false;
  for (let h; (h = unseen(state, line.from, line.to, still).find((h) => h.open[1] === a && h.close[0] === b)); whole = true) [a, b] = [h.open[0], h.close[1]];
  if (!whole && at === main.head) return false;
  view.dispatch({ changes: { from: a, to: b }, selection: { anchor: whole ? a : side < 0 ? main.head - (b - a) : main.head }, userEvent: "delete", scrollIntoView: true });
  return true;
};
/** 先越過看不見的，再照平常走一格 */
const step = (side: -1 | 1, still: boolean) => (view: EditorView) => {
  const { main } = view.state.selection;
  const to = main.empty ? past(view.state, main.head, side, still) : main.head;
  if (to !== main.head) view.dispatch({ selection: { anchor: to } });
  return false;
};
/** 選了一段刪掉或取代，只切到一對裡的一個：另一個也拿掉，不會單獨留在那裡 */
const orphans = (still: boolean) => EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent("input.format") || !(tr.isUserEvent("delete") || tr.isUserEvent("input"))) return tr;
  const left = new Map<number, number>();
  tr.changes.iterChanges((from, to) => {
    if (from === to) return;
    const gone = ([a, b]: [number, number]) => a < to && b > from;
    for (const h of unseen(tr.startState, from, to, still)) if (gone(h.open) !== gone(h.close)) left.set(...(gone(h.open) ? h.close : h.open));
  });
  const more = [...left].map(([a, b]) => ({ from: tr.changes.mapPos(a, 1), to: tr.changes.mapPos(b, -1) })).filter((m) => m.to > m.from);
  return more.length ? [tr, { changes: more, sequential: true }] : tr;
});
/** 粗體的第一個字前面、最後一個字後面，看起來就是段首段尾：先走到符號外面，再照段首段尾處理 */
const edge = (side: -1 | 1, still: boolean) => (view: EditorView) => {
  const { state } = view;
  const { main } = state.selection;
  const at = main.empty ? past(state, main.head, side, still) : main.head;
  const line = state.doc.lineAt(at);
  if (at !== main.head && at === (side < 0 ? line.from + HEAD.exec(line.text)![0].length : line.to)) view.dispatch({ selection: { anchor: at } });
  return false;
};

type Edit = { from: number; to?: number; insert?: string };
/**
 * 改完之後符號不能露出來。粗體的頭尾不能是空白：空白移到外面；裡面空了：整對拿掉；
 * 中間換了行：每一行自己一對；兩對黏在一起：同一種接成一段，不同種拿掉後面那對。
 */
const neat = EditorState.transactionFilter.of((tr) => {
  // ⌘B、⌘I 自己已經試排過
  if (!tr.docChanged || tr.isUserEvent("input.type.compose") || tr.isUserEvent("input.format") || !(tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
  const was = tr.startState;
  const cut = ([a, b]: [number, number]) => {
    let hit = false;
    tr.changes.iterChangedRanges((from, to) => (hit ||= from < b && to > a));
    return hit;
  };
  const found = new Map<number, Hidden>();
  tr.changes.iterChangedRanges((from, to) => hiddenIn(was, from, to).forEach((h) => found.set(h.open[0], h)));
  const pairs = [...found.values()].filter((h) => soft(was, h) && !cut(h.open) && !cut(h.close)).sort((a, b) => a.open[0] - b.open[0]);
  if (!pairs.length) return tr;
  const doc = tr.newDoc;
  const { head, empty } = tr.newSelection.main;
  const changes: Edit[] = [];
  const closes: Edit[] = [];
  const opens: Edit[] = [];
  let caret: ((set: ChangeSet) => number) | null = null;
  for (const h of pairs) {
    const mark = was.sliceDoc(...h.open);
    const [a, b] = [tr.changes.mapPos(h.open[1], -1), tr.changes.mapPos(h.close[0], 1)];
    const [first, last] = [a - mark.length, b + mark.length];
    const text = doc.sliceString(a, b);
    if (!text.trim()) {
      changes.push({ from: first, to: a }, { from: b, to: last });
      continue;
    }
    const rows = text.split("\n");
    if (rows.length > was.sliceDoc(h.open[1], h.close[0]).split("\n").length) {
      let at = a;
      rows.forEach((row, i) => {
        const lead = i ? HEAD.exec(row)![0].length : 0;
        const rest = row.slice(lead);
        const from = at + lead + rest.length - rest.trimStart().length;
        const to = at + lead + rest.trimEnd().length;
        at += row.length + 1;
        const [top, end] = [i === 0, i === rows.length - 1];
        if (!rest.trim()) {
          if (top) changes.push({ from: first, to: a });
          if (end) changes.push({ from: b, to: last });
        } else if (top || end || !/[*_~`|$]|!\[/.test(rest)) {
          if (!top) opens.push({ from, insert: mark });
          if (!end) closes.unshift({ from: to, insert: mark });
        }
      });
      caret ??= (set) => set.mapPos(head, 1);
      continue;
    }
    const [lead, tail] = [text.length - text.trimStart().length, text.length - text.trimEnd().length];
    // 外面可能還包著一層，一次移到最外面
    if (lead) {
      const out = first - /[*_~]*$/.exec(doc.sliceString(Math.max(0, first - 4), first))![0].length;
      changes.push({ from: out, insert: text.slice(0, lead) }, { from: a, to: a + lead });
      if (head >= a && head < a + lead) caret = (set) => set.mapPos(out, -1) + head - a;
    }
    if (tail) {
      const out = last + /^[*_~]*/.exec(doc.sliceString(last, last + 4))![0].length;
      changes.push({ from: b - tail, to: b }, { from: out, insert: text.slice(-tail) });
      if (head > b - tail && head <= b) caret = (set) => set.mapPos(out, 1) + head - b;
    }
  }
  changes.push(...closes, ...opens);
  const at = ([a, b]: [number, number]) => ({ from: tr.changes.mapPos(a, 1), to: tr.changes.mapPos(b, -1) });
  if (!changes.length)
    for (const p of pairs)
      for (const q of pairs) {
        if (p.close[1] >= q.open[0] || at(p.close).to !== at(q.open).from) continue;
        changes.push(...(was.sliceDoc(...p.close) === was.sliceDoc(...q.open) ? [at(p.close), at(q.open)] : [at(q.open), at(q.close)]));
      }
  if (!changes.length) return tr;
  const set = ChangeSet.of(changes, doc.length);
  return [tr, { changes: set, sequential: true, ...(caret && empty && { selection: { anchor: caret(set) } }) }];
});
/** 沒打字就走開：空的那一對拿掉 */
const unused = EditorState.transactionFilter.of((tr) => {
  const at = tr.selection && !tr.docChanged ? tr.startState.field(waiting) : null;
  return at && tr.newSelection.main.head !== tr.startState.selection.main.head ? [tr, { changes: { from: at[0], to: at[1] }, sequential: true }] : tr;
});
const pairs = (still: boolean): Extension => [
  Prec.highest(keymap.of([{ key: "Backspace", run: edge(-1, still) }, { key: "Delete", run: edge(1, still) }])),
  Prec.high(
    keymap.of([
      { key: "Backspace", run: erase(-1, still) },
      { key: "Delete", run: erase(1, still) },
      { key: "ArrowLeft", run: step(-1, still) },
      { key: "ArrowRight", run: step(1, still) },
    ]),
  ),
  orphans(still),
  Prec.highest(neat),
  waiting,
  unused,
];

/** Cmd / Ctrl + 點擊開啟連結 */
function links(open: (href: string) => void) {
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.metaKey || e.ctrlKey)) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent) {
        const url = n.name === "URL" ? n : n.name === "Link" ? n.getChild("URL") : null;
        if (!url) continue;
        e.preventDefault();
        open(view.state.sliceDoc(url.from, url.to));
        return true;
      }
      return false;
    },
  });
}

export function livePreview(asset: () => Asset, open: (href: string) => void, still = false): Extension {
  return [
    pairs(still),
    held,
    holding,
    ViewPlugin.fromClass(
      class {
        built: Built;
        constructor(view: EditorView) {
          this.built = build(view, asset, still);
        }
        update(u: ViewUpdate) {
          if (
            u.docChanged || u.viewportChanged || released(u.startState, u.state) ||
            ((u.selectionSet || u.focusChanged) && !u.state.field(held)) ||
            u.transactions.some(reload) ||
            syntaxTree(u.state) !== syntaxTree(u.startState)
          )
            this.built = build(u.view, asset, still);
        }
      },
      {
        decorations: (p) => p.built.all,
        provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.built.whole ?? Decoration.none),
      },
    ),
    tables(asset, open, reload),
    links(open),
  ];
}
