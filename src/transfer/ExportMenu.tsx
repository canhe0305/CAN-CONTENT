import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, assetUrl } from "../shared/api";
import type { Slide } from "../slides/deck";
import { walk } from "../shared/Popup";
import type { Style } from "../shared/ink";
import { deckHtml, deckPptx, docHtml, docImages, inked, type Report } from "./export";

const FORMATS = [
  { id: "doc-pdf", group: "正文", name: "PDF", ext: "pdf" },
  { id: "doc-docx", group: "正文", name: "Word", ext: "docx" },
  { id: "doc-html", group: "正文", name: "網頁", ext: "html" },
  { id: "deck-pptx", group: "投影片", name: "PowerPoint", ext: "pptx" },
  { id: "deck-pdf", group: "投影片", name: "PDF", ext: "pdf" },
  { id: "deck-html", group: "投影片", name: "可放映網頁", ext: "html" },
] as const;
type Format = (typeof FORMATS)[number];

type Props = {
  name: string;
  text: () => string;
  slides: Slide[];
  style: () => Style;
  settle: () => Promise<boolean>;
  notify: (message: string) => void;
  exported: (result: { path: string; note: string } | null) => void;
};

export function ExportMenu({ name, text, slides, style, settle, notify, exported }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const was = document.activeElement as HTMLElement | null;
    const list = root.current!.querySelector<HTMLElement>(".popover")!;
    list.focus();
    const away = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) return void (root.current?.contains(e.target as Node) || setOpen(false));
      if (e.key === "Escape") setOpen(false);
      else if (!walk(list, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener("pointerdown", away);
    addEventListener("keydown", away, true);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", away, true);
      if (list.contains(document.activeElement) || document.activeElement === document.body)
        (was && was !== document.body ? was : document.querySelector<HTMLElement>(".editor .cm-content"))?.focus?.({ preventScroll: true });
    };
  }, [open]);

  const run = async (f: Format) => {
    setOpen(false);
    if (!(await settle())) return;
    const suffix = f.group === "投影片" ? "-投影片" : "";
    const dest = await save({
      title: `匯出${f.group}為 ${f.name}`,
      defaultPath: `${name}${suffix}.${f.ext}`,
      filters: [{ name: f.name, extensions: [f.ext] }],
    });
    if (!dest) return;
    setBusy(true);
    exported(null);
    try {
      const report = await write(f, dest);
      exported({ path: dest, note: report?.broken ? `有 ${report.broken} 個內部連結找不到對應位置，已轉為純文字。` : "" });
    } catch (e) {
      notify(`匯出失敗：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const write = async (f: Format, dest: string): Promise<Report | undefined> => {
    const md = text();
    const cards = slides.map(({ id, title, source, snapshot }) => ({ id, title, source, snapshot }));
    const analysis = await api.analyze(md, cards);
    const asset = (h: string) => assetUrl(h, () => Date.now());
    const looks = style();
    const pdf = f.ext === "pdf";
    switch (f.id) {
      case "doc-docx": {
        const { text: colored, looks: inks } = inked(md, looks);
        await api.exportDocx(dest, colored, await docImages(md, analysis, asset), { kinds: looks.kinds, inks });
        return;
      }
      case "deck-pptx": {
        const { bytes, report } = await deckPptx(name, slides, analysis, asset, looks);
        await api.exportBytes(dest, bytes);
        return report;
      }
      default: {
        const deck = f.group === "投影片";
        const { html, report } = deck
          ? await deckHtml(name, slides, analysis, asset, looks, pdf)
          : await docHtml(name, md, analysis, asset, looks, pdf);
        await (pdf ? api.exportPdf(dest, html, deck) : api.exportText(dest, html));
        return report;
      }
    }
  };

  return (
    <div className="menu" ref={root}>
      <button aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        {busy ? "匯出中…" : "匯出"}
      </button>
      {open && (
        <div className="popover" tabIndex={-1}>
          {(["正文", "投影片"] as const).map((g) => (
            <div key={g} role="group" aria-label={g}>
              <small>{g}</small>
              {FORMATS.filter((f) => f.group === g).map((f) => (
                <button key={f.id} disabled={g === "投影片" && !slides.length} onClick={() => void run(f)}>
                  {f.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
