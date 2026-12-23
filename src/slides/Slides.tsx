import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Analysis, Block, Link } from "../shared/api";
import { Pair } from "../shared/Pair";
import { useBonds } from "../editor/bonds";
import { useGrowing } from "../shared/grow";
import { glide } from "../shared/glide";
import { useDrag } from "../shared/drag";
import {
  addImages, adoptSource, contentOf, detach, distillCard, dropNote, eject, gather, halve, holdsNote, inject, mediaOf, note, noteOf, originOf, placesOf, pieces, repinSource, sliceInfo, sourceOf,
  type DeckStore, type Layout, type Slide,
} from "./deck";
import type { Editor } from "../editor/editor";
import { Popup, type Point } from "../shared/Popup";
import { drop as dropPiece, Pieces, placeAt, shift, type Adder, type Gap, type Grab, type Piece } from "./Pieces";
import { SlideView } from "./SlideView";
import { plainText, type Asset } from "../shared/render";
import { say } from "../shared/language";

const DENSITY = { S: "small", M: "medium", L: "large" } as const;
const LAYOUT = { cover: "cover", text: "textOnly", split: "split", grid: "grid", quote: "quote" } as const;
const TYPE = new Set<Block["block_type"]>(["heading", "paragraph", "list", "code", "table", "quote", "image"]);
const news = (status?: Link["status"]) => (status === "modified" ? say.sourceModified : status === "split" ? say.sourceSplit : status === "missing" ? say.sourceMissing : undefined);

/** 布局縮影：[x, y, 寬, 高] */
const SHAPE: Record<Layout, number[][]> = {
  cover: [[4, 9, 18, 5]],
  text: [[4, 4, 14, 3], [4, 10, 24, 2], [4, 14, 20, 2]],
  split: [[4, 4, 10, 3], [4, 10, 10, 2], [4, 14, 8, 2], [17, 4, 11, 14]],
  grid: [[4, 4, 11, 6], [17, 4, 11, 6], [4, 12, 11, 6], [17, 12, 11, 6]],
  quote: [[8, 7, 18, 4], [8, 14, 8, 2]],
};

function Options<T extends string>(p: { label: string; items: [T, string, ReactNode][]; on: T; pick: (v: T) => void }) {
  return (
    <div className="options" role="radiogroup" aria-label={p.label}>
      {p.items.map(([v, name, face]) => (
        <button key={v} role="radio" aria-checked={p.on === v} aria-label={name} title={name} onClick={() => p.pick(v)}>
          {face}
        </button>
      ))}
    </div>
  );
}

function Look({ slide, set }: { slide: Slide; set: (patch: Partial<Slide>) => void }) {
  return (
    <>
      <Options
        label={say.layout}
        on={slide.layout}
        pick={(layout) => set({ layout })}
        items={(Object.keys(SHAPE) as Layout[]).map((k) => [
          k,
          say[LAYOUT[k]],
          <svg viewBox="0 0 32 22" width="32" height="22" aria-hidden>
            {SHAPE[k].map(([x, y, w, h], i) => (
              <rect key={i} x={x} y={y} width={w} height={h} rx="1" />
            ))}
          </svg>,
        ])}
      />
      <div className="place" role="radiogroup" aria-label={say.position}>
        {(["top", "middle", "bottom"] as const).flatMap((valign) =>
          (["left", "center", "right"] as const).map((align) => (
            <button
              key={valign + align}
              role="radio"
              aria-checked={slide.align === align && slide.valign === valign}
              aria-label={say[align] + say.comma + say[valign]}
              onClick={() => set({ align, valign })}
            />
          )),
        )}
      </div>
      {/* 再點一次目前的字號就回到自動 */}
      <Options
        label={say.size}
        on={slide.density}
        pick={(d) => set({ density: d === slide.density ? "auto" : d })}
        items={(["S", "M", "L"] as const).map((k) => [k, say[DENSITY[k]], <span className={`size-${k}`}>A</span>])}
      />
    </>
  );
}

/** 拖著的東西：一頁、頁上的一塊，或正文的一段 */
type Held = { page: string } | { piece: Piece } | { blocks: number[] };

