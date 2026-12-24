import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { addNote, contentOf, mediaOf, moveMedia, movePiece, pieces, withLook, withoutPiece, withPiece, type Slide } from "./deck";
import type { Look } from "../shared/ink";
import { Paint, Popup, type Point } from "../shared/Popup";
import { field, type Options, type Spot } from "../editor/field";
import { plainText, type Asset } from "../shared/render";
import { elements, MIN_PT } from "./slide";
import { say } from "../shared/language";

type Box = { key: string; left: number; top: number; width: number; height: number; font: string; align: string; size: number; cols?: number[] };
/** 拖著的一塊；放到別頁就搬過去，放到投影片以外就拿掉 */
export type Piece = { page: string; key: string };

export type Grab = (e: React.PointerEvent, p: Piece, label: string) => void;
/** 拖著的那一塊會放到第 at 塊前面 */
export type Gap = { key: string; at: number };
export type Adder = { add: (what: "title" | "text") => void };

type Props = {
  ref?: Ref<Adder>;
  slide: Slide;
  width: number;
  asset: Asset;
  update: (patch: Partial<Slide>, key?: string) => void;
  /** 這塊標題的樣子用到每一頁 */
  everyTitle: (look: Look | undefined) => void;
  follow: (href: string) => void;
  grab: Grab;
  gap: Gap | null;
  /** 點了這一塊：正文捲到它的出處 */
  seek: (key: string) => void;
};

export const drop = (s: Slide, key: string): Partial<Slide> => {
  if (key === "t") return { title: "", ...(s.source?.block_type === "heading" && { mode: "standalone" as const, source: undefined, snapshot: "" }) };
  if (key[0] !== "m") return withoutPiece(s, Number(key));
  const media = mediaOf(s).filter((_, i) => i !== Number(key.slice(1)));
  return { media: media.length > 1 ? media : media[0], ...(media.length === 0 && { layout: "text" as const }) };
};

/** 圖片只和圖片換，文字只和文字換；標題不動 */
const group = (key: string) => (key === "t" ? "t" : key[0] === "m" ? "m" : "");
const order = (key: string) => Number(key.replace("m", ""));
export const shift = (s: Slide, key: string, to: number) => (key === "t" ? null : key[0] === "m" ? moveMedia(s, order(key), to) : movePiece(s, order(key), to));

/** 游標在這一頁的哪一塊前面。並排的看左右，其餘看上下 */
export function placeAt(page: Element, key: string, x: number, y: number) {
  if (key === "t") return 0;
  const all = [...page.querySelectorAll<HTMLElement>(".piece[data-key]")].filter((e) => group(e.dataset.key!) === group(key)).map((e) => e.getBoundingClientRect());
  const beside = (a: DOMRect) => all.some((b) => b !== a && b.top < a.bottom - 2 && b.bottom > a.top + 2);
  return all.filter((b) => b.bottom < y || (b.top <= y && (beside(b) ? (b.left + b.right) / 2 < x : (b.top + b.bottom) / 2 < y))).length;
}

/** 原文裡畫面上看不到的部分 */
const HIDDEN = /^```.*$|^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|^[ \t]*(?:#{1,6}|>)[ \t]+|!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)|\]\((?:[^()]|\([^()]*\))*\)|\[(?=[^\]]*\]\()|\*+(?=\S)|(?<=\S)\*+|(?<!\w)_+(?=\S)|(?<=\S)_+(?!\w)|~~|`|\\(?=[^\w\s])/gm;
/** 畫面上在 shown 之後的那個位置，是原文的哪裡 */
export function sourceAt(source: string, shown: string, fresh: boolean) {
  const hidden = new Set<number>();
  for (const m of source.matchAll(HIDDEN)) for (let k = 0; k < m[0].length; k++) hidden.add(m.index + k);
  const seen = shown.replace(/\s+/g, " ").trimStart();
  let i = 0;
  let n = 0;
  while (i < source.length && n < seen.length) {
    if (hidden.has(i)) i++;
    else if (seen[n] === " " && !/\s/.test(source[i])) n++;
    else if (seen[n] !== " " && /\s/.test(source[i])) i++;
    else {
      const gap = seen[n] === " ";
      if (gap || source[i] === seen[n]) n++;
      i++;
      while (gap && i < source.length && !hidden.has(i) && /\s/.test(source[i])) i++;
    }
  }
  if (n < seen.length) return undefined;
  if (fresh || !n) while (i < source.length && (hidden.has(i) || /^[ \t]*\n/.test(source.slice(i, i + 40)))) i++;
  return i;
}

