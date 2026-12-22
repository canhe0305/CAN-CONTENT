import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, assetUrl } from "./api";
import type { Slide } from "./deck";
import { deckHtml, deckPptx, docHtml, docImages, type Report } from "./export";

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
  settle: () => Promise<boolean>;
  notify: (message: string) => void;
  exported: (result: { path: string; note: string } | null) => void;
};

export function ExportMenu({ name, text, slides, settle, notify, exported }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", away);
    addEventListener("keydown", away);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", away);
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
    const asset = (h: string) => assetUrl(h, Date.now());
    const pdf = f.ext === "pdf";
    switch (f.id) {
      case "doc-docx":
        await api.exportDocx(dest, md, await docImages(md, analysis, asset));
        return;
      case "deck-pptx": {
        const { bytes, report } = await deckPptx(name, slides, analysis, asset);
        await api.exportBytes(dest, bytes);
        return report;
      }
      default: {
        const deck = f.group === "投影片";
        const { html, report } = deck
          ? await deckHtml(name, slides, analysis, asset, pdf)
          : await docHtml(name, md, analysis, asset, pdf);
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
        <div className="popover">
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