type Props = {
  store: DeckStore;
  editor: Editor;
  /** text 是分析時的正文 */
  analysis: Analysis & { text: string };
  asset: Asset;
  current: string | null;
  select: (id: string | null) => void;
  /** 在某一頁後面新增空白頁；null 是最前面 */
  newPage: (after: string | null, page?: Partial<Slide>) => void;
  /** 選圖片檔存進專案，回傳路徑 */
  pickImages: () => Promise<string[]>;
  saveImages: (files: File[]) => Promise<string[]>;
  follow: (href: string) => void;
  fail: (e: unknown) => void;
};

/** 還沒上投影片的段落，編號從這裡起算；較小的是頁的序號 */
const LOOSE = 1e6;

/**
 * 正文右邊的投影片。一段正文放進哪一頁，就和那一頁連成一塊；
 * 還沒放進去的段落旁邊有「＋」，點一下新增一頁，也可以拖到某一頁裡。
 */
export function Slides({ store, editor, analysis, asset, current, select, newPage, pickImages, saveImages, follow, fail }: Props) {
  const { slides } = store;
  const { blocks } = analysis;
  /** 正在為哪一頁重新選擇來源 */
  const [relinking, setRelinking] = useState<string | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  /** ＋ 打開的選單 */
  const [plug, setPlug] = useState<{ blocks: number[]; at: Point } | null>(null);
  const closePlug = useCallback(() => setPlug(null), []);
  const [over, setOver] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  /** 離目前這頁多遠以內的縮圖已經畫出來 */
  const drawn = useGrowing(slides.length, 8);
  /** 選取的字橫跨的好幾段，當成一塊 */
  const [span, setSpan] = useState<number[]>([]);
  const [width, setWidth] = useState(0);
  const adder = useRef<Adder>(null);
  const pane = useRef<HTMLDivElement>(null);
  const plugs = useRef<HTMLDivElement>(null);
  const index = Math.max(0, slides.findIndex((s) => s.id === current));
  const slide = slides[index] as Slide | undefined;
  const linkOf = (id: string) => analysis.links.find((l) => l.id === id);
  const card = (n: number) => pane.current?.querySelector<HTMLElement>(`[data-page="${n}"]`) ?? null;

  useLayoutEffect(() => {
    const el = pane.current!;
    const fit = () => setWidth(Math.max(200, Math.min(el.clientWidth, 760) - 58));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const places = useMemo(() => placesOf(blocks, slides, analysis.links), [analysis, slides]);
  const pages = useMemo(() => places.map((p) => p.page), [places]);
  /** 連續幾段在同一頁就是一塊 */
  const groups = useMemo(() => {
    const out: { id: number; note: boolean; key: number; block: number; start: number; end: number; differs: [number, number][] | null }[] = [];
    blocks.forEach((b, i) => {
      if (!TYPE.has(b.block_type)) return;
      const loose = pages[i] < 0 || relinking !== null;
      const last = out.at(-1);
      if (!loose && last?.id === pages[i] && last.note === places[i].note) last.end = b.end_line;
      else out.push({ id: loose ? LOOSE + i : pages[i], note: places[i].note, key: i, block: i, start: b.start_line, end: b.end_line, differs: loose ? null : [] });
    });
    return out;
  }, [blocks, places, relinking]);
  const loose = groups.filter((g) => g.id >= LOOSE);

  useEffect(() => {
    if (editor.text() === analysis.text) editor.relate(groups);
  }, [editor, analysis, groups]);
  useEffect(() => () => editor.relate([]), [editor]);
  useEffect(() => {
    const choose = () => {
      const lines = editor.text() === analysis.text ? editor.chosen() : null;
      const all = lines ? blocks.flatMap((b, i) => (TYPE.has(b.block_type) && b.start_line <= lines[1] && b.end_line >= lines[0] ? [i] : [])) : [];
      const next = all.length > 1 ? all : [];
      setSpan((old) => (old.join() === next.join() ? old : next));
    };
    choose();
    return editor.watch((edited) => {
      if (edited) return;
      choose();
      const line = editor.line();
      const id = groups.find((g) => g.start <= line && line <= g.end)?.id ?? null;
      setCursor(id);
      // 寫到哪一段，它所在的那一頁就在旁邊
      if (id !== null && id < LOOSE) card(id)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    });
  }, [editor, groups]);

  const hot = over ?? (span.length ? null : cursor) ?? (slide ? index : null);
  useEffect(() => editor.light(hot), [editor, hot, groups]);
  /** 正在看的那一頁 */
  const shown = cursor !== null && cursor < LOOSE ? cursor : slide ? index : -1;
  /** 這一頁在畫面外的出處，往那個方向最近的一處 */
  const goFar = (up: boolean) => {
    const area = editor.scroller.getBoundingClientRect();
    const all = groups.filter((g) => g.id === shown && (up ? editor.span(g.start, g.end).bottom < area.top + 8 : editor.span(g.start, g.end).top > area.bottom - 8));
    const g = up ? all.at(-1) : all[0];
    if (g) editor.show(g.start);
  };
  /** 正文滑到這一頁（或頁上這一塊）的出處，和頁面在同一高度 */
  const seek = (n: number, key?: string) => {
    const i = originOf(blocks, places, n, slides[n], key);
    if (i < 0 || editor.text() !== analysis.text) return;
    const g = key === undefined && groups.find((g) => g.id === n && g.start <= blocks[i].start_line && blocks[i].start_line <= g.end);
    const [from, to] = g ? [g.start, g.end] : [blocks[i].start_line, blocks[i].end_line];
    glide(editor.scroller, () => {
      const page = card(n)?.querySelector(".stage")?.getBoundingClientRect();
      return page && editor.text() === analysis.text ? editor.away(from, to, (page.top + page.bottom) / 2) : 0;
    });
  };
  /** 頁滑到這一欄的正中 */
  const center = (id: string) =>
    glide(pane.current!, () => {
      const page = card(store.slides.findIndex((s) => s.id === id))?.querySelector(".stage")?.getBoundingClientRect();
      const area = pane.current?.getBoundingClientRect();
      return page && area ? (page.top + page.bottom - area.top - area.bottom) / 2 : 0;
    });
  const bonds = useBonds({
    editor,
    pane,
    hot,
    whole: true,
    targets: (p) => (p.id < LOOSE ? [card(p.id)] : []),
    deps: [analysis, slides, current, width, groups, span],
    place: (boxes, area) => {
      const x = area.left + editor.scroller.clientWidth - 36;
      const at = new Map(boxes.map((b) => [b.key, b]));
      for (const e of plugs.current!.children as unknown as HTMLElement[]) {
        if (e.dataset.way) {
          const up = e.dataset.way === "up";
          const far = boxes.some((b) => b.id === shown && (up ? b.bottom < area.top + 8 : b.top > area.bottom - 8));
          e.style.visibility = far ? "visible" : "hidden";
          e.style.transform = `translate(${x + 32}px, ${up ? area.top + 8 : area.bottom - 34}px)`;
          continue;
        }
        if (e.dataset.span) {
          const b = editor.span(blocks[span[0]].start_line, blocks[span.at(-1)!].end_line);
          e.style.visibility = b.bottom > area.top + 30 && b.top < area.bottom - 24 ? "visible" : "hidden";
          e.style.transform = `translate(${x}px, ${Math.max(b.top + 2, area.top + 6)}px)`;
          continue;
        }
        const b = at.get(Number(e.dataset.key));
        const seen = !!b && b.bottom - b.top > 1 && b.top >= area.top - 4 && b.top < area.bottom - 24;
        e.style.visibility = seen ? "visible" : "hidden";
        if (seen) e.style.transform = `translate(${x}px, ${b.top + Math.min(b.bottom - b.top, 30) / 2 - 13}px)`;
      }
    },
  });

  // 換頁時工具會在別處收起、在這裡展開；讓點到的那頁留在原位
  const anchor = useRef<{ id: string; top: number; go?: boolean } | null>(null);
  useLayoutEffect(() => {
    const e = card(index);
    if (!e || !slide) return;
    const from = anchor.current;
    anchor.current = null;
    if (from?.id === slide.id) pane.current!.scrollTop += e.getBoundingClientRect().top - from.top;
    // 先留在原位再滑過去，看得出是點到的那一頁
    if (from?.id !== slide.id || from.go) center(slide.id);
    if (from?.go) seek(index);
  }, [slide?.id, slides.length]);
  // 刪掉一頁後，鍵盤接著在下一頁上
  const handing = useRef(false);
  useLayoutEffect(() => {
    // 撤銷、放映回來時換了頁：鍵盤要跟著到那一頁，下一個鍵才不會動到別頁
    const at = document.activeElement;
    const astray = at?.matches(".thumb") ? at.getAttribute("aria-current") !== "true" : at === document.body && inside.current;
    if (!handing.current && !astray) return;
    handing.current = false;
    (card(index)?.querySelector<HTMLElement>(".thumb") ?? deckRef.current)?.focus({ preventScroll: true });
  }, [slide?.id, slides.length]);
  const inside = useRef(false);
  useEffect(() => {
    const track = (e: FocusEvent) => void (inside.current = !!deckRef.current?.contains(e.target as Node));
    addEventListener("focusin", track);
    return () => removeEventListener("focusin", track);
  }, []);
  const remove = (n: number) => {
    handing.current = true;
    select((slides[n + 1] ?? slides[n - 1])?.id ?? null);
    store.remove(slides[n].id);
  };
  /** 頁自己滑到游標底下時不算滑過；等游標真的動了才算 */
  const pointer = useRef("");
  const resting = useRef("");
  const hover = (e: React.PointerEvent, n: number) => {
    pointer.current = `${e.clientX},${e.clientY}`;
    if (pointer.current !== resting.current) setOver(n);
  };
  const pick = (n: number) => {
    if (slides[n].id === slide?.id) return;
    anchor.current = { id: slides[n].id, top: card(n)!.getBoundingClientRect().top, go: true };
    resting.current = pointer.current;
    setOver(null);
    setCursor(null);
    select(slides[n].id);
  };

  /** 重新選擇來源 */
  const relinkTo = (i: number) => {
    const to = slides.find((s) => s.id === relinking);
    if (to) store.update(to.id, { ...adoptSource(to, blocks[i]), source: sourceOf(blocks[i]) });
    setOver(null);
    setRelinking(null);
  };
  /** 幾段正文放進第 n 頁；null 是合成新的一頁，依正文的順序就位。原本在別頁的會搬過來 */
  const put = (list: number[], n: number | null) => {
    const target = n === null ? null : slides[n];
    let made = "";
    setOver(null);
    store.rework((all) => {
      let next = all;
      for (const i of list) {
        const p = places[i];
        const from = p.page < 0 || p.note || p.loose || slides[p.page] === target ? null : next.find((s) => s.id === slides[p.page].id);
        const patch = from && eject(from, blocks[i], p);
        const left = from && patch && { ...from, ...patch };
        // 只剩自動帶上的章節標題，等於空了
        const bare = !left || (!contentOf(left) && !mediaOf(left).length && !left.notes && (!left.title || left.title === blocks[i].heading_path.at(-1)));
        if (from) next = next.flatMap((s) => (s !== from ? [s] : bare ? [] : [left]));
      }
      if (target) {
        const fresh = list.filter((i) => slides[places[i].page] !== target || places[i].note);
        return next.map((s) => (s.id === target.id ? fresh.reduce((page, i) => ({ ...page, ...inject(page, blocks[i]) }), s) : s));
      }
      const page = store.fresh(gather(list.map((i) => blocks[i])));
      made = page.id;
      const where = (n: number) => (n < 0 ? -1 : next.findIndex((s) => s.id === slides[n].id));
      const before = Math.max(-1, where(pages.slice(0, list[0]).findLast((n) => where(n) >= 0) ?? -1));
      const after = where(pages.slice(list.at(-1)! + 1).find((n) => where(n) >= 0) ?? -1);
      return next.toSpliced(before >= 0 ? before + 1 : after >= 0 ? after : Math.min(index + 1, next.length), 0, page);
    });
    select(made || target!.id);
    if (list.length > 1) editor.unchoose();
  };
  const putNotes = (list: number[], page: Slide) => {
    store.update(page.id, list.reduce((s, i) => (!noteOf(blocks[i]) || holdsNote(s, blocks[i]) ? s : { ...s, ...note(s, blocks[i]) }), page));
    if (list.length > 1) editor.unchoose();
  };
  /** 外面拖來或貼上的圖片，放進某一頁；沒有頁時新開一頁 */
  const takeImages = async (list: FileList | undefined, n: number) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith("image/"));
    setTarget(null);
    if (!files.length) return;
    const names = await saveImages(files);
    if (!names.length) return;
    const page = store.slides[n];
    if (!page) return newPage(slides.at(-1)?.id ?? null, { layout: names.length > 1 ? "grid" : "split", media: names.length > 1 ? names.slice(0, 4) : names[0] });
    store.update(page.id, addImages(page, names));
    select(page.id);
  };
  const files = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const gap = (after: string | null) => (
    <button className="gap" aria-label={say.newSlideHere} title={say.newSlideHere} onClick={() => newPage(after)}>
      ＋
    </button>
  );
  /** 把一塊相連的正文從頁裡拿出來 */
  const takeOut = (g: (typeof groups)[number]) => {
    setOver(null);
    let page: Slide = slides[g.id];
    for (let i = g.block; i < blocks.length && blocks[i].start_line <= g.end; i++) {
      const patch = pages[i] === g.id && (g.note ? dropNote(page, blocks[i], places[i].part) : eject(page, blocks[i], places[i]));
      if (patch === null) return remove(g.id);
      if (patch) page = { ...page, ...patch };
    }
    store.update(page.id, page);
  };
  const deckRef = useRef<HTMLElement>(null);
  /** 在同一頁裡拖著一塊，會放到哪裡 */
  const [landing, setLanding] = useState<Gap | null>(null);
  const grab = useDrag<Held>({
    pane: () => pane.current!,
    spot: (e, x, y, what) => {
      const page = e?.closest<HTMLElement>(".deck li[data-page]");
      // 還在自己那一頁：換到哪一塊前面
      if (page && "piece" in what && slides[Number(page.dataset.page)]?.id === what.piece.page) return `before ${placeAt(page, what.piece.key, x, y)}`;
      return page ? Number(page.dataset.page) : e && !deckRef.current!.contains(e) ? "out" : null;
    },
    over: (what, at) => {
      setTarget(typeof at === "number" ? at : null);
      setLanding(what && "piece" in what && typeof at === "string" && at !== "out" ? { key: what.piece.key, at: Number(at.slice(7)) } : null);
    },
    drop: (what, at) => {
      if (at === null) return;
      if (typeof at === "string" && at !== "out") {
        if (!("piece" in what)) return;
        const { page, key } = what.piece;
        const patch = shift(slides.find((s) => s.id === page)!, key, Number(at.slice(7)));
        return void (patch && store.update(page, patch));
      }
      if ("page" in what) {
        if (at === "out") remove(slides.findIndex((s) => s.id === what.page));
        else store.move(what.page, at);
      } else if ("piece" in what) {
        const from = slides.find((s) => s.id === what.piece.page)!;
        if (at === "out") store.update(from.id, dropPiece(from, what.piece.key));
        else if (slides[at] !== from) store.hand(from.id, slides[at].id, (a, b) => handOver(a, b, what.piece.key));
      } else if (at !== "out") {
        anchor.current = { id: slides[at].id, top: card(at)!.getBoundingClientRect().top };
        put(what.blocks, at);
      }
    },
  });

  return (
    <section
      className="slides"
      ref={deckRef}
      aria-label={say.slides}
      tabIndex={-1}
      // 讓 ⌘Z 在點過這一欄之後作用於投影片
      onPaste={(e) => {
        if ((e.target as Element).closest("input, textarea") && e.clipboardData.types.includes("text/plain")) return;
        if (e.clipboardData.files.length) (e.preventDefault(), void takeImages(e.clipboardData.files, slide ? index : -1));
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !(e.target as Element).matches("input, textarea")) return;
        e.preventDefault();
        card(index)?.querySelector<HTMLElement>(".thumb")?.focus({ preventScroll: true });
      }}
      onPointerDown={(e) => !(e.target as Element).closest("input, textarea, button") && e.currentTarget.focus({ preventScroll: true })}
    >
      <svg className="bonds" ref={bonds} aria-hidden />
      <div className="plugs" ref={plugs} data-relinking={relinking !== null || undefined}>
        {(["up", "down"] as const).map((way) => (
          <div key={way} data-way={way}>
            <button className="far" aria-label={say.toSource} title={say.toSource} onClick={() => goFar(way === "up")}>
              {way === "up" ? "↑" : "↓"}
            </button>
          </div>
        ))}
        {[...(span.length && !relinking ? [span] : []), ...loose.filter((g) => relinking || !span.includes(g.block)).map((g) => [g.block])].map((list) => (
          <div
            key={list.length > 1 ? "span" : list[0]}
            data-key={list[0]}
            data-span={list.length > 1 || undefined}
            onPointerEnter={() => list.length === 1 && setOver(LOOSE + list[0])}
            onPointerLeave={() => setOver(null)}
          >
            <button
              aria-label={relinking ? say.useThis : say.putOnSlide}
              title={relinking ? say.useThis : say.putOnSlide}
              data-open={plug?.blocks.join() === list.join() || undefined}
              onPointerDown={(e) => !relinking && grab(e, { blocks: list }, plainText(blocks[list[0]].source))}
              onClick={(e) => {
                if (relinking) return relinkTo(list[0]);
                // 還沒有投影片時沒有別的去處
                if (!slides.length) return put(list, null);
                const box = e.currentTarget.getBoundingClientRect();
                setPlug({ blocks: list, at: { x: box.right + 6, y: box.top - 8 } });
              }}
            >
              ＋
            </button>
          </div>
        ))}
        {groups.filter((g) => g.id < LOOSE && !span.includes(g.block)).map((g) => (
          <div key={`in-${g.block}`} data-key={g.block} onPointerEnter={() => setOver(g.id)} onPointerLeave={() => setOver(null)}>
            <button className="placed" aria-label={say.takeOut(g.id + 1)} title={say.takeOut(g.id + 1)} onClick={() => takeOut(g)}>
              <span>{g.id + 1}{g.note && <small>{say.notes}</small>}</span>
              <span>✕</span>
            </button>
          </div>
        ))}
      </div>
      {plug && slide && (
        <Popup narrow at={plug.at} label={say.putOnSlide} close={closePlug}>
          {(
            [
              [plug.blocks.length > 1 ? say.asOneSlide : say.asNewSlide, () => put(plug.blocks, null), true],
              [say.onSlide(index + 1), () => put(plug.blocks, index), true],
              [say.inNotes(index + 1), () => putNotes(plug.blocks, slide), plug.blocks.some((i) => noteOf(blocks[i]))],
            ] as const
          ).map(([name, act, can]) => (
            <button key={name} role="menuitem" disabled={!can} onClick={() => (closePlug(), act())}>
              {name}
            </button>
          ))}
        </Popup>
      )}
      <div
        className="deck"
        ref={pane}
        onDragOver={(e) => files(e) && e.preventDefault()}
        onDrop={(e) => files(e) && (e.preventDefault(), void takeImages(e.dataTransfer.files, -1))}
      >
        <ol>
          {slides.map((s, i) => {
            const link = linkOf(s.id);
            const changed = news(link?.status);
            const on = s === slide;
            return (
              <li
                key={s.id}
                data-page={i}
                data-linked={pages.includes(i) || undefined}
                data-hot={i === hot || undefined}
                data-target={i === target || undefined}
                data-status={changed && link!.status}
                onPointerEnter={(e) => hover(e, i)}
                onPointerMove={(e) => hover(e, i)}
                onPointerLeave={() => setOver(null)}
                onDragOver={(e) => files(e) && (e.preventDefault(), setTarget(i))}
                onDragLeave={() => setTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void takeImages(e.dataTransfer.files, i);
                }}
              >
                <div
                  className="thumb"
                  role="button"
                  tabIndex={0}
                  aria-current={on}
                  aria-label={[say.slide(i + 1), s.title, changed].filter(Boolean).join(say.comma)}
                  title={changed}
                  onPointerDown={(e) => !(e.target as Element).closest("textarea, button, input, .text-menu") && grab(e, { page: s.id }, `${i + 1}　${s.title}`)}
                  onClick={() => pick(i)}
                  onKeyDown={(e) => {
                    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
                    if (e.key === "Enter") newPage(s.id);
                    else if (e.key === " ") pick(i);
                    else if (e.key === "Backspace" || e.key === "Delete") remove(i);
                    else if (by && e.altKey) store.move(s.id, i + by);
                    else if (by && slides[i + by]) (pick(i + by), card(i + by)?.querySelector<HTMLElement>(".thumb")?.focus());
                    else return;
                    e.preventDefault();
                  }}
                >
                  <span className="number">{i + 1}</span>
                  {width > 0 && !on && (Math.abs(i - index) < drawn ? (
                    <SlideView slide={s} width={Math.round(width * 0.5)} asset={asset} />
                  ) : (
                    <div className="stage" style={{ width: Math.round(width * 0.5), height: (Math.round(width * 0.5) * 9) / 16 }} />
                  ))}
                  {width > 0 && on && <Current {...{ store, asset, follow, width, adder }} gap={landing} slide={s} grab={(e, p, label) => grab(e, { piece: p }, label)} seek={(key) => seek(i, key)} />}
                </div>
                <button className="toss" aria-label={say.deleteSlideN(i + 1)} title={say.deleteSlide} onClick={() => remove(i)}>
                  ✕
                </button>
                {on && (
                  <Tools
                    {...{ store, asset, fail, link, blocks, pickImages, adder }}
                    slide={s}
                    relinking={relinking === s.id}
                    relink={() => setRelinking(relinking ? null : s.id)}
                  />
                )}
                {gap(s.id)}
              </li>
            );
          })}
        </ol>
        {!slides.length && (
          <button className="add" onClick={() => newPage(null)}>
            {say.newSlide}
          </button>
        )}
      </div>
    </section>
  );
}

