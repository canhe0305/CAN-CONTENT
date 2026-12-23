import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, keymap, placeholder, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { assetsChanged, livePreview } from "./live";
import type { Asset } from "./render";

export type EditorHooks = {
  edited: () => void;
  asset: Asset;
  open: (href: string) => void;
  /** 圖片存進 _assets 後回傳相對路徑 */
  paste: (image: File) => Promise<string | null>;
};

const fromDisk = Annotation.define<boolean>();

/** 與旁邊參考內容對得上的段落。differs 是段落內寫法不同的字；null 代表完全相同。 */
export type Related = { id: number; start: number; end: number; differs: [number, number][] | null; label?: string };
export type Placed = { id: number; from: number; to: number; same: boolean; label?: string; differs: { from: number; to: number }[] };

const setRelated = StateEffect.define<Placed[]>();
const setLight = StateEffect.define<{ id: number | null; reading: boolean }>();
/** 只是顏色，不進文件也不進撤銷歷史；打字時跟著文字移動 */
const related = StateField.define<{ list: Placed[]; hot: number | null; reading: boolean; deco: DecorationSet }>({
  create: () => ({ list: [], hot: null, reading: false, deco: Decoration.none }),
  update(value, tr) {
    let { list, hot, reading } = value;
    if (tr.docChanged && list.length)
      list = list.map((p) => ({
        ...p,
        from: tr.changes.mapPos(p.from, 1),
        to: tr.changes.mapPos(p.to, -1),
        differs: p.differs.map((d) => ({ from: tr.changes.mapPos(d.from, 1), to: tr.changes.mapPos(d.to, -1) })),
      }));
    for (const e of tr.effects) {
      if (e.is(setRelated)) list = e.value;
      if (e.is(setLight)) ({ id: hot, reading } = e.value);
    }
    if (list === value.list && hot === value.hot && reading === value.reading) return value;
    const { doc } = tr.state;
    const out: Range<Decoration>[] = [];
    for (const p of list) {
      if (p.same && p.id !== hot) continue;
      const [a, b] = [doc.lineAt(p.from).number, doc.lineAt(p.to).number];
      for (let n = a; n <= b; n++) {
        const c = ["cm-related", n === a && "first", n === b && "last", p.id === hot && "hot", p.id === hot && reading && !p.same && "reading"].filter(Boolean).join(" ");
        out.push(Decoration.line({ class: c, attributes: p.label && n === a ? { "data-label": p.label } : undefined }).range(doc.line(n).from));
      }
      for (const d of p.differs) if (d.from < d.to) out.push(Decoration.mark({ class: "cm-differs" }).range(d.from, d.to));
    }
    return { list, hot, reading, deco: Decoration.set(out, true) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.6em", fontWeight: "650", lineHeight: "1.4" },
  { tag: t.heading2, fontSize: "1.3em", fontWeight: "650", lineHeight: "1.5" },
  { tag: t.heading, fontWeight: "650" },
  { tag: t.strong, fontWeight: "650" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.quote, color: "var(--muted)" },
  { tag: t.monospace, fontFamily: "var(--mono)", fontSize: "0.88em" },
  { tag: [t.link, t.url], color: "var(--accent)" },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: "var(--faint)" },
]);

/** 直接編輯 Markdown 原文，絕不重新序列化，存檔內容就是用戶看到的每個字元。 */
export class Editor {
  private view: EditorView;
  private layouts = new Set<() => void>();
  private watchers = new Set<(edited: boolean) => void>();

  constructor(
    parent: HTMLElement,
    private hooks: EditorHooks,
  ) {
    this.view = new EditorView({ parent, state: this.state("") });
  }

  private state(doc: string) {
    return EditorState.create({
      doc,
      extensions: [
        history(),
        drawSelection(),
        search({ top: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        related,
        livePreview(() => this.hooks.asset, this.hooks.open),
        EditorView.domEventHandlers({ paste: (e, view) => this.paste(e, view) }),
        EditorView.contentAttributes.of({ "aria-label": "正文", spellcheck: "false" }),
        placeholder("開始寫"),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromDisk))) this.hooks.edited();
          if (u.geometryChanged) this.layouts.forEach((f) => f());
          if (u.docChanged || u.selectionSet) this.watchers.forEach((f) => f(u.docChanged));
        }),
      ],
    });
  }

  private paste(e: ClipboardEvent, view: EditorView) {
    const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!image || e.clipboardData?.types.includes("text/plain")) return false;
    e.preventDefault();
    void this.hooks.paste(image).then((path) => {
      if (path) view.dispatch(view.state.replaceSelection(`![](${path})`));
    });
    return true;
  }

  focus() {
    this.view.focus();
  }

  goToLine(line: number) {
    const at = this.view.state.doc.line(Math.min(line, this.view.state.doc.lines)).from;
    this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 48 }) });
    this.view.focus();
  }

  /** 內容或游標有變時通知；回傳取消函式 */
  watch(f: (edited: boolean) => void) {
    this.watchers.add(f);
    return () => void this.watchers.delete(f);
  }

  /** 上了色的段落目前在視窗裡的位置；隨文字移動，所以打字途中也是準的 */
  boxes() {
    const { scrollDOM, contentDOM, documentPadding } = this.view;
    const area = scrollDOM.getBoundingClientRect();
    const y = area.top - scrollDOM.scrollTop + documentPadding.top;
    const right = contentDOM.getBoundingClientRect().right - parseFloat(getComputedStyle(contentDOM).paddingRight);
    return this.view.state.field(related).list.map((p) => ({
      ...p,
      top: y + this.view.lineBlockAt(p.from).top,
      bottom: y + this.view.lineBlockAt(p.to).bottom,
      right,
    }));
  }

  /** 捲到讓某段的上緣落在視窗的 y */
  align(id: number, y: number) {
    const box = this.boxes().find((b) => b.id === id);
    if (box) this.scroller.scrollTop += box.top - y;
  }

  /** 排版有變時通知；回傳取消函式 */
  onLayout(f: () => void) {
    this.layouts.add(f);
    return () => void this.layouts.delete(f);
  }

  get scroller() {
    return this.view.scrollDOM;
  }

  /** 游標所在行 */
  line() {
    const { doc, selection } = this.view.state;
    return doc.lineAt(selection.main.head).number;
  }

  relate(list: Related[]) {
    const { doc } = this.view.state;
    const placed = list.map(({ id, start, end, differs, label }) => {
      const from = doc.line(start).from;
      return { id, from, to: doc.line(end).to, same: !differs, label, differs: (differs ?? []).map(([a, b]) => ({ from: from + a, to: from + b })) };
    });
    this.view.dispatch({ effects: setRelated.of(placed) });
  }

  /** 點亮一段；reading 時相同的字退淡，只留下不同的 */
  light(id: number | null, reading = false) {
    const now = this.view.state.field(related);
    if (now.hot === id && now.reading === reading) return;
    this.view.dispatch({ effects: setLight.of({ id, reading }) });
  }

  /** 在某一行之後放進一段，前後各留一個空行；0 是開頭。和打字一樣可以撤銷。 */
  insert(line: number, text: string) {
    const { doc } = this.view.state;
    const n = Math.min(line, doc.lines);
    const next = n < doc.lines && doc.line(n + 1).text.trim() ? "\n" : "";
    const [at, change] = !doc.toString().trim()
      ? [0, `${text}\n`]
      : n < 1
        ? [0, `${text}\n\n`]
        : [doc.line(n).to, `${doc.line(n).text.trim() ? "\n\n" : "\n"}${text}${next}`];
    this.view.dispatch({ changes: { from: at, insert: change }, userEvent: "input.paste" });
    this.view.dispatch({ effects: EditorView.scrollIntoView(at + change.length, { y: "nearest", yMargin: 80 }) });
  }

  /** 圖片檔案有變：重建裝飾以載入新版本，文件、游標與撤銷歷史都不動 */
  refresh() {
    this.view.dispatch({ effects: assetsChanged.of(null) });
  }

  text() {
    return this.view.state.doc.toString();
  }

  /** 換專案：全新文件與撤銷歷史 */
  reset(doc: string) {
    this.view.setState(this.state(doc));
  }

  /** 只替換真正變動的區間，游標、選區與捲動位置因此保持不動。byUser 的改動會觸發儲存。 */
  replace(next: string, byUser = false) {
    const now = this.text();
    if (now === next) return;
    const max = Math.min(now.length, next.length);
    let a = 0;
    while (a < max && now[a] === next[a]) a++;
    let b = 0;
    while (b < max - a && now[now.length - 1 - b] === next[next.length - 1 - b]) b++;
    this.view.dispatch({
      changes: { from: a, to: now.length - b, insert: next.slice(a, next.length - b) },
      annotations: byUser ? [] : fromDisk.of(true),
    });
  }

  destroy() {
    this.view.destroy();
  }
}
