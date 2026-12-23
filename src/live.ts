import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { inkedHtml, inks } from "./inks";
import { renderMarkdown, type Asset } from "./render";

/**
 * 即時預覽：只在畫面上隱藏 Markdown 標記，文件內容一個字元都不動。
 * 游標碰到某個元素時，該元素現出原文以供編輯。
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
    el.setAttribute("aria-label", `標題 ${this.level}`);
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

type Built = { all: DecorationSet; whole: DecorationSet };

function build(view: EditorView, asset: () => Asset): Built {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const whole: Range<Decoration>[] = [];
  const active = (from: number, to: number) => view.hasFocus && touched(state, from, to);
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
            if (parent && !active(parent.from, parent.to)) conceal(from, to);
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
            if (!lineActive(from)) conceal(from, to, rule);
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
  }
  return { all: Decoration.set(out, true), whole: Decoration.set(whole, true) };
}

/** 表格跨越多行，CodeMirror 要求這類替換由 StateField 提供 */
function tables(asset: () => Asset) {
  const compute = (state: EditorState): DecorationSet => {
    const out: Range<Decoration>[] = [];
    for (let n: SyntaxNode | null = syntaxTree(state).topNode.firstChild; n; n = n.nextSibling) {
      if (n.name !== "Table" || touched(state, n.from, n.to)) continue;
      const html = inkedHtml(state, n.from, n.to, (md) => renderMarkdown(md, asset()));
      out.push(Decoration.replace({ widget: new Html("div", "cm-table", html), block: true }).range(n.from, n.to));
    }
    return Decoration.set(out);
  };
  return StateField.define<DecorationSet>({
    create: compute,
    update: (value, tr) =>
      tr.docChanged || (tr.selection && !tr.state.field(held)) || released(tr.startState, tr.state) || reload(tr) || tr.state.field(inks) !== tr.startState.field(inks) || syntaxTree(tr.state) !== syntaxTree(tr.startState)
        ? compute(tr.state)
        : value,
    provide: (f) => EditorView.decorations.from(f),
  });
}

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

export function livePreview(asset: () => Asset, open: (href: string) => void): Extension {
  return [
    held,
    holding,
    ViewPlugin.fromClass(
      class {
        built: Built;
        constructor(view: EditorView) {
          this.built = build(view, asset);
        }
        update(u: ViewUpdate) {
          if (
            u.docChanged || u.viewportChanged || released(u.startState, u.state) ||
            ((u.selectionSet || u.focusChanged) && !u.state.field(held)) ||
            u.transactions.some(reload) ||
            syntaxTree(u.state) !== syntaxTree(u.startState)
          )
            this.built = build(u.view, asset);
        }
      },
      {
        decorations: (p) => p.built.all,
        provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.built.whole ?? Decoration.none),
      },
    ),
    tables(asset),
    links(open),
  ];
}