/** 一塊內容從一頁搬到另一頁 */
function handOver(from: Slide, to: Slide, key: string): [Partial<Slide>, Partial<Slide>] {
  const add = (text: string): Partial<Slide> => ({ mode: to.mode === "pick" ? "distill" : to.mode, body: [contentOf(to), text].filter(Boolean).join("\n\n") });
  const gain =
    key === "t"
      ? to.title ? add(`**${from.title}**`) : { title: from.title }
      : key[0] === "m"
        ? addImages(to, [mediaOf(from)[Number(key.slice(1))]])
        : add(((u) => u.mark + u.text)(pieces(contentOf(from))[Number(key)]));
  // 記著的來源跟著搬
  const unit = /^\d/.test(key) ? pieces(contentOf(from))[Number(key)] : null;
  const as = unit ? unit.mark + unit.text : key === "t" ? from.title : mediaOf(from)[Number(key.slice(1))];
  const moved = (from.parts ?? []).filter((p) => p.at === (key === "t" ? "title" : unit ? "body" : "media") && (key === "t" || p.as === as));
  if (moved.length) gain.parts = [...(to.parts ?? []), ...moved.map((p) => (key === "t" && to.title ? { ...p, at: "body" as const, as: `**${from.title}**` } : p))];
  return [dropPiece(from, key), gain];
}

