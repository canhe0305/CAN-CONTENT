import { defaultKeymap, history, historyKeymap, indentWithTab, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { closeSearchPanel, getSearchQuery, openSearchPanel, search, searchKeymap, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, Prec, StateEffect, StateField, Transaction, type Range, type TransactionSpec } from "@codemirror/state";
import { Decoration, drawSelection, dropCursor, EditorView, keymap, placeholder, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { SIZE, type Kind, type Look, type Style } from "../shared/ink";
import { fromDisk, inks, setInks, spread, styleOf, textRanges, toSpans } from "./inks";
import { asked, setAsked, whole, type Aim } from "./aim";
import { assetsChanged, livePreview } from "./live";
import type { Asset } from "../shared/render";
import { edits } from "../shared/edits";
import { join, link, newLine, newParagraph, place, toggle } from "./format";
import { pasted } from "../shared/paste";
import { bodyStart, rename, titled } from "./titled";
import { MARK } from "../shared/today";
import { onLanguage, say } from "../shared/language";
import { onWriting, undoSteps } from "../shared/writing";
import { label } from "./table";
import { Tidy } from "./tidy";

/** 離開時的游標與捲動位置 */
export type Place = { text: string; selection: EditorState["selection"]; scroll: ReturnType<EditorView["scrollSnapshot"]> };

export type EditorHooks = {
  edited: () => void;
  asset: Asset;
  open: (href: string) => void;
  /** 圖片存進 _assets 後回傳相對路徑 */
  paste: (image: File) => Promise<string | null>;
  /** 貼上的內容裡有圖片拿不到 */
  lost?: () => void;
  /** 顏色或字號改了 */
  inked?: () => void;
  /** 在游標處打開文字選單 */
  menu?: (x: number, y: number) => void;
  /** Markdown 的符號永遠不現出來，游標走進去也一樣 */
  still?: boolean;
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

/** 一整段，和它在視窗裡的位置；日期代表的是那一天 */
export type Piece = { text: string; left: number; top: number };

/** Daily 內文裡的日期只是小字 */
const dates = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.find(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.find(u.view);
    }
    find({ state, visibleRanges }: EditorView) {
      const out: Range<Decoration>[] = [];
      for (const { from, to } of visibleRanges)
        for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
          const line = state.doc.line(n);
          if (MARK.test(line.text)) out.push(Decoration.line({ class: "cm-date" }).range(line.from));
        }
      return Decoration.set(out, true);
    }
  },
  { decorations: (v) => v.decorations },
);

const imagesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/** 編輯器裡會說的話，換語言時只換這一塊，游標、撤銷與捲動都不動 */
const words = new Compartment();
const past = new Compartment();
const spoken = () => [
  EditorState.phrases.of({ Find: say.find, Replace: say.replace, next: "↓", previous: "↑", all: say.selectAll, replace: say.replace, "replace all": say.replaceAll, close: say.close }),
  EditorView.contentAttributes.of({ "aria-label": say.text }),
  placeholder(say.startWriting),
];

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
  private landing: Place | "top" | null = null;
  /** 游標那一排離它那一段的上緣多遠 */
  private row = 0;
  private pins = new Set<{ at: number }>();
  private unhear: () => void;
  private tidying: Tidy | null = null;
  private watchers = new Set<(edited: boolean) => void>();

  constructor(
    parent: HTMLElement,
    private hooks: EditorHooks,
  ) {
    this.view = new EditorView({ parent, state: this.state("") });
    const unspoken = onLanguage(() => this.respeak());
    // 換了次數，已經寫的步驟都還在
    const unkept = onWriting(() => this.view.dispatch({ effects: past.reconfigure(history({ minDepth: undoSteps() })) }));
    addEventListener("resize", this.still);
    this.unhear = () => (unspoken(), unkept(), removeEventListener("resize", this.still));
  }

  /** 換一種話說。尋找欄的字是打開時寫下的，所以重開一次 */
  private respeak() {
    const { view } = this;
    const was = document.activeElement as HTMLElement | null;
    const finding = searchPanelOpen(view.state) ? getSearchQuery(view.state) : null;
    const seat = was?.closest(".cm-search") && view.dom.contains(was) ? was.getAttribute("name") : null;
    const seen = view.scrollSnapshot();
    if (finding) closeSearchPanel(view);
    view.dispatch({ effects: words.reconfigure(spoken()) });
    if (finding) {
      openSearchPanel(view);
      view.dispatch({ effects: setSearchQuery.of(finding) });
      const back = seat ? view.dom.querySelector<HTMLElement>(`.cm-search [name="${seat}"]`) : was;
      if (back && back !== document.body) back.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    view.dispatch({ effects: seen });
    label(view.dom);
    for (const el of view.dom.querySelectorAll(".cm-level")) el.setAttribute("aria-label", say.heading(Number(el.textContent!.slice(1))));
  }

  private state(doc: string) {
    return EditorState.create({
      doc,
      extensions: [
        past.of(history({ minDepth: undoSteps() })),
        drawSelection(),
        search({ top: true }),
        words.of(spoken()),
        // ⌘D 是到 Daily
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap.filter((k) => k.key !== "Mod-d"), indentWithTab]),
        markdown({ base: markdownLanguage, pasteURLAsLink: false }),
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        inks,
        related,
        titled,
        dates,
        asked,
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
            { key: "Enter", run: newParagraph },
            { key: "Shift-Enter", run: newLine },
            { key: "Backspace", run: join(-1) },
            { key: "Delete", run: join(1) },
            { key: "Mod-b", run: () => this.mark("**") },
            { key: "Mod-i", run: () => this.mark("*") },
            { key: "Mod-k", run: () => this.act(link(this.view.state)) },
            // 整理到一半就按 ⌘Z：停下來，連同已經整理的一起收回
            { key: "Mod-z", run: () => (this.tidying?.working && this.tidying.end(), false) },
            ...[0, 1, 2, 3].map((n) => ({ key: `Mod-${n}`, run: () => (this.setLevel(n), true) })),
          ]),
        ),
        livePreview(() => this.hooks.asset, this.hooks.open, this.hooks.still),
        dropCursor(),
        EditorView.domEventHandlers({
          // 最後一塊是表格時，後面沒有能放游標的地方：要打字才補一行，只看不會動到檔案
          keydown: (e, view) => {
            if (e.metaKey || e.ctrlKey || e.altKey || (e.key.length !== 1 && e.keyCode !== 229 && e.key !== "Enter") || (e.target as Element).closest?.(".cm-table")) return false;
            const { doc, selection } = view.state;
            const last = doc.line(doc.lines);
            if (!last.text.trim() || !selection.main.empty || selection.main.head < last.from) return false;
            let n = syntaxTree(view.state).resolveInner(last.to, -1);
            while (n.parent && n.name !== "Table") n = n.parent;
            if (n.name !== "Table") return false;
            view.dispatch({ changes: { from: doc.length, insert: "\n\n" }, selection: { anchor: doc.length + 2 }, scrollIntoView: true, userEvent: "input" });
            return e.key === "Enter";
          },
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
        EditorView.contentAttributes.of({ spellcheck: "false" }),
        EditorView.updateListener.of((u) => {
          this.tidying?.heard(u);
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
          if (u.docChanged || u.selectionSet || u.geometryChanged)
            u.view.requestMeasure({
              key: this,
              read: (v) => {
                const { head } = v.state.selection.main;
                const at = v.coordsAtPos(head);
                if (at) this.row = at.top - v.documentTop - v.lineBlockAt(head).top;
              },
            });
          if (u.docChanged) this.pins.forEach((p) => (p.at = u.changes.mapPos(p.at, 1)));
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
    const data = e.clipboardData;
    if (!data || (e.target as Element).closest?.(".cm-table, .cm-search")) return false;
    const files = imagesIn(data);
    const [html, plain] = [data.getData("text/html"), data.getData("text/plain")];
    if (!plain && !html && !files.length) return false;
    e.preventDefault();
    if (files.length && !plain) void this.addImages(files, view.state.doc.lineAt(view.state.selection.main.head).number);
    else void this.take(html, plain);
    return true;
  }

  /** 收下複製來的內容。圖片要先存好，等的時候又寫了字就放在原來那一行後面，不蓋掉新寫的 */
  async take(html: string, plain: string) {
    const { state } = this.view;
    const { main } = state.selection;
    const chosen = state.sliceDoc(main.from, main.to);
    if (this.target().level === null) return this.type(plain);
    // 選著字貼網址：那些字變成連結
    if (/^https?:\/\/\S+$/i.test(plain.trim()) && chosen.trim() && !/[\n[\]]/.test(chosen)) return this.type(`[${chosen}](${plain.trim().replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
    const images: string[] = [];
    let lost = false;
    const image = (src: string, alt: string) => {
      if (/^data:image\//i.test(src)) return `\u0001${images.push(src) - 1}\u0001`;
      lost = true;
      return /^https?:/i.test(src) ? `[${alt.replace(/[[\]]/g, "").trim() || say.image}](${src.replace(/[ ()]/g, encodeURIComponent).replace(/\(/g, "%28").replace(/\)/g, "%29")})` : "";
    };
    let text = pasted(html, plain, image, state.doc.toString().trim() ? 2 : 1);
    const pin = this.pin(state.doc.lineAt(main.head).number);
    for (const [i, src] of images.entries()) {
      const path = await fetch(src).then((r) => r.blob()).then((b) => this.hooks.paste(new File([b], "image", { type: b.type }))).catch(() => null);
      lost ||= !path;
      text = text.replace(`\u0001${i}\u0001`, () => (path ? `![](${path})` : ""));
    }
    const line = pin.line();
    pin.free();
    if (lost) this.hooks.lost?.();
    if (!text.trim()) return void (plain && this.type(plain));
    if (this.view.state.doc !== state.doc) return void this.insert(line, text.trim());
    if (!/\n/.test(text) && !/^\s*(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||!\[)/.test(text)) return this.type(text);
    this.act(place(this.view.state, text.trim()), "input.paste");
  }

  /** 粗體或斜體 */
  mark(mark: "**" | "*") {
    return this.act(toggle(this.view.state, mark), "input.format");
  }
  private act(spec: TransactionSpec | null, userEvent = "input") {
    if (spec) this.view.dispatch(spec, { scrollIntoView: true, userEvent });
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
  toEnd(y: "center" | "end" = "center", focus = true) {
    this.landing = null;
    const end = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: end }, effects: EditorView.scrollIntoView(end, { y, yMargin: 24 }) });
    if (focus) this.focus();
  }
  /** 游標停在最後的空行，等著接著寫，而且看得到 */
  resting() {
    const { doc, selection } = this.view.state;
    const { scrollTop, clientHeight } = this.scroller;
    const end = this.view.lineBlockAt(doc.length);
    return selection.main.empty && !doc.sliceString(selection.main.head).trim() && !doc.lineAt(selection.main.head).text.trim() && end.top < scrollTop + clientHeight && end.bottom > scrollTop;
  }
  /** 後面已經沒有字了 */
  trailing() {
    const { doc, selection } = this.view.state;
    return selection.main.empty && !doc.sliceString(selection.main.head).trim();
  }
  /** 別處寫的併進來：不進撤銷，正等著接著寫的游標跟到最後 */
  absorb(next: string) {
    const resting = this.resting();
    this.replace(resting ? `${next.trimEnd()}\n\n` : next, false, true);
    if (resting) this.toEnd("end", false);
  }
  /** 記住一個地方，之後怎麼改都還是它；用完要放開 */
  pin(line: number) {
    const { doc } = this.view.state;
    const p = { at: line < 1 ? 0 : doc.line(Math.min(line, doc.lines)).to };
    this.pins.add(p);
    return { line: () => (line < 1 && !p.at ? 0 : this.view.state.doc.lineAt(p.at).number), free: () => void this.pins.delete(p) };
  }
  /** 貼上會取代選取的字 */
  cut() {
    const { main } = this.view.state.selection;
    if (!main.empty) this.view.dispatch({ changes: { from: main.from, to: main.to }, userEvent: "delete.cut" });
  }
  undo() {
    undo(this.view);
    this.focus();
  }

  /** 視窗的 y 指著的那一段；不給 y 就是游標那一段。選取了一部分就只拿那一部分 */
  piece(y?: number): Piece | null {
    const { state } = this.view;
    const { doc, selection } = state;
    const top = this.view.documentTop;
    const { from, to, empty } = selection.main;
    const at = y === undefined ? selection.main.head : this.view.lineBlockAtHeight(y - top).from;
    const b = this.blockAt(at);
    if (b.empty || b.to <= bodyStart(state)) return null;
    const box = this.view.contentDOM.getBoundingClientRect();
    const place = { left: box.left + (parseFloat(getComputedStyle(this.view.contentDOM).paddingLeft) || 0), top: top + this.view.lineBlockAt(b.from).top };
    if (!empty && from < b.to && to > b.from) return { ...place, text: state.sliceDoc(from, to).trim() };
    const line = doc.lineAt(b.from);
    if (!MARK.test(line.text)) return { ...place, text: state.sliceDoc(b.from, b.to).trim() };
    let n = line.number + 1;
    while (n <= doc.lines && !MARK.test(doc.line(n).text)) n++;
    const text = state.sliceDoc(line.to, n > doc.lines ? doc.length : doc.line(n).from).trim();
    return text ? { ...place, text } : null;
  }
  focus() {
    this.view.focus();
  }

  goToLine(line: number) {
    this.landing = null;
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
  boxes(margin = Infinity) {
    const { scrollDOM, contentDOM, documentPadding } = this.view;
    const area = scrollDOM.getBoundingClientRect();
    const y = area.top - scrollDOM.scrollTop + documentPadding.top;
    // 底色由瀏覽器對齊到整個像素，連接也要，接縫才不會差一格
    const whole = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
    const right = whole(contentDOM.getBoundingClientRect().right - parseFloat(getComputedStyle(contentDOM).paddingRight));
    return this.view.state.field(related).list.flatMap((p) => {
      const [top, bottom] = [y + this.view.lineBlockAt(p.from).top, y + this.view.lineBlockAt(p.to).bottom];
      return bottom < area.top - margin || top > area.bottom + margin ? [] : [{ ...p, top: whole(top), bottom: whole(bottom), right }];
    });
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

  /** 在某一行之後放進一段，前後各留一個空行；0 是開頭。和打字一樣可以撤銷。follow 時游標跟到它後面。回傳它在第幾行 */
  insert(line: number, text: string, follow = false) {
    const { doc } = this.view.state;
    const n = Math.min(line, doc.lines);
    const next = n < doc.lines && doc.line(n + 1).text.trim() ? "\n" : "";
    const [at, change] = !doc.toString().trim()
      ? [0, `${text}\n`]
      : n < 1
        ? [bodyStart(this.view.state), `${text}\n\n`]
        : [doc.line(n).to, `${doc.line(n).text.trim() ? "\n\n" : "\n"}${text}${next}`];
    const start = at + change.indexOf(text);
    this.view.dispatch({ changes: { from: at, insert: change }, selection: follow ? { anchor: start + text.length } : undefined, userEvent: "input.paste" });
    // 圖片和表格後面另起一段，接著打字才不會黏上去
    if (follow && /^\s*(!\[|\|)/.test(text.split("\n").at(-1)!)) {
      const to = start + text.length;
      const rest = this.view.state.sliceDoc(to, to + 2);
      this.view.dispatch({ changes: { from: to, insert: "\n".repeat(rest === "\n\n" ? 1 : 2) }, selection: { anchor: to + 2 }, userEvent: "input.paste" });
    }
    this.view.dispatch({ effects: EditorView.scrollIntoView(at + change.length, { y: "nearest", yMargin: 80 }) });
    return this.view.state.doc.lineAt(start).number;
  }

  /** 圖片檔案有變：重建裝飾以載入新版本，文件、游標與撤銷歷史都不動 */
  refresh() {
    this.view.dispatch({ effects: assetsChanged.of(null) });
  }

  text() {
    return this.view.state.doc.toString();
  }

  /** 換專案：全新文件與撤銷歷史。回到之前離開的地方，沒來過就從頭看 */
  reset(doc: string, place?: Place) {
    this.untidy();
    this.view.setState(this.state(doc));
    const back = place?.text === doc ? place : null;
    if (back) this.view.dispatch({ selection: back.selection });
    this.landing = back ?? "top";
  }
  /** 從首頁打開時編輯器還藏著，捲動要等它出現才算數 */
  arrive() {
    const to = this.landing;
    this.landing = null;
    if (to === "top") this.scroller.scrollTop = 0;
    else this.view.dispatch({ effects: to ? to.scroll : EditorView.scrollIntoView(this.view.state.selection.main.head, { y: "center" }) });
    this.focus();
  }
  /** 現在在哪裡 */
  place(): Place {
    return { text: this.text(), selection: this.view.state.selection, scroll: this.view.scrollSnapshot() };
  }

  private stilling = 0;
  /** 整片在動的時候游標跟著字走，不要自己慢慢滑過去 */
  private still = () => {
    const { dom } = this.view;
    dom.dataset.still = "";
    clearTimeout(this.stilling);
    this.stilling = window.setTimeout(() => delete dom.dataset.still, 200);
  };

  /** 寬度剛變：文字重新換行，但看著的那一行留在原來的高度。畫面更新前就要叫 */
  hold() {
    this.still();
    const { state, scrollDOM } = this.view;
    const [top, height] = [scrollDOM.scrollTop, scrollDOM.clientHeight];
    if (!height) return;
    // 這時編輯器記得的還是換行前的位置。直接問 `viewState`：問 `view` 會先把沒做完的量測做掉，舊的位置就對到新的排版上
    const { view } = this as unknown as { view: { measure(): void; viewState: { lineBlockAtHeight(height: number): { from: number } } } };
    const caret = this.view.lineBlockAt(state.selection.main.head);
    const row = caret.top + this.row - top;
    const seen = row > -20 && row < height;
    const at = seen ? caret.from : view.viewState.lineBlockAtHeight(top).from;
    const was = seen ? row : this.view.lineBlockAt(at).top - top;
    view.measure();
    if (top < 1 && !seen) return;
    // 剛畫出來的段落才知道真正多高，和原先估的不同就再對一次，直到不動
    for (let i = 0; i < 5; i++) {
      const now = seen ? this.view.coordsAtPos(state.selection.main.head) : null;
      const to = Math.max(0, (now ? now.top - this.view.documentTop : this.view.lineBlockAt(at).top) - was);
      if (Math.abs(scrollDOM.scrollTop - to) < 1) break;
      scrollDOM.scrollTop = to;
      view.measure();
    }
  }

  /** 正看著的那一行：游標在畫面裡就是游標，否則是畫面中間；還在開頭時是 null */
  watching() {
    const { doc, selection } = this.view.state;
    const { scrollTop, clientHeight } = this.scroller;
    if (scrollTop < 8) return null;
    const caret = this.view.lineBlockAt(selection.main.head);
    const at = caret.bottom > scrollTop && caret.top < scrollTop + clientHeight ? caret : this.view.lineBlockAtHeight(scrollTop + clientHeight / 2);
    return doc.lineAt(at.from).number;
  }

  /** 只替換真正變動的區間，游標、選區與捲動位置因此保持不動。byUser 的改動會觸發儲存。 */
  /** quiet：別處寫的，⌘Z 不會把它收走 */
  replace(next: string, byUser = false, quiet = false) {
    const now = this.text();
    if (now === next) return;
    this.view.dispatch({
      changes: edits(now, next),
      annotations: [...(byUser ? [] : [fromDisk.of(true)]), ...(quiet ? [Transaction.addToHistory.of(false)] : [])],
    });
  }

  /**
   * 現在說的是哪裡：選取的字，或游標所在的那一段，並且選起來讓人看得見。
   * 停在空行就是要在那裡寫；after 是寫在這一段後面。只有名字時沒有地方可以改
   */
  aim(after = false): Aim | null {
    const { state } = this.view;
    const { from, to, head, empty } = state.selection.main;
    const b = this.blockAt(head);
    if (!empty && !after) {
      const w = whole(state, from, to);
      if (w) return w;
    }
    const start = bodyStart(state);
    if (b.empty || b.to <= start) {
      const line = state.doc.lineAt(Math.max(head, start));
      return line.text.trim() ? { from: state.doc.length, to: state.doc.length } : { from: line.from, to: line.from };
    }
    if (after) return { from: b.to, to: b.to };
    const w = whole(state, b.from, b.to);
    if (w) this.view.dispatch({ selection: { anchor: w.from, head: w.to } });
    return w;
  }
  /** 一段字在視窗裡的位置 */
  boxOf({ from, to }: Aim) {
    const [a, b] = [this.view.coordsAtPos(from, 1), this.view.coordsAtPos(to, -1)];
    const box = this.view.contentDOM.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(this.view.contentDOM).paddingLeft) || 0;
    return { left: box.left + pad, width: box.width - pad * 2, top: a?.top ?? null, bottom: b?.bottom ?? null, end: b?.right ?? null };
  }
  /** 正在請人改的那一段；沒有就是 null */
  asked(at: Aim | null, busy = false) {
    this.view.dispatch({ effects: setAsked.of(at && { ...at, busy }) });
  }
  /** 它現在在哪裡：前後加了字也跟著走。整段刪掉或換了文件就是 null */
  askedAt(): Aim | null {
    const it = this.view.state.field(asked).iter();
    return it.value ? { from: it.from, to: it.to } : null;
  }
  slice({ from, to }: Aim) {
    return this.view.state.sliceDoc(from, to);
  }
  /** 游標在哪裡；選取著的時候是 null */
  caret() {
    const { main } = this.view.state.selection;
    return main.empty ? main.head : null;
  }
  putCaret(at: number) {
    this.view.dispatch({ selection: { anchor: Math.min(at, this.view.state.doc.length) } });
  }

  /** 開始整理；同時只有一個 */
  tidy(): Tidy {
    this.untidy();
    return (this.tidying = new Tidy(this.view));
  }
  untidy() {
    this.tidying?.end();
    this.tidying = null;
  }

  destroy() {
    this.unhear();
    clearTimeout(this.stilling);
    this.view.destroy();
  }
}
