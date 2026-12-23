import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useReducer, useRef, useState, type RefObject } from "react";
import { api, assetUrl } from "../shared/api";
import { takeProblem } from "../shared/dock";
import { Editor, type Piece } from "../editor/editor";
import { read, take, type Grabbed } from "./grab";
import { answerSave, journal } from "./journal";
import { say, useLanguage } from "../shared/language";

export type PadHandle = { focus: () => void; /** 接在最後寫 */ end: () => void };
type Props = {
  ref?: RefObject<PadHandle | null>;
  /** 滑鼠指著哪一段；離開或捲動時是 null */
  hover?: (p: Piece | null) => void;
  /** ⌘Enter：把這一段交出去 */
  give?: (p: Piece) => void;
  escape: () => void;
};

/** Daily 這張紙：一份一直往下接的文件，點哪裡寫哪裡，隨手就存。右欄、小紙與 ⌥D 都是它 */
export function Pad({ ref, hover, give, escape }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const landing = useRef<HTMLDivElement>(null);
  const speaking = useLanguage();
  const [problem, setProblem] = useState("");
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const pad = useRef<Editor>(null!);
  const latest = useRef({ escape, give });
  latest.current = { escape, give };
  /** 有沒有又動過筆 */
  const wrote = useRef(0);

  useEffect(() => {
    const editor = (pad.current = new Editor(host.current!, {
      still: true,
      edited: () => (wrote.current++, journal.edited()),
      asset: (href) => assetUrl(`~daily/${href.replace(/^\.\//, "")}`, () => 0),
      open: (href) => void (!href.startsWith("#") && api.openLink(href).catch((e) => setProblem(String(e)))),
      paste: async (image) => api.dailyImage(new Uint8Array(await image.arrayBuffer())).catch((e) => (setProblem(String(e)), null)),
    }));
    journal.attach(editor);
    const off = journal.watch(redraw);
    const refresh = () => {
      const said = takeProblem();
      if (said) setProblem(said);
      journal.refresh().catch((e) => setProblem(String(e)));
    };
    refresh();
    const focus = () => {
      refresh();
      // ⌥D 的紙每次打開都接在最後
      if (getCurrentWindow().label === "note") editor.toEnd("end");
    };
    const blur = () => void journal.flush();
    addEventListener("focus", focus);
    addEventListener("blur", blur);
    if (ref) ref.current = { focus: () => editor.focus(), end: () => (refresh(), editor.toEnd("end")) };
    editor.focus();
    return () => {
      removeEventListener("focus", focus);
      removeEventListener("blur", blur);
      off();
      if (ref) ref.current = null;
      journal.detach(editor);
      pad.current = null!;
      editor.destroy();
    };
  }, []);
  // 換了語言，還沒寫東西的那個日期也跟著換
  const spoken = useRef(speaking);
  useEffect(() => {
    if (spoken.current === speaking) return;
    spoken.current = speaking;
    void journal.refresh().catch((e) => setProblem(String(e)));
  }, [speaking]);
  // 說完就收起來；存不進去的會一直說到存好
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(""), 6000);
    return () => clearTimeout(timer);
  }, [problem]);

  const mark = (y: number | null) => {
    const el = landing.current;
    if (!el) return null;
    el.hidden = y === null;
    if (y === null) return null;
    const at = pad.current.gap(y);
    Object.assign(el.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${at.y}px` });
    return at.line;
  };
  /** 一件一件來，連續丟好幾樣也照順序 */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const catchIt = (g: Grabbed, line: number | null) => {
    const editor = pad.current;
    setProblem("");
    const place = editor.pin(line ?? editor.here());
    const then = wrote.current;
    const el = landing.current!;
    if (line !== null) el.dataset.busy = "";
    queue.current = queue.current
      .then(() => take(g))
      .then((got) => {
        if (got.problems.length) setProblem(got.problems.join("　"));
        if (!got.text) return;
        // 下載好之前就關掉了：還是收下
        if (pad.current !== editor) return journal.append(got.text);
        // 等的時候又在寫，就不搶游標
        const still = wrote.current === then;
        // 內容真的到了，才取代選取的字
        if (line === null && still) editor.cut();
        if (line === null && still && !/\n|^\s*([#>|]|[-*+] |\d+[.)] |```|!\[)/.test(got.text)) editor.type(got.text);
        else editor.insert(place.line(), got.text, still);
      })
      .catch((e) => setProblem(String(e)))
      .finally(() => (place.free(), delete el.dataset.busy, mark(null)));
  };
  /** 在這張紙裡面自己拖文字，交給編輯器 */
  const own = useRef(false);
  const mine = (e: React.DragEvent) => own.current || (e.target as Element).closest(".cm-search");

  return (
    <div
      className="pad"
      onDragStartCapture={() => (own.current = true)}
      onDragEndCapture={() => (own.current = false)}
      onDragOverCapture={(e) => {
        if (mine(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        mark(e.clientY);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && mark(null)}
      onDropCapture={(e) => {
        if (mine(e)) return void (own.current = false);
        e.preventDefault();
        e.stopPropagation();
        catchIt(read(e.dataTransfer, true), mark(e.clientY));
      }}
      onPasteCapture={(e) => {
        const c = e.clipboardData;
        // 純文字、表格的一格與尋找欄照平常貼上
        if ((e.target as Element).closest(".cm-search, .cm-table") || (!c.files.length && !c.types.includes("text/html") && c.types.includes("text/plain"))) return;
        e.preventDefault();
        e.stopPropagation();
        catchIt(read(c, false), null);
      }}
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.target as Element).closest(".cm-search")) return;
        if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && journal.fresh) return (e.preventDefault(), e.stopPropagation(), void journal.restore());
        const p = e.key === "Enter" && (e.metaKey || e.ctrlKey) && latest.current.give ? pad.current.piece() : null;
        if (p) (e.preventDefault(), e.stopPropagation(), latest.current.give!(p));
        if (e.key === "Escape" && !host.current!.querySelector(".cm-search")) (e.preventDefault(), e.stopPropagation(), latest.current.escape());
      }}
      onMouseMove={(e) => hover && !e.buttons && hover(pad.current.piece(e.clientY))}
      onMouseLeave={(e) => !(e.relatedTarget as Element | null)?.closest?.(".take") && hover?.(null)}
      onScrollCapture={() => hover?.(null)}
    >
      <div className="sheet-host" ref={host} />
      {(journal.error || problem) && <p role="status">{journal.error ? say.saveFailed(journal.error) : problem}</p>}
      <div className="landing" ref={landing} hidden />
    </div>
  );
}

/** ⌥D 打開的那張紙 */
export function Note() {
  useEffect(() => {
    const off = answerSave();
    return () => void off.then((f) => f());
  }, []);
  return (
    <section className="mini note" aria-label="Daily">
      <header data-tauri-drag-region />
      <Pad escape={() => void api.noteHide()} />
    </section>
  );
}