/** 目前這頁：連結可以點，內容太多時可以拆開 */
function Current({ store, slide, width, asset, follow, grab, seek, adder, gap }: { gap: Gap | null; seek: (key: string) => void; adder: RefObject<Adder | null>; grab: Grab; store: DeckStore; slide: Slide; width: number; asset: Asset; follow: (href: string) => void }) {
  const [overflow, setOverflow] = useState(false);
  const halves = overflow ? halve(slide) : null;
  return (
    <>
      <div className="canvas">
        <SlideView slide={slide} width={width} asset={asset} onOverflow={setOverflow} follow={follow} />
        <Pieces ref={adder} {...{ slide, width, follow, grab, seek, gap }} update={(patch, key) => store.update(slide.id, patch, key)} everyTitle={(title) => store.updateAll((s) => ({ looks: { ...s.looks, title } }))} />
      </div>
      {overflow && (
        <div className="over" role="status">
          <span>{say.overflow}</span>
          {halves && <button onClick={() => store.split(slide.id, halves)}>{say.splitInTwo}</button>}
        </div>
      )}
    </>
  );
}

type ToolsProps = {
  store: DeckStore;
  slide: Slide;
  link?: Link;
  blocks: Block[];
  asset: Asset;
  pickImages: () => Promise<string[]>;
  adder: RefObject<Adder | null>;
  relinking: boolean;
  relink: () => void;
  fail: (e: unknown) => void;
};

