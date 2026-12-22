import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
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
        livePreview(() => this.hooks.asset, this.hooks.open),
        EditorView.domEventHandlers({ paste: (e, view) => this.paste(e, view) }),
        EditorView.contentAttributes.of({ "aria-label": "正文", spellcheck: "false" }),
        placeholder("開始寫作，內容會存成這個資料夾裡的 main.md"),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromDisk))) this.hooks.edited();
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
