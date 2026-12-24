import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { forceParsing, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Asset } from "../shared/render";
import { toggle } from "./format";
import { undoSteps } from "../shared/writing";
import { inks } from "./inks";
import { livePreview } from "./live";
import { focusCell } from "./table";

export type Spot = number | { row: number; col: number; at: number };

export type Options = {
  text: string;
  /** 游標在原文的哪裡；表格是哪一格的第幾個字 */
  at: Spot;
  label: string;
  hint: string;
  asset: () => Asset;
  open: (href: string) => void;
  changed: (text: string) => void;
  /** 寫完了 */
  done: (text: string, how: "key" | "away") => void;
  /** 一個字都沒改就按 ⌘Z：收回的是上一步 */
  back: () => void;
  /** ⌥↑ ⌥↓；回傳有沒有搬 */
  move: (up: boolean, caret: number) => boolean;
};

/** 和投影片上的樣子一樣 */
const look = HighlightStyle.define([
  { tag: t.strong, fontWeight: "650" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
]);

const mark = (m: "**" | "*") => (view: EditorView) => {
  const spec = toggle(view.state, m);
  if (spec) view.dispatch(spec, { userEvent: "input.format" });
  return true;
};

/** 投影片上改一塊字用的小編輯器：和正文同一套，但符號永遠不現出來，表格直接改格子 */
export function field(parent: HTMLElement, { text, at, label, hint, asset, open, changed, done, back, move }: Options): () => void {
  let over = false;
  const now = () => view.state.doc.toString();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      selection: { anchor: typeof at === "number" ? Math.min(at, text.length) : 0 },
      extensions: [
        history({ minDepth: undoSteps() }),
        inks,
        Prec.highest(
          keymap.of([
            { key: "Mod-b", run: mark("**") },
            { key: "Mod-i", run: mark("*") },
            // Markdown 的換行，看不見的兩個空格
            { key: "Shift-Enter", run: (v) => (v.dispatch(v.state.replaceSelection(/^```/.test(now()) ? "\n" : "  \n"), { userEvent: "input" }), true) },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(look),
        EditorView.lineWrapping,
        livePreview(asset, open, true),
        placeholder(hint),
        EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": label }),
        EditorView.updateListener.of((u) => u.docChanged && !over && changed(now())),
      ],
    }),
  });
  const end = (how: "key" | "away") => {
    if (over) return;
    over = true;
    // 正在寫的那一格先收進來
    if (how === "key") (document.activeElement as HTMLElement | null)?.blur?.();
    done(now(), how);
  };
  // 比表格和編輯器自己的按鍵先看到
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const td = (e.target as Element).closest("td, th");
    const take = () => (e.preventDefault(), e.stopPropagation());
    if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && now() === text) {
      take();
      over = true;
      back();
    } else if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey && !td)) (take(), end("key"));
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      take();
      if (move(e.key === "ArrowUp", view.state.selection.main.head)) over = true;
    } // 這一塊只有表格，走到底就停住，不在下面多出空行
    else if (td && e.key === "ArrowDown" && td.parentElement === [...td.closest("table")!.rows].at(-1)) take();
  };
  const away = (e: FocusEvent) => {
    const to = e.relatedTarget as Element | null;
    if (to && parent.contains(to)) return;
    // 打開設置、表格的選單只是暫停
    const leave = () => !document.querySelector("dialog.settings[open], .table-menu") && end("away");
    // 加一行時整張表格會重畫，焦點馬上回來
    if ((e.target as Element).closest(".cm-table")) setTimeout(() => parent.contains(document.activeElement) || leave());
    else leave();
  };
  parent.addEventListener("keydown", key, true);
  parent.addEventListener("focusout", away);
  // 字很短，現在就解析完，第一眼就沒有符號
  forceParsing(view, text.length, 200);
  if (typeof at === "number" || !focusCell(view, 0, at.row, at.col, at.at)) view.focus();
  return () => {
    over = true;
    parent.removeEventListener("keydown", key, true);
    parent.removeEventListener("focusout", away);
    view.destroy();
  };
}