/** 目前這頁下方的文字與版面 */
function Tools(p: ToolsProps) {
  const { store, slide, asset } = p;
  const set = (patch: Partial<Slide>, key?: string) => store.update(slide.id, patch, key);
  const slice = sliceInfo(slide);
  const media = mediaOf(slide);
  const usesMedia = slide.layout === "split" || slide.layout === "grid";
  const setMedia = (list: string[]) => set({ media: list.length > 1 ? list : list[0] });
  const addMedia = async () => {
    const names = await p.pickImages();
    if (names.length) set(addImages(store.slides.find((s) => s.id === slide.id) ?? slide, names));
  };
  const others = store.slides.some((s) => s.color !== slide.color || s.background !== slide.background);

  return (
    <div className="fields">
      <Drift {...p} />
      <div className="tools">
        <Look slide={slide} set={set} />
        <div className="paints">
          {(["color", "background"] as const).map((k) => {
            const name = k === "color" ? say.textColor : say.background;
            const value = slide[k] ?? (k === "color" ? "#1d1e1a" : "#ffffff");
            return (
              <label key={k} className={k} title={name} style={{ "--now": value, "--paper": slide.background ?? "#ffffff" } as React.CSSProperties}>
                <input type="color" aria-label={name} value={value} onChange={(e) => set({ [k]: e.target.value }, k)} />
              </label>
            );
          })}
          {(slide.color || slide.background) && <button onClick={() => set({ color: undefined, background: undefined })}>{say.originalColor}</button>}
          {others && <button onClick={() => store.updateAll({ color: slide.color, background: slide.background })}>{say.onEverySlide}</button>}
        </div>
      </div>
      {slice && <Slice key={`${slice.from}-${slice.to}`} info={slice} apply={(r) => set({ source: { ...slide.source!, slice: r } })} />}
      <div className="media">
        {!slide.title && <button className="outlined" onClick={() => p.adder.current?.add("title")}>{slide.layout === "quote" ? say.attribution : say.title}</button>}
        <button className="outlined" onClick={() => p.adder.current?.add("text")}>{say.textOnly}</button>
        {usesMedia &&
          media.map((m, i) => (
            <span key={i} className="chip">
              <img src={asset(m) ?? ""} alt={m} />
              <button aria-label={say.removeImage(i + 1)} onClick={() => setMedia(media.filter((_, j) => j !== i))}>
                ✕
              </button>
            </span>
          ))}
        {(media.length < 4 || !usesMedia) && (
          <button className="outlined" onClick={() => void addMedia()}>
            {say.image}
          </button>
        )}
      </div>
      <textarea
        className="notes"
        rows={2}
        aria-label={say.notes}
        placeholder={say.notes}
        value={slide.notes}
        onChange={(e) => set({ notes: e.target.value }, "notes")}
      />
    </div>
  );
}

