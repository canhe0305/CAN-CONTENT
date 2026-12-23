import { saveAs } from "../shared/ask";
import { useEffect, useRef, useState } from "react";
import { api, assetUrl } from "../shared/api";
import type { Slide } from "../slides/deck";
import { walk } from "../shared/Popup";
import type { Style } from "../shared/ink";
import { deckHtml, deckPptx, docHtml, docImages, inked, type Report } from "./export";
import { say } from "../shared/language";
import { loosen } from "../shared/loose";

const FORMATS = [
  { id: "doc-pdf", group: "text", name: "PDF", ext: "pdf" },
  { id: "doc-docx", group: "text", name: "Word", ext: "docx" },
  { id: "doc-html", group: "text", name: "webPage", ext: "html" },
  { id: "deck-pptx", group: "slides", name: "PowerPoint", ext: "pptx" },
  { id: "deck-pdf", group: "slides", name: "PDF", ext: "pdf" },
  { id: "deck-html", group: "slides", name: "webSlides", ext: "html" },
] as const;
type Format = (typeof FORMATS)[number];
const nameOf = ({ name }: Format) => (name === "webPage" || name === "webSlides" ? say[name] : name);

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
    const suffix = f.group === "slides" ? say.slidesSuffix : "";
    const dest = await saveAs({
      title: say.exportAs(say[f.group], nameOf(f)),
      defaultPath: `${name}${suffix}.${f.ext}`,
      filters: [{ name: nameOf(f), extensions: [f.ext] }],
    });
    if (!dest) return;
    setBusy(true);
    exported(null);
    try {
      const report = await write(f, dest);
      exported({ path: dest, note: report?.broken ? say.brokenLinks(report.broken) : "" });
    } catch (e) {
      notify(say.exportFailed(e instanceof Error ? e.message : String(e)));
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
        await api.exportDocx(dest, loosen(colored), await docImages(md, analysis, asset), { kinds: looks.kinds, inks });
        return;
      }
      case "deck-pptx": {
        const { bytes, report } = await deckPptx(name, slides, analysis, asset, looks);
        await api.exportBytes(dest, bytes);
        return report;
      }
      default: {
        const deck = f.group === "slides";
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
        {busy ? say.exporting : say.export}
      </button>
      {open && (
        <div className="popover" tabIndex={-1}>
          {(["text", "slides"] as const).map((g) => (
            <div key={g} role="group" aria-label={say[g]}>
              <small>{say[g]}</small>
              {FORMATS.filter((f) => f.group === g).map((f) => (
                <button key={f.id} disabled={g === "slides" && !slides.length} onClick={() => void run(f)}>
                  {nameOf(f)}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
