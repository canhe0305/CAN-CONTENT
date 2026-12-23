import { saveAs } from "../shared/ask";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, assetUrl } from "../shared/api";
import type { Extra, Stuck } from "../shared/extra";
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
  /** 插件多出來的項目；沒有插件會多就是 null */
  more: () => Promise<Extra[]> | null;
  /** 到正文的第幾行 */
  go: (line: number) => void;
};

export function ExportMenu({ name, text, slides, style, settle, notify, exported, more, go }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [extras, setExtras] = useState<Extra[]>([]);
  /** 正在問做不做得到的那一項 */
  const [asking, setAsking] = useState<Extra | null>(null);
  /** 做不到的清單，和問的時候的正文 */
  const [stuck, setStuck] = useState<(Stuck & { extra: Extra; text: string }) | null>(null);
  /** 關掉或重開之後，遲到的回答不算 */
  const visit = useRef(0);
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
      visit.current++;
      setAsking(null);
      setStuck(null);
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", away, true);
      if (list.contains(document.activeElement) || document.activeElement === document.body)
        (was && was !== document.body ? was : document.querySelector<HTMLElement>(".editor .cm-content"))?.focus?.({ preventScroll: true });
    };
  }, [open]);

  // 選單換成清單，剛按的按鈕不見了：鍵盤還是留在裡面
  useEffect(() => {
    if (stuck) root.current!.querySelector<HTMLElement>(".popover")!.focus();
  }, [stuck]);

  const show = async () => {
    if (open) return setOpen(false);
    const mine = ++visit.current;
    setExtras([]);
    const asked = more();
    if (asked) {
      void asked.then((all) => mine === visit.current && setExtras(all));
      // 通常幾毫秒就有，等它一下，選單才不會打開後又變長；太慢就先打開
      await Promise.race([asked, new Promise((ok) => setTimeout(ok, 60))]);
      if (mine !== visit.current) return;
    }
    setOpen(true);
  };

  /** 先問做不做得到，選單留著等；做不到的列出來，全部可以就直接存 */
  const ask = async (extra: Extra) => {
    if (asking) return;
    const mine = visit.current;
    setAsking(extra);
    try {
      const settled = await settle();
      if (mine !== visit.current) return;
      if (!settled) return setOpen(false);
      const now = text();
      const found = await extra.check(now);
      if (mine !== visit.current) return;
      setAsking(null);
      if (found) return setStuck({ ...found, extra, text: now });
      setOpen(false);
      void put(extra, now, false);
    } catch (e) {
      if (mine !== visit.current) return;
      setOpen(false);
      notify(say.exportFailed(e instanceof Error ? e.message : String(e)));
    }
  };
  const put = (x: Extra, now: string, rest: boolean) => save(x.title, x.name, x.kind, x.ext, (dest) => x.write(now, dest, rest));

  const run = async (f: Format) => {
    setOpen(false);
    if (!(await settle())) return;
    const suffix = f.group === "slides" ? say.slidesSuffix : "";
    await save(say.exportAs(say[f.group], nameOf(f)), `${name}${suffix}.${f.ext}`, nameOf(f), f.ext, async (dest) => {
      const report = await write(f, dest);
      return report?.broken ? say.brokenLinks(report.broken) : "";
    });
  };

  const save = async (title: string, defaultPath: string, kind: string, ext: string, make: (dest: string) => Promise<string>) => {
    const dest = await saveAs({ title, defaultPath, filters: [{ name: kind, extensions: [ext] }] });
    if (!dest) return;
    setBusy(true);
    exported(null);
    try {
      exported({ path: dest, note: await make(dest) });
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

  /** 同名的只有一項就直接是按鈕；有好幾項，名字當小標題，下面挑哪一份 */
  const kinds = [...new Set(extras.map((x) => x.title))].map((title) => extras.filter((x) => x.title === title));
  const entry = (x: Extra, name: string) => (
    <button key={`${x.title}/${x.item}`} aria-busy={asking === x} onClick={() => void ask(x)}>
      {name}
    </button>
  );
  const menu = (["text", "slides"] as const).map((g) => (
    <Fragment key={g}>
      <div role="group" aria-label={say[g]}>
        <small>{say[g]}</small>
        {FORMATS.filter((f) => f.group === g).map((f) => (
          <button key={f.id} disabled={g === "slides" && !slides.length} onClick={() => void run(f)}>
            {nameOf(f)}
          </button>
        ))}
        {g === "text" && kinds.map((all) => all.length === 1 && entry(all[0], all[0].title))}
      </div>
      {g === "text" && kinds.map((all) => all.length > 1 && (
        <div key={all[0].title} role="group" aria-label={all[0].title}>
          <small>{all[0].title}</small>
          {all.map((x) => entry(x, x.item))}
        </div>
      ))}
    </Fragment>
  ));

  return (
    <div className="menu" ref={root}>
      <button aria-expanded={open} disabled={busy} onClick={() => void show()}>
        {busy ? say.exporting : say.export}
      </button>
      {open && (
        <div className="popover exports" data-stuck={!!stuck || undefined} tabIndex={-1}>
          {stuck ? (
            <>
              <small>{stuck.title}</small>
              <div role="group" aria-label={stuck.title}>
                {stuck.places.map((p, i) => (
                  <button key={i} onClick={() => (setOpen(false), go(p.line))}>
                    <span>{p.text}</span>
                    {p.why && <small>{p.why}</small>}
                  </button>
                ))}
              </div>
              {stuck.rest && <button className="primary" onClick={() => (setOpen(false), void put(stuck.extra, stuck.text, true))}>{stuck.rest}</button>}
            </>
          ) : menu}
        </div>
      )}
    </div>
  );
}