function Slice(p: { info: NonNullable<ReturnType<typeof sliceInfo>>; apply: (s: Record<string, string>) => void }) {
  const { from, to, count, key } = p.info;
  const [a, setA] = useState(String(from));
  const [b, setB] = useState(String(to));
  const commit = () => {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isInteger(x) && Number.isInteger(y) && x >= 1 && y >= x && y <= count) {
      if (x !== from || y !== to) p.apply({ [key]: `${x}-${y}` });
    } else {
      setA(String(from));
      setB(String(to));
    }
  };
  const field = (label: string, value: string, change: (v: string) => void) => (
    <input
      aria-label={label}
      inputMode="numeric"
      value={value}
      onChange={(e) => change(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
  return (
    <div className="slice">
      {say.showLines} {field(say.firstLine, a, setA)} {say.toLine} {field(say.lastLine, b, setB)} {say.ofLines(count)}
    </div>
  );
}

/** 原文變了：左邊是這頁現在的，右邊是正文新的，點哪塊用哪塊 */
function Drift({ store, slide, link, blocks, relinking, relink }: ToolsProps) {
  const status = news(link?.status);
  const block = link?.block != null ? blocks[link.block] : undefined;
  if (!link || !status) return null;
  const update = (patch: Partial<Slide>) => store.update(slide.id, patch);
  if (!block)
    return (
      <div className="bar danger" role="status">
        <span>{status}</span>
        <button aria-pressed={relinking} onClick={relink}>{say.relink}</button>
        <button onClick={() => update(detach(slide))}>{say.keepAsIs}</button>
      </div>
    );
  const second = link.status === "split" ? blocks[link.block! + 1] : undefined;
  const adopt = () => {
    if (!second) return update(adoptSource(slide, block));
    store.split(slide.id, [
      adoptSource(slide, block),
      slide.mode === "distill" ? { ...distillCard(second), title: slide.title, body: "" } : adoptSource(slide, second),
    ]);
  };
  return (
    <Pair
      left={plainText(slide.snapshot)}
      right={[block, second].flatMap((b) => (b ? [plainText(b.source)] : [])).join("\n\n")}
      names={[say.keepSlide, second ? say.takeNewSplit : say.takeNew]}
      choose={(n) => (n ? adopt() : update(repinSource(slide, block)))}
    />
  );
}
