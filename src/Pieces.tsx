import { useLayoutEffect, useRef, useState } from "react";
import { contentOf, mediaOf, pieces, withoutPiece, withPiece, type Slide } from "./deck";

type Box = { key: string; left: number; top: number; width: number; height: number; font: string; align: string };
/** 拖著的一塊；放到別頁就搬過去，放到投影片以外就拿掉 */
export type Piece = { page: string; key: string };

type Props = {
  slide: Slide;
  width: number;
  update: (patch: Partial<Slide>, key?: string) => void;
  follow: (href: string) => void;
  drag: (p: Piece | null) => void;
};

/** 每一塊內容在畫面上的元素：t 是標題，m 是圖片，數字是內容的第幾塊 */
function elements(root: Element, s: Slide): [string, Element][] {
  const out: [string, Element][] = [];
  const title = root.querySelector(s.layout === "quote" ? "cite" : s.layout === "cover" ? "h1" : ":scope > h2");
  if (s.title && title) out.push(["t", title]);
  if (s.layout === "split" || s.layout === "grid") {
    const shown = [...root.querySelectorAll("figure")].filter((f) => f.querySelector("img"));
    if (shown.length === mediaOf(s).length) shown.forEach((f, i) => out.push([`m${i}`, f.querySelector("img")!]));
  }
  const count = pieces(contentOf(s)).length;
  let list: Element[];
  if (s.layout === "grid") list = [...root.querySelectorAll(".cell .fit .inner")].filter((e) => e.childElementCount);
  else {
    const body = root.querySelector(s.layout === "quote" ? ".big" : ".inner");
    list = [...(body?.children ?? [])].filter((e) => e !== title);
    if (list.length === 1 && /^[UO]L$/.test(list[0].tagName)) list = [...list[0].children];
    // 一段引用含有好幾段文字時，整體是一塊
    if (count === 1 && list.length > 1) list = [body!];
  }
  if (list.length === count) list.forEach((e, i) => out.push([String(i), e]));
  return out;
}

export const drop = (s: Slide, key: string): Partial<Slide> => {
  if (key === "t") return { title: "", ...(s.mode === "pick" && s.source?.block_type === "heading" && { mode: "standalone" as const, source: undefined, snapshot: "" }) };
  if (key[0] !== "m") return withoutPiece(s, Number(key));
  const media = mediaOf(s).filter((_, i) => i !== Number(key.slice(1)));
  return { media: media.length > 1 ? media : media[0], ...(media.length === 0 && { layout: "text" as const }) };
};

/** 直接在這一頁的畫面上改字、拿掉、拖走。只動這一頁，不動正文。 */
export function Pieces({ slide, width, update, follow, drag }: Props) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const measure = () => {
    const root = layer.current!.parentElement!.querySelector(".slide");
    if (!root) return;
    const at = root.getBoundingClientRect();
    const next = elements(root, slide).map(([key, e]) => {
      const r = e.getBoundingClientRect();
      const css = getComputedStyle(e);
      const k = width / 1280;
      return {
        key, left: r.left - at.left, top: r.top - at.top, width: r.width, height: r.height, align: css.textAlign,
        font: `${css.fontWeight} ${parseFloat(css.fontSize) * k}px/${parseFloat(css.lineHeight) * k}px ${css.fontFamily}`,
      };
    });
    setBoxes((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const el = layer.current!.parentElement!;
    el.addEventListener("load", measure, true);
    return () => el.removeEventListener("load", measure, true);
  });
  useLayoutEffect(() => {
    const f = field.current;
    if (!f) return;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
  }, [editing]);

  const list = pieces(contentOf(slide));
  const textOf = (key: string) => (key === "t" ? slide.title : (list[Number(key)]?.text ?? ""));
  const write = (key: string, text: string) =>
    update(key === "t" ? { title: text.replace(/\n/g, " ") } : withPiece(slide, Number(key), text), `on-slide-${key}`);

  return (
    <div className="pieces" ref={layer} style={{ width, height: (width * 9) / 16 }}>
      {boxes.map((b) => (
        <div
          key={b.key}
          className="piece"
          data-editing={editing === b.key || undefined}
          style={{ left: b.left, top: b.top, width: b.width, height: b.height }}
          draggable={editing !== b.key}
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData("text/plain", "");
            drag({ page: slide.id, key: b.key });
          }}
          onDragEnd={() => drag(null)}
          onClick={(e) => {
            e.stopPropagation();
            const a = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.tagName === "A");
            if (a && (e.metaKey || e.ctrlKey)) return follow(a.getAttribute("href")!);
            if (b.key[0] !== "m") setEditing(b.key);
          }}
        >
          {editing === b.key ? (
            <textarea
              ref={field}
              aria-label={b.key === "t" ? "這一頁的標題" : "這一頁的文字"}
              value={textOf(b.key)}
              style={{ font: b.font, textAlign: b.align as "left" }}
              onChange={(e) => write(b.key, e.target.value)}
              onBlur={() => {
                setEditing(null);
                if (!textOf(b.key).trim()) update(drop(slide, b.key));
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing)) e.currentTarget.blur();
              }}
            />
          ) : (
            <button
              aria-label="從這一頁拿掉"
              title="從這一頁拿掉"
              onClick={(e) => {
                e.stopPropagation();
                update(drop(slide, b.key));
              }}
            >
              ✕
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
