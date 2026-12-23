import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { addNote, contentOf, mediaOf, pieces, withLook, withoutPiece, withPiece, type Slide } from "./deck";
import type { Look } from "./ink";
import { Paint, Popup, type Point } from "./Popup";
import { plainText } from "./render";
import { elements, MIN_PT } from "./slide";

type Box = { key: string; left: number; top: number; width: number; height: number; font: string; align: string; size: number };
/** 拖著的一塊；放到別頁就搬過去，放到投影片以外就拿掉 */
export type Piece = { page: string; key: string };

export type Grab = (e: React.PointerEvent, p: Piece, label: string) => void;
export type Adder = { add: (what: "title" | "text") => void };

type Props = {
  ref?: Ref<Adder>;
  slide: Slide;
  width: number;
  update: (patch: Partial<Slide>, key?: string) => void;
  /** 這塊標題的樣子用到每一頁 */
  everyTitle: (look: Look | undefined) => void;
  follow: (href: string) => void;
  grab: Grab;
  /** 點了這一塊：正文捲到它的出處 */
  seek: (key: string) => void;
};

export const drop = (s: Slide, key: string): Partial<Slide> => {
  if (key === "t") return { title: "", ...(s.source?.block_type === "heading" && { mode: "standalone" as const, source: undefined, snapshot: "" }) };
  if (key[0] !== "m") return withoutPiece(s, Number(key));
  const media = mediaOf(s).filter((_, i) => i !== Number(key.slice(1)));
  return { media: media.length > 1 ? media : media[0], ...(media.length === 0 && { layout: "text" as const }) };
};

/** 直接在這一頁的畫面上改字、拿掉、拖走。只動這一頁，不動正文。 */
export function Pieces({ ref, slide, width, update, everyTitle, follow, grab, seek }: Props) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  /** 正在改的一塊。每次都從開始時的內容 base 重算，打到一半清空、換段都不會錯認成別的一塊 */
  const [edit, setEdit] = useState<{ key: string; base: Slide; draft: string } | null>(null);
  const editing = edit?.key ?? null;
  const [menu, setMenu] = useState<{ key: string; at: Point } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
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
        key, left: r.left - at.left, top: r.top - at.top, width: r.width, height: r.height, align: css.textAlign, size: Math.round(parseFloat(css.fontSize) * 7.5) / 10,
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
  const start = (key: string) => setEdit({ key, base: slide, draft: textOf(key) });
  const textOf = (key: string) => (key === "t" ? slide.title : (list[Number(key)]?.text ?? ""));
  const type = (draft: string) => {
    const { key, base } = edit!;
    setEdit({ ...edit!, draft });
    if (draft.trim()) update(key === "t" ? { title: draft.replace(/\n/g, " ") } : withPiece(base, Number(key), draft), `on-slide-${key}`);
  };
  const finish = () => {
    const { key, base, draft } = edit!;
    setEdit(null);
    if (draft.trim()) return;
    const { title, body, mode, source, snapshot } = base;
    const fresh = key === "t" ? !title : Number(key) >= pieces(contentOf(base)).length;
    if (!fresh) update({ body, mode, source, snapshot, ...drop(base, key) });
    else if (slide !== base) update({ title, body, mode, source, snapshot });
  };
  // 下方的「標題」「文字」
  useImperativeHandle(ref, () => ({ add: (what) => start(what === "title" ? "t" : String(list.length)) }));
  // 全新的一頁直接開始打標題
  useLayoutEffect(() => {
    if (!slide.title && !list.length && !mediaOf(slide).length) start("t");
  }, []);

  const k = width / 1280;
  const middle = slide.layout === "cover" || slide.layout === "quote";
  // 打字時塊數可能暫時不同，框留在原位；還沒有字的新一塊放在大致的位置
  const last = useRef<Box | null>(null);
  const found = edit && list.length === Math.max(pieces(contentOf(edit.base)).length, edit.key === "t" ? 0 : Number(edit.key) + 1) ? boxes.find((b) => b.key === edit.key) : undefined;
  if (!edit) last.current = null;
  else if (found) last.current = found;
  const below = Math.max(0, ...boxes.map((b) => b.top + b.height));
  const px = (edit?.key === "t" ? 40 : 28) * k;
  const rough: Box = {
    key: edit?.key ?? "", left: 64 * k, width: 1152 * k, height: px * 1.4, align: slide.align, size: 21,
    top: edit?.key === "t" ? (middle ? 280 : 56) * k : Math.min(620 * k, below ? below + 14 * k : 130 * k),
    font: `${edit?.key === "t" ? 650 : 400} ${px}px/${px * 1.38}px system-ui, "PingFang TC", sans-serif`,
  };
  const shown = [...boxes.filter((b) => b.key !== editing), ...(edit ? [last.current ?? rough] : [])];

  const menuFor = (key: string, at: Point) => {
    const box = boxes.find((b) => b.key === key);
    if (!box) return null;
    const own = key === "t" ? slide.looks?.title : slide.looks?.body?.[Number(key)];
    const done = (act: () => void) => () => (closeMenu(), act());
    const text = key[0] !== "m";
    return (
      // 選單的事件不傳回下面的文字塊與縮圖
      <div className="menu-host" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Popup at={at} label="這一塊" close={closeMenu}>
          {text && <Paint min={MIN_PT} look={{ size: box.size, color: own?.color }} set={(patch) => update(withLook(slide, key, patch), `look-${key}`)} />}
          {key === "t" && own && <button role="menuitem" onClick={done(() => everyTitle(own))}>每頁標題都這樣</button>}
          {text && key !== "t" && own && pieces(contentOf(slide)).length > 1 && (
            <button role="menuitem" onClick={done(() => update({ looks: { ...slide.looks, body: pieces(contentOf(slide)).map(() => own) } }))}>這一頁都這樣</button>
          )}
          {own && <button role="menuitem" onClick={done(() => update(withLook(slide, key, { size: undefined, color: undefined })))}>恢復原樣</button>}
          {text && <button role="menuitem" onClick={done(() => update({ ...drop(slide, key), ...addNote(slide, plainText(textOf(key))) }))}>移到備註</button>}
          <button role="menuitem" onClick={done(() => update(drop(slide, key)))}>從這一頁拿掉</button>
        </Popup>
      </div>
    );
  };

  return (
    <div className="pieces" ref={layer} style={{ width, height: (width * 9) / 16 }}>
      {shown.map((b) => (
        <div
          key={b.key}
          className="piece"
          data-editing={editing === b.key || undefined}
          style={{ left: b.left, top: b.top, width: b.width, height: b.height }}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (editing !== b.key && !(e.target as Element).closest("button")) grab(e, { page: slide.id, key: b.key }, b.key[0] === "m" ? "圖片" : plainText(textOf(b.key)));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ key: b.key, at: { x: e.clientX, y: e.clientY } });
          }}
          onClick={(e) => {
            e.stopPropagation();
            const a = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.tagName === "A");
            if (a && (e.metaKey || e.ctrlKey)) return follow(a.getAttribute("href")!);
            seek(b.key);
            if (b.key[0] !== "m" && editing !== b.key) start(b.key);
          }}
        >
          {editing === b.key ? (
            <textarea
              ref={field}
              aria-label={b.key === "t" ? "這一頁的標題" : "這一頁的文字"}
              placeholder={b.key === "t" ? "標題" : "文字"}
              value={edit!.draft}
              style={{ font: b.font, textAlign: b.align as "left" }}
              onChange={(e) => type(e.target.value)}
              onBlur={finish}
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
      {menu && menuFor(menu.key, menu.at)}
    </div>
  );
}