/** 改一塊字：看不到 Markdown 的符號，表格就在格子裡改 */
function Text({ style, ...now }: Options & { style: React.CSSProperties }) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(now);
  live.current = now;
  useLayoutEffect(
    () =>
      field(host.current!, {
        ...live.current,
        asset: () => live.current.asset(),
        open: (href) => live.current.open(href),
        changed: (text) => live.current.changed(text),
        done: (text, how) => live.current.done(text, how),
        back: () => live.current.back(),
        move: (up, caret) => live.current.move(up, caret),
      }),
    [],
  );
  return <div className="text" ref={host} style={style} onKeyDown={(e) => e.stopPropagation()} />;
}

/** 直接在這一頁的畫面上改字、拿掉、拖走。只動這一頁，不動正文。 */
export function Pieces({ ref, slide, width, asset, update, everyTitle, follow, grab, seek, gap }: Props) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  /** 正在改的一塊。每次都從開始時的內容 base 重算，打到一半清空、換段都不會錯認成別的一塊 */
  const [edit, setEdit] = useState<{ key: string; base: Slide; draft: string; caret?: Spot } | null>(null);
  const editing = edit?.key ?? null;
  const [menu, setMenu] = useState<{ key: string; at: Point } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const layer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLTextAreaElement>(null);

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
        ...(e.tagName === "TABLE" && { cols: [...e.querySelectorAll("th")].map((c) => c.getBoundingClientRect().width) }),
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
    const f = heading.current;
    if (!f) return;
    f.focus();
    const at = (edit!.caret as number | undefined) ?? f.value.length;
    f.setSelectionRange(at, at);
  }, [editing]);
  // 打幾行就多高
  useLayoutEffect(() => {
    const f = heading.current;
    if (!f) return;
    f.style.height = "0";
    f.style.height = `${f.scrollHeight}px`;
  });

  const list = pieces(contentOf(slide));
  const start = (key: string, caret?: Spot) => setEdit({ key, base: slide, draft: textOf(key), caret });
  /** 點在哪個字，游標就在哪個字。畫面上沒有 Markdown 的標記，逐字對回原文 */
  const caretAt = (key: string, x: number, y: number): Spot | undefined => {
    const root = layer.current!.parentElement!.querySelector(".slide");
    const el = root && elements(root, slide).find(([k]) => k === key)?.[1];
    if (!el || !document.caretRangeFromPoint) return undefined;
    layer.current!.style.visibility = "hidden";
    const hit = document.caretRangeFromPoint(x, y);
    layer.current!.style.visibility = "";
    if (!hit || !el.contains(hit.startContainer)) return undefined;
    const td = el.tagName === "TABLE" ? hit.startContainer.parentElement!.closest("td, th") : null;
    const upTo = document.createRange();
    upTo.selectNodeContents(td ?? el);
    upTo.setEnd(hit.startContainer, hit.startOffset);
    if (td) return { row: [...el.querySelectorAll("tr")].indexOf(td.parentElement as HTMLTableRowElement), col: [...td.parentElement!.children].indexOf(td), at: upTo.toString().length };
    // 落在一段字的開頭時，是它前面的標記之後，不是上一段的結尾
    return sourceAt(textOf(key), upTo.toString(), hit.startOffset === 0);
  };
  const textOf = (key: string) => (key === "t" ? slide.title : (list[Number(key)]?.text ?? ""));
  const type = (draft: string) => {
    const { key, base } = edit!;
    setEdit({ ...edit!, draft });
    if (draft.trim() || key === "t") update(key === "t" ? { title: draft.replace(/\n/g, " ") } : withPiece(base, Number(key), draft), `on-slide-${key}`);
  };
  const finish = (draft = edit!.draft) => {
    const { key, base } = edit!;
    setEdit(null);
    const write = `on-slide-${key}`;
    if (draft.trim()) {
      const text = draft.trimEnd();
      if (text !== draft) update(key === "t" ? { title: text } : withPiece(base, Number(key), text), write);
      return;
    }
    const { title, body, mode, source, snapshot } = base;
    const fresh = key === "t" ? !title : Number(key) >= pieces(contentOf(base)).length;
    if (!fresh) update({ body, mode, source, snapshot, ...drop(base, key) });
    else if (slide !== base) update({ title, body, mode, source, snapshot });
  };
  /** ⌥↑ ⌥↓：這一塊往前或往後，游標跟著走 */
  const carry = (up: boolean, caret: number) => {
    const n = Number(edit!.key);
    const patch = shift(slide, edit!.key, up ? n - 1 : n + 2);
    if (!patch) return false;
    update(patch);
    setEdit({ key: String(up ? n - 1 : n + 1), base: { ...slide, ...patch }, draft: edit!.draft, caret });
    return true;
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
  // 次序不變：按到一半換了位置，瀏覽器就不算點到
  const own = last.current ?? rough;
  const shown = edit && !boxes.some((b) => b.key === editing) ? [...boxes, own] : boxes.map((b) => (b.key === editing ? own : b));

  /** 放開會落在這裡 */
  const landing = () => {
    if (!gap || !shift(slide, gap.key, gap.at)) return null;
    const all = boxes.filter((b) => group(b.key) === group(gap.key));
    const [next, prev] = [all[gap.at], all[gap.at - 1]];
    const row = (a?: Box, b?: Box) => !!a && !!b && a !== b && a.top < b.top + b.height - 2 && a.top + a.height > b.top + 2;
    const near = next ?? prev;
    if (all.some((b) => row(b, near))) return { left: next ? next.left - 8 : prev.left + prev.width + 5, top: near.top, width: 3, height: near.height };
    const y = next && prev ? (prev.top + prev.height + next.top) / 2 : next ? next.top - 5 : prev.top + prev.height + 5;
    return { left: near.left, top: y - 1.5, width: near.width, height: 3 };
  };
  const mark = landing();

  const menuFor = (key: string, at: Point) => {
    const box = boxes.find((b) => b.key === key);
    if (!box) return null;
    const own = key === "t" ? slide.looks?.title : slide.looks?.body?.[Number(key)];
    const done = (act: () => void) => () => (closeMenu(), act());
    const text = key[0] !== "m";
    return (
      // 選單的事件不傳回下面的文字塊與縮圖
      <div className="menu-host" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Popup at={at} label={say.piece} close={closeMenu}>
          {text && <Paint min={MIN_PT} look={{ size: box.size, color: own?.color }} set={(patch) => update(withLook(slide, key, patch), `look-${key}`)} />}
          {key === "t" && own && <button role="menuitem" onClick={done(() => everyTitle(own))}>{say.everyTitle}</button>}
          {text && key !== "t" && own && pieces(contentOf(slide)).length > 1 && (
            <button role="menuitem" onClick={done(() => update({ looks: { ...slide.looks, body: pieces(contentOf(slide)).map(() => own) } }))}>{say.wholeSlide}</button>
          )}
          {own && <button role="menuitem" onClick={done(() => update(withLook(slide, key, { size: undefined, color: undefined })))}>{say.resetLook}</button>}
          {text && <button role="menuitem" onClick={done(() => update({ ...drop(slide, key), ...addNote(slide, plainText(textOf(key))) }))}>{say.toNotes}</button>}
          <button role="menuitem" onClick={done(() => update(drop(slide, key)))}>{say.offSlide}</button>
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
          data-key={b.key}
          data-held={gap?.key === b.key || undefined}
          data-editing={editing === b.key || undefined}
          style={{ left: b.left, top: b.top, width: b.width, height: editing === b.key ? b.height : Math.min(b.height, Math.max(0, (width * 9) / 16 - b.top)) }}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (editing !== b.key && !(e.target as Element).closest("button")) grab(e, { page: slide.id, key: b.key }, b.key[0] === "m" ? say.image : plainText(textOf(b.key)));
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
            if (b.key[0] !== "m" && editing !== b.key) start(b.key, caretAt(b.key, e.clientX, e.clientY));
          }}
        >
          {editing === b.key && b.key !== "t" ? (
            <Text
              key={b.key}
              style={{ font: b.font, textAlign: b.align as "left", "--k": k, ...Object.fromEntries((b.cols ?? []).map((w, i) => [`--w${i + 1}`, `${w}px`])) } as React.CSSProperties}
              text={edit!.draft}
              at={edit!.caret ?? Infinity}
              label={say.slideText}
              hint={say.textOnly}
              asset={() => asset}
              open={follow}
              changed={type}
              done={(text, how) => {
                const thumb = layer.current?.closest<HTMLElement>(".thumb");
                finish(text);
                if (how === "key") thumb?.focus({ preventScroll: true });
              }}
              // 這裡還沒打字：⌘Z 收回的是上一步，例如剛新增的這一頁
              back={() => {
                setEdit(null);
                dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true }));
              }}
              move={carry}
            />
          ) : editing === b.key ? (
            <textarea
              ref={heading}
              aria-label={say.slideTitle}
              placeholder={say.title}
              value={edit!.draft}
              style={{ font: b.font, textAlign: b.align as "left" }}
              onChange={(e) => type(e.target.value)}
              // 打開設置只是暫停，關掉後接著打
              onBlur={() => document.querySelector("dialog.settings[open]") || finish()}
              onKeyDown={(e) => {
                // 這裡還沒打字：⌘Z 收回的是上一步，例如剛新增的這一頁
                if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && edit!.draft === edit!.base.title) return setEdit(null);
                e.stopPropagation();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && e.shiftKey) {
                  e.preventDefault();
                  document.execCommand("insertText", false, " ");
                  return;
                }
                const thumb = e.currentTarget.closest<HTMLElement>(".thumb");
                if (e.key === "Escape" || e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                  thumb?.focus({ preventScroll: true });
                }
              }}
            />
          ) : (
            <button
              aria-label={say.offSlide}
              title={say.offSlide}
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
      {mark && <i className="settle" style={mark} />}
      {menu && menuFor(menu.key, menu.at)}
    </div>
  );
}
