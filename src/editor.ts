import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { syntaxTree } from "@codemirror/language";
import { EditorState, Prec, StateEffect, StateField, Transaction, type Range } from "@codemirror/state";
import { Decoration, drawSelection, dropCursor, EditorView, keymap, placeholder, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { SIZE, type Kind, type Look, type Style } from "./ink";
import { fromDisk, inks, setInks, spread, styleOf, textRanges, toSpans } from "./inks";
import { assetsChanged, livePreview } from "./live";
import type { Asset } from "./render";
import { bodyStart, rename, titled } from "./titled";

export type EditorHooks = {
  edited: () => void;
  asset: Asset;
  open: (href: string) => void;
  /** 圖片存進 _assets 後回傳相對路徑 */
  paste: (image: File) => Promise<string | null>;
  /** 顏色或字號改了 */
  inked?: () => void;
  /** 在游標處打開文字選單 */
  menu?: (x: number, y: number) => void;
};

/** 與旁邊參考內容對得上的段落。differs 是段落內寫法不同的字；null 代表完全相同。 */
export type Related = { id: number; start: number; end: number; differs: [number, number][] | null; key?: number };
export type Placed = { id: number; from: number; to: number; same: boolean; key?: number; differs: { from: number; to: number }[] };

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
        out.push(Decoration.line({ class: c }).range(doc.line(n).from));
      }
      for (const d of p.differs) if (d.from < d.to) out.push(Decoration.mark({ class: "cm-differs" }).range(d.from, d.to));
    }
    return { list, hot, reading, deco: Decoration.set(out, true) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "calc(var(--pt) * var(--s-h1, 16))", color: "var(--c-h1, var(--text))", fontWeight: "600", lineHeight: "1.4" },
  { tag: t.heading2, fontSize: "calc(var(--pt) * var(--s-h2, 13.5))", color: "var(--c-h2, var(--text))", fontWeight: "600", lineHeight: "1.5" },
  { tag: t.heading3, fontSize: "calc(var(--pt) * var(--s-h3, 12))", color: "var(--c-h3, var(--text))", fontWeight: "600" },
  { tag: t.heading, color: "var(--text)", fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.quote, color: "var(--muted)" },
  { tag: t.monospace, fontFamily: "var(--mono)", fontSize: "0.88em" },
  { tag: [t.link, t.url], color: "var(--c-a, var(--accent))" },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: "var(--faint)" },
]);

/** 選單作用的對象 */
export type Target = {
  kind: Kind;
  /** 目前的標題層級，0 是內文；null 代表這裡不能改（表格、程式碼） */
  level: number | null;
  look: Look;
  /** 只有這一處和同類的不一樣 */
  own: boolean;
};

const imagesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/** 行首 # 之後，文字開始的位置；不是標題則為 null */
function headingStart(state: EditorState, pos: number): number | null {
  const line = state.doc.lineAt(pos);
  const m = /^#{1,6}(?:[ \t]|$)/.exec(line.text);
  return m && syntaxTree(state).resolveInner(line.from, 1).name !== "CodeText" ? line.from + m[0].length : null;
}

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
        inks,
        related,
        titled,
        // 游標不停在看不見的 # 前面
        EditorState.transactionFilter.of((tr) => {
          if (!tr.selection || tr.docChanged || !tr.newSelection.main.empty) return tr;
          const { head } = tr.newSelection.main;
          const start = headingStart(tr.startState, head);
          return start !== null && head < start ? [tr, { selection: { anchor: start }, sequential: true }] : tr;
        }),
        Prec.high(
          keymap.of([
            { key: "ArrowLeft", run: () => this.atHeading((at) => at > 0 && { selection: { anchor: at - 1 } }) },
            { key: "Enter", run: () => this.atHeading((at) => ({ changes: { from: at, insert: "\n" } })) },
            { key: "Backspace", run: () => this.atHeading((at, start) => ({ changes: { from: at, to: start } })) },
            ...[0, 1, 2, 3].map((n) => ({ key: `Mod-${n}`, run: () => (this.setLevel(n), true) })),
          ]),
        ),
        livePreview(() => this.hooks.asset, this.hooks.open),
        dropCursor(),
        EditorView.domEventHandlers({
          paste: (e, view) => this.paste(e, view),
          dragover: (e) => !!e.dataTransfer?.types.includes("Files") && (e.preventDefault(), true),
          drop: (e, view) => {
            const files = imagesIn(e.dataTransfer);
            if (!files.length) return false;
            e.preventDefault();
            void this.addImages(files, view.state.doc.lineAt(view.posAtCoords({ x: e.clientX, y: e.clientY }, false)).number);
            return true;
          },
          contextmenu: (e, view) => {
            if (!this.hooks.menu) return false;
            e.preventDefault();
            const at = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
            const { main } = view.state.selection;
            if (main.empty || at < main.from || at > main.to) view.dispatch({ selection: { anchor: at } });
            view.focus();
            this.hooks.menu(e.clientX, e.clientY);
            return true;
          },
          mousedown: (e, view) => {
            const el = (e.target as Element).closest?.(".cm-level");
            if (!el || e.button !== 0) return false;
            e.preventDefault();
            view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(el)).to } });
            view.focus();
            const box = el.getBoundingClientRect();
            this.hooks.menu?.(box.left, box.bottom + 4);
            return true;
          },
        }),
        EditorView.contentAttributes.of({ "aria-label": "正文", spellcheck: "false" }),
        placeholder("開始寫"),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromDisk))) this.hooks.edited();
          if (u.transactions.some((tr) => !tr.annotation(fromDisk) && tr.effects.some((e) => e.is(setInks)))) this.hooks.inked?.();
          // 表格是整塊的，不是一行一行，底色另外加
          for (const el of u.view.contentDOM.querySelectorAll(".cm-table")) {
            const { list, hot } = u.state.field(related);
            const at = u.view.posAtDOM(el);
            const p = list.find((p) => p.from <= at && at <= p.to && !(p.same && p.id !== hot));
            const end = u.view.lineBlockAt(at).to;
            for (const [c, on] of [["related", !!p], ["hot", !!p && p.id === hot], ["first", !!p && p.from >= at], ["last", !!p && p.to <= end]] as const) el.classList.toggle(c, on);
          }
          if (u.geometryChanged) this.layouts.forEach((f) => f());
          if (u.docChanged || u.selectionSet) this.watchers.forEach((f) => f(u.docChanged));
        }),
      ],
    });
  }

  /** 游標正好在標題文字的開頭時才處理 */
  private atHeading(make: (lineStart: number, start: number) => Parameters<EditorView["dispatch"]>[0] | false) {
    const { state } = this.view;
    const { main } = state.selection;
    if (!main.empty || headingStart(state, main.head) !== main.head) return false;
    const spec = make(state.doc.lineAt(main.head).from, main.head);
    if (spec) this.view.dispatch(spec, { scrollIntoView: true, userEvent: "input" });
    return !!spec;
  }

  private paste(e: ClipboardEvent, view: EditorView) {
    const files = imagesIn(e.clipboardData);
    if (!files.length || e.clipboardData?.types.includes("text/plain")) return false;
    e.preventDefault();
    void this.addImages(files, view.state.doc.lineAt(view.state.selection.main.head).number);
    return true;
  }

  private async addImages(files: File[], line: number) {
    const paths: string[] = [];
    for (const f of files) {
      const path = await this.hooks.paste(f);
      if (path) paths.push(path);
    }
    this.addPictures(paths, line);
  }

  /** 圖片自成一段，放在這一行後面 */
  addPictures(paths: string[], line = this.line()) {
    if (paths.length) this.insert(Math.min(line, this.view.state.doc.lines), paths.map((p) => `![](${p})`).join("\n\n"));
  }

  // ── 文字的樣子 ──

  /** 選取的字；沒有選取時是游標所在的連結，或整段 */
  private range(): { from: number; to: number; link: boolean } {
    const { state } = this.view;
    const { from, to, empty } = state.selection.main;
    if (!empty) return { from, to, link: false };
    for (const side of [1, -1] as const)
      for (let n = syntaxTree(state).resolveInner(from, side); n.parent; n = n.parent)
        if (n.name === "Link") return { from: n.from, to: n.to, link: true };
    const line = state.doc.lineAt(from);
    return { from: line.from, to: line.to, link: false };
  }

  target(): Target {
    const { state } = this.view;
    const { from, to, link } = this.range();
    const { spans, kinds } = state.field(inks);
    let level: number | null = 0;
    // 從行尾往回看，行首可能是表格外的空白
    for (let n = syntaxTree(state).resolveInner(state.doc.lineAt(from).to, -1); n.parent; n = n.parent) {
      const m = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
      if (m) level = Number(m[1]);
      if (n.name === "Table" || n.name === "FencedCode") level = null;
    }
    const kind: Kind = link ? "a" : level ? (`h${level}` as Kind) : "p";
    const [first] = textRanges(state.doc.toString(), from, to);
    const mine = first && spans.find((s) => s.from <= first[0] && s.to > first[0]);
    return {
      kind,
      level,
      look: { size: mine?.size ?? kinds[kind]?.size ?? (kind === "a" ? undefined : SIZE[kind]), color: mine?.color ?? kinds[kind]?.color },
      own: !!mine,
    };
  }

  /** again：連續調整同一個值（拖動取色器）時只算一步撤銷 */
  setLook(patch: Look, again = false) {
    const { state } = this.view;
    const { from, to } = this.range();
    let { spans, kinds } = state.field(inks);
    const { kind, own } = this.target();
    const reset = "color" in patch && !patch.color;
    if (reset && !own && kinds[kind]?.color) kinds = { ...kinds, [kind]: { ...kinds[kind], color: undefined } };
    for (const r of textRanges(state.doc.toString(), from, to)) spans = spread(spans, r, patch);
    this.view.dispatch({ effects: setInks.of({ spans, kinds }), annotations: again ? Transaction.addToHistory.of(false) : [] });
  }

  /** 這一處的樣子推廣到所有同類的文字 */
  spreadLook() {
    const { state } = this.view;
    const { from, to } = this.range();
    let { spans, kinds } = state.field(inks);
    const { kind, look } = this.target();
    for (const r of textRanges(state.doc.toString(), from, to)) spans = spread(spans, r, { color: undefined, size: undefined });
    this.view.dispatch({ effects: setInks.of({ spans, kinds: { ...kinds, [kind]: kind === "a" ? { color: look.color } : look } }) });
  }

  /** 選取的每一行改為某一級標題；0 是內文 */
  setLevel(level: number) {
    const { state } = this.view;
    if (this.target().level === null) return;
    const { main } = state.selection;
    const changes = [];
    for (let n = state.doc.lineAt(main.from).number; n <= state.doc.lineAt(main.to).number; n++) {
      const line = state.doc.line(n);
      if (!line.text.trim() && !main.empty) continue;
      const old = (level ? /^\s*(?:(?:>|[-*+]|\d+[.)]|#{1,6})(?:\s+|$))*(?:\[[ xX]\]\s+)?/ : /^(?: {0,3}#{1,6}(?:\s+|$))?/).exec(line.text)![0];
      changes.push({ from: line.from, to: line.from + old.length, insert: level ? "#".repeat(level) + " " : "" });
      // 以底線標示的標題：底線不再需要
      const next = n < state.doc.lines ? state.doc.line(n + 1) : null;
      if (next && /^\s*(=+|-+)\s*$/.test(next.text) && syntaxTree(state).resolveInner(line.from, 1).name.startsWith("Setext"))
        changes.push({ from: line.to, to: next.to });
    }
    const set = state.changes(changes);
    this.view.dispatch({ changes: set, selection: state.selection.map(set, 1), userEvent: "input" });
    this.view.focus();
  }

  selected() {
    const { from, to } = this.view.state.selection.main;
    return this.view.state.sliceDoc(from, to);
  }

  /** 取代選取的文字，和打字一樣 */
  type(text: string) {
    this.view.dispatch(this.view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
    this.view.focus();
  }

  style(): Style {
    return styleOf(this.view.state);
  }

  /** 文件裡用過的顏色 */
  colors() {
    const { spans, kinds } = this.view.state.field(inks);
    return [...new Set([...spans, ...Object.values(kinds)].flatMap((l) => l.color ?? []))];
  }

  /** 從檔案載入；不進撤銷歷史 */
  setStyle({ kinds, marks }: Style) {
    const { spans, lost } = toSpans(this.text(), marks);
    this.view.dispatch({ effects: setInks.of({ spans, kinds, lost }), annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)] });
  }

  /** 接著寫的地方 */
  toEnd() {
    const end = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: end }, effects: EditorView.scrollIntoView(end, { y: "center" }) });
    this.focus();
  }
  focus() {
    this.view.focus();
  }

  goToLine(line: number) {
    const at = this.view.state.doc.line(Math.min(line, this.view.state.doc.lines)).from;
    this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 48 }) });
    this.view.focus();
  }

  /** 在這一段後面放一個空的表格，游標在第一格 */
  addTable() {
    const row = "|  |  |  |";
    const from = this.view.state.doc.line(this.here()).to;
    this.insert(this.here(), [row, "| --- | --- | --- |", row, row].join("\n"));
    requestAnimationFrame(() => {
      const all = [...this.view.contentDOM.querySelectorAll<HTMLElement>(".cm-table")];
      all.find((e) => this.view.posAtDOM(e) >= from)?.querySelector<HTMLElement>("th")?.focus();
    });
  }

  /** 某個位置所在的整段；空行就是那一行自己 */
  private blockAt(pos: number) {
    const { doc } = this.view.state;
    const line = doc.lineAt(pos);
    if (!line.text.trim()) return { from: line.from, to: line.to, empty: true };
    const tree = syntaxTree(this.view.state);
    let n = tree.resolve(line.from + line.text.search(/\S/), 1);
    if (n === tree.topNode) return { from: line.from, to: line.to, empty: false };
    while (n.parent && n.parent.parent) n = n.parent;
    return { from: n.from, to: n.to, empty: false };
  }

  /** 游標所在那一段的最後一行 */
  here() {
    const { doc, selection } = this.view.state;
    return doc.lineAt(this.blockAt(selection.main.head).to).number;
  }

  /** 拖到視窗的 y 時會放在哪一行後面，以及那個空隙在畫面上的位置 */
  gap(y: number) {
    const { doc } = this.view.state;
    const top = this.view.documentTop;
    const b = this.blockAt(this.view.lineBlockAtHeight(y - top).from);
    const [up, down] = [top + this.view.lineBlockAt(b.from).top, top + this.view.lineBlockAt(b.to).bottom];
    const box = this.view.contentDOM.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(this.view.contentDOM).paddingLeft) || 0;
    const place = { left: box.left + pad, width: box.width - pad * 2 };
    if (b.empty) return { ...place, line: doc.lineAt(b.to).number, y: (up + down) / 2 };
    return y > (up + down) / 2 ? { ...place, line: doc.lineAt(b.to).number, y: down } : { ...place, line: doc.lineAt(b.from).number - 1, y: up };
  }

  /** 不在畫面裡才捲過去；游標與焦點都不動 */
  show(line: number) {
    const { doc } = this.view.state;
    const at = doc.line(Math.min(line, doc.lines)).from;
    const [area, box] = [this.scroller.getBoundingClientRect(), this.span(line, line)];
    if (box.top < area.top + 8 || box.bottom > area.bottom - 8) this.view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "center" }) });
  }

  /** 選取的字落在哪幾行；沒有選取時是 null */
  chosen(): [number, number] | null {
    const { doc, selection } = this.view.state;
    const { from, to, empty } = selection.main;
    if (empty) return null;
    const [a, b] = [doc.lineAt(from), doc.lineAt(to)];
    return [a.number, b.number > a.number && to === b.from ? b.number - 1 : b.number];
  }
  unchoose() {
    this.view.dispatch({ selection: { anchor: this.view.state.selection.main.head } });
  }

  /** 幾行文字在視窗裡的上下緣 */
  span(from: number, to: number) {
    const { doc } = this.view.state;
    const y = this.scroller.getBoundingClientRect().top - this.scroller.scrollTop + this.view.documentPadding.top;
    const at = (n: number) => this.view.lineBlockAt(doc.line(Math.min(n, doc.lines)).from);
    return { top: y + at(from).top, bottom: y + at(to).bottom };
  }

  /** 還要捲多少，這幾行才會和視窗的 y 對齊（以中線對中線）；太高的一段看得到開頭 */
  away(from: number, to: number, y: number) {
    const [area, box] = [this.scroller.getBoundingClientRect(), this.span(from, to)];
    const top = Math.max(y - (box.bottom - box.top) / 2, area.top + 24);
    return box.top - top;
  }

  /** 以另一段取代這幾行；空字串就是整段拿掉。和打字一樣可以撤銷 */
  swap(start: number, end: number, text: string) {
    const { doc } = this.view.state;
    const from = doc.line(start).from;
    let to = doc.line(end).to;
    if (!text) for (let n = end + 1; n <= doc.lines && (to = doc.line(n).from) && !doc.line(n).text.trim(); n++) to = doc.line(n).to;
    this.view.dispatch({ changes: { from, to, insert: text }, userEvent: "input.paste" });
  }

  /** 改文檔的名字，也就是開頭的大標題 */
  rename(name: string) {
    this.view.dispatch({ changes: rename(this.view.state, name), userEvent: "input.name" });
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
    // 底色由瀏覽器對齊到整個像素，連接也要，接縫才不會差一格
    const whole = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
    const right = whole(contentDOM.getBoundingClientRect().right - parseFloat(getComputedStyle(contentDOM).paddingRight));
    return this.view.state.field(related).list.map((p) => ({
      ...p,
      top: whole(y + this.view.lineBlockAt(p.from).top),
      bottom: whole(y + this.view.lineBlockAt(p.to).bottom),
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
    const placed = list.map(({ id, start, end, differs, key }) => {
      const from = doc.line(start).from;
      return { id, from, to: doc.line(end).to, same: !differs, key, differs: (differs ?? []).map(([a, b]) => ({ from: from + a, to: from + b })) };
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
        ? [bodyStart(this.view.state), `${text}\n\n`]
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
