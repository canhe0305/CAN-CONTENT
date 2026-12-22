import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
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

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Html("span", "cm-bullet", "•") });
const rule = Decoration.replace({ widget: new Html("span", "cm-rule", "") });
const linkMark = Decoration.mark({ class: "cm-link" });
const codeMark = Decoration.mark({ class: "cm-code" });

function touched(state: EditorState, from: number, to: number) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

function build(view: EditorView, asset: () => Asset): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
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
            if (lineActive(from)) break;
            // 開頭的 # 連同空格；結尾的 # 連同前面的空格
            if (from === parent?.from) conceal(from, skipSpace(to));
            else conceal(/\s/.test(state.sliceDoc(from - 1, from)) && state.doc.lineAt(from).from < from ? from - 1 : from, to);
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
            if (!url || active(from, to)) return false;
            conceal(
              from,
              to,
              Decoration.replace({ widget: new Html("span", "cm-image", renderMarkdown(state.sliceDoc(from, to), asset())) }),
            );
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
  return Decoration.set(out, true);
}

/** 表格跨越多行，CodeMirror 要求這類替換由 StateField 提供 */
function tables(asset: () => Asset) {
  const compute = (state: EditorState): DecorationSet => {
    const out: Range<Decoration>[] = [];
    for (let n: SyntaxNode | null = syntaxTree(state).topNode.firstChild; n; n = n.nextSibling) {
      if (n.name !== "Table" || touched(state, n.from, n.to)) continue;
      const html = renderMarkdown(state.sliceDoc(n.from, n.to), asset());
      out.push(Decoration.replace({ widget: new Html("div", "cm-table", html), block: true }).range(n.from, n.to));
    }
    return Decoration.set(out);
  };
  return StateField.define<DecorationSet>({
    create: compute,
    update: (value, tr) =>
      tr.docChanged || tr.selection || reload(tr) || syntaxTree(tr.state) !== syntaxTree(tr.startState)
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
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = build(view, asset);
        }
        update(u: ViewUpdate) {
          if (
            u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged ||
            u.transactions.some(reload) ||
            syntaxTree(u.state) !== syntaxTree(u.startState)
          )
            this.decorations = build(u.view, asset);
        }
      },
      { decorations: (p) => p.decorations },
    ),
    tables(asset),
    links(open),
  ];
}
