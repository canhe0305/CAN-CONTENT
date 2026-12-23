import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Analysis, Block, Link } from "./api";
import { Pair } from "./Beside";
import { useBonds } from "./bonds";
import {
  ALIGN_NAME, LAYOUT_NAME, VALIGN_NAME, addImages, addNote, adoptSource, contentOf, detach, distillCard, dropNote, eject, halve, inject, mediaOf, noteOf, pickCard, placesOf, pieces, repinSource, sliceInfo, sourceOf,
  type DeckStore, type Density, type Layout, type Slide,
} from "./deck";
import type { Editor } from "./editor";
import { Popup, type Point } from "./Popup";
import { drop as dropPiece, Pieces, type Piece } from "./Pieces";
import { SlideView } from "./SlideView";
import { plainText, type Asset } from "./render";

const DENSITY: Partial<Record<Density, string>> = { S: "小", M: "中", L: "大" };
const TYPE = new Set<Block["block_type"]>(["heading", "paragraph", "list", "code", "table", "quote", "image"]);
const STATUS: Partial<Record<Link["status"], string>> = { modified: "原文已更新", split: "原文已拆段", missing: "原文已移除" };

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
        label="布局"
        on={slide.layout}
        pick={(layout) => set({ layout })}
        items={(Object.keys(SHAPE) as Layout[]).map((k) => [
          k,
          LAYOUT_NAME[k],
          <svg viewBox="0 0 32 22" width="32" height="22" aria-hidden>
            {SHAPE[k].map(([x, y, w, h], i) => (
              <rect key={i} x={x} y={y} width={w} height={h} rx="1" />
            ))}
          </svg>,
        ])}
      />
      <div className="place" role="radiogroup" aria-label="位置">
        {(["top", "middle", "bottom"] as const).flatMap((valign) =>
          (["left", "center", "right"] as const).map((align) => (
            <button
              key={valign + align}
              role="radio"
              aria-checked={slide.align === align && slide.valign === valign}
              aria-label={`${ALIGN_NAME[align]}，${VALIGN_NAME[valign]}`}
              onClick={() => set({ align, valign })}
            />
          )),
        )}
      </div>
      {/* 再點一次目前的字號就回到自動 */}
      <Options
        label="字號"
        on={slide.density}
        pick={(d) => set({ density: d === slide.density ? "auto" : d })}
        items={(["S", "M", "L"] as Density[]).map((k) => [k, DENSITY[k]!, <span className={`size-${k}`}>A</span>])}
      />
    </>
  );
}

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
  const [drag, setDrag] = useState<{ page: string } | { block: number } | { piece: Piece } | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  /** ＋ 打開的選單 */
  const [plug, setPlug] = useState<{ block: number; at: Point } | null>(null);
  const closePlug = useCallback(() => setPlug(null), []);
  const [over, setOver] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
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

  const places = useMemo(() => placesOf(blocks, slides, (s) => linkOf(s.id)?.block), [analysis, slides]);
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
    const locate = () => {
      const line = editor.line();
      setCursor(groups.find((g) => g.start <= line && line <= g.end)?.id ?? null);
    };
    return editor.watch((edited) => !edited && locate());
  }, [editor, groups]);

  const hot = over ?? cursor ?? (slide ? index : null);
  useEffect(() => editor.light(hot), [editor, hot, groups]);
  const bonds = useBonds({
    editor,
    pane,
    hot,
    // 備註就連到備註欄；沒展開的頁連到整頁
    targets: (p) => {
      if (p.id >= LOOSE) return [];
      const page = card(p.id);
      return [(groups.find((g) => g.key === p.key)?.note && page?.querySelector(".notes")) || page];
    },
    deps: [analysis, slides, current, width, groups],
    place: (boxes, area) => {
      const at = new Map(boxes.map((b) => [b.key, b]));
      for (const e of plugs.current!.children as unknown as HTMLElement[]) {
        const b = at.get(Number(e.dataset.key));
        const seen = !!b && b.top >= area.top - 4 && b.top < area.bottom - 24;
        e.style.visibility = seen ? "visible" : "hidden";
        if (seen) e.style.transform = `translate(${area.left + editor.scroller.clientWidth - 36}px, ${b.top + Math.min(b.bottom - b.top, 30) / 2 - 13}px)`;
      }
    },
  });

  // 換頁時工具會在別處收起、在這裡展開；讓點到的那頁留在原位
  const anchor = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const e = card(index);
    if (!e || !slide) return;
    if (anchor.current?.id === slide.id) pane.current!.scrollTop += e.getBoundingClientRect().top - anchor.current.top;
    else e.scrollIntoView?.({ block: "nearest" });
    anchor.current = null;
  }, [slide?.id, slides.length]);
  const remove = (n: number) => {
    select((slides[n + 1] ?? slides[n - 1])?.id ?? null);
    store.remove(slides[n].id);
  };
  const pick = (n: number) => {
    if (slides[n].id === slide?.id) return;
    anchor.current = { id: slides[n].id, top: card(n)!.getBoundingClientRect().top };
    setCursor(null);
    select(slides[n].id);
  };

  /** 新頁依正文的順序就位：接在前一段所在的頁後面 */
  const addPage = (i: number) => {
    const to = relinking && slides.find((s) => s.id === relinking);
    setOver(null);
    if (relinking) {
      if (to) store.update(to.id, { ...adoptSource(to, blocks[i]), source: sourceOf(blocks[i]) });
      return setRelinking(null);
    }
    const before = pages.slice(0, i).findLast((n) => n >= 0);
    const next = pages.slice(i + 1).find((n) => n >= 0);
    const after = before ?? (next ? next - 1 : index);
    select(store.insert([pickCard(blocks[i])], slides[after]?.id));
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
    <button className="gap" aria-label="在這裡新增一頁" title="在這裡新增一頁" onClick={() => newPage(after)}>
      ＋
    </button>
  );
  /** 把一塊相連的正文從頁裡拿出來 */
  const takeOut = (g: (typeof groups)[number]) => {
    setOver(null);
    let page: Slide = slides[g.id];
    const bound = linkOf(page.id)?.block;
    for (let i = g.block; i < blocks.length && blocks[i].start_line <= g.end; i++) {
      const patch = pages[i] === g.id && (g.note ? dropNote(page, blocks[i]) : eject(page, blocks[i], bound === i));
      if (patch === null) return remove(g.id);
      if (patch) page = { ...page, ...patch };
    }
    store.update(page.id, page);
  };
  // 頁或頁上的一塊，拖到投影片以外放開就是拿掉
  const deckRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drag || "block" in drag) return;
    const outside = (e: DragEvent) => !deckRef.current!.contains(e.target as Node);
    const allow = (e: DragEvent) => outside(e) && (e.preventDefault(), e.stopPropagation());
    const release = (e: DragEvent) => {
      if (!outside(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if ("page" in drag) remove(slides.findIndex((s) => s.id === drag.page));
      else {
        const s = slides.find((x) => x.id === drag.piece.page);
        if (s) store.update(s.id, dropPiece(s, drag.piece.key));
      }
      setDrag(null);
    };
    addEventListener("dragover", allow, true);
    addEventListener("drop", release, true);
    return () => {
      removeEventListener("dragover", allow, true);
      removeEventListener("drop", release, true);
    };
  }, [drag, slides]);
  const drop = (n: number) => {
    if (drag && "page" in drag) store.move(drag.page, n);
    else if (drag && "piece" in drag) {
      if (drag.piece.page !== slides[n].id) store.hand(drag.piece.page, slides[n].id, (from, to) => handOver(from, to, drag.piece.key));
    } else if (drag) {
      store.update(slides[n].id, inject(slides[n], blocks[drag.block]));
      pick(n);
    }
    setDrag(null);
    setTarget(null);
  };

  return (
    <section
      className="slides"
      ref={deckRef}
      data-dragging={(drag && !("block" in drag)) || undefined}
      aria-label="投影片"
      tabIndex={-1}
      // 讓 ⌘Z 在點過這一欄之後作用於投影片
      onPaste={(e) => {
        if ((e.target as Element).closest("input, textarea") && e.clipboardData.types.includes("text/plain")) return;
        if (e.clipboardData.files.length) (e.preventDefault(), void takeImages(e.clipboardData.files, slide ? index : -1));
      }}
      onPointerDown={(e) => !(e.target as Element).closest("input, textarea, button") && e.currentTarget.focus({ preventScroll: true })}
    >
      <svg className="bonds" ref={bonds} aria-hidden />
      <div className="plugs" ref={plugs} data-relinking={relinking !== null || undefined}>
        {loose.map((g) => (
          <div key={g.id} data-key={g.block} onPointerEnter={() => setOver(g.id)} onPointerLeave={() => setOver(null)}>
            <button
              aria-label={relinking ? "改用這一段" : "放進投影片"}
              title={relinking ? "改用這一段" : "放進投影片"}
              data-open={plug?.block === g.block || undefined}
              draggable={!relinking}
              onDragStart={(e) => (setDrag({ block: g.block }), e.dataTransfer.setData("text/plain", ""))}
              onDragEnd={() => (setDrag(null), setTarget(null))}
              onClick={(e) => {
                // 還沒有投影片時沒有別的去處
                if (relinking || !slides.length) return addPage(g.block);
                const box = e.currentTarget.getBoundingClientRect();
                setPlug({ block: g.block, at: { x: box.right + 6, y: box.top - 8 } });
              }}
            >
              ＋
            </button>
          </div>
        ))}
        {groups.filter((g) => g.id < LOOSE).map((g) => (
          <div key={`in-${g.block}`} data-key={g.block} onPointerEnter={() => setOver(g.id)} onPointerLeave={() => setOver(null)}>
            <button className="placed" aria-label={`從第 ${g.id + 1} 頁拿出來`} title={`從第 ${g.id + 1} 頁拿出來`} onClick={() => takeOut(g)}>
              <span>{g.id + 1}{g.note && <small>備註</small>}</span>
              <span>✕</span>
            </button>
          </div>
        ))}
      </div>
      {plug && slide && (
        <Popup narrow at={plug.at} label="放進投影片" close={closePlug}>
          {(
            [
              ["新的一頁", () => addPage(plug.block)],
              [`第 ${index + 1} 頁的內容`, () => store.update(slide.id, inject(slide, blocks[plug.block]))],
              [`第 ${index + 1} 頁的備註`, () => store.update(slide.id, addNote(slide, noteOf(blocks[plug.block])))],
            ] as const
          ).map(([name, act]) => (
            <button key={name} role="menuitem" disabled={name.endsWith("備註") && !noteOf(blocks[plug.block])} onClick={() => (closePlug(), act())}>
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
        <ol data-dropping={(drag && "block" in drag) || undefined}>
          {slides.map((s, i) => {
            const link = linkOf(s.id);
            const news = link && STATUS[link.status];
            const on = s === slide;
            return (
              <li
                key={s.id}
                data-page={i}
                data-linked={pages.includes(i) || undefined}
                data-hot={i === hot || undefined}
                data-target={i === target || undefined}
                data-status={news ? link.status : undefined}
                onPointerEnter={() => setOver(i)}
                onPointerLeave={() => setOver(null)}
                onDragOver={(e) => (drag || files(e)) && (e.preventDefault(), setTarget(i))}
                onDragLeave={() => setTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (files(e)) void takeImages(e.dataTransfer.files, i);
                  else drop(i);
                }}
              >
                <div
                  className="thumb"
                  role="button"
                  tabIndex={0}
                  draggable
                  aria-current={on}
                  aria-label={[`第 ${i + 1} 頁`, s.title, news].filter(Boolean).join("，")}
                  title={news}
                  onDragStart={(e) => (setDrag({ page: s.id }), e.dataTransfer.setData("text/plain", ""))}
                  onDragEnd={() => (setDrag(null), setTarget(null))}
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
                  {width > 0 && !on && <SlideView slide={s} width={Math.round(width * 0.5)} asset={asset} />}
                  {width > 0 && on && <Current {...{ store, asset, follow, width }} slide={s} drag={(p) => setDrag(p && { piece: p })} />}
                </div>
                <button className="toss" aria-label={`刪除第 ${i + 1} 頁`} title="刪除這一頁" onClick={() => remove(i)}>
                  ✕
                </button>
                {on && (
                  <Tools
                    {...{ store, asset, fail, link, blocks, pickImages }}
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
            新增一頁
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
  return [dropPiece(from, key), gain];
}

/** 目前這頁：連結可以點，內容太多時可以拆開 */
function Current({ store, slide, width, asset, follow, drag }: { drag: (p: Piece | null) => void; store: DeckStore; slide: Slide; width: number; asset: Asset; follow: (href: string) => void }) {
  const [overflow, setOverflow] = useState(false);
  const halves = overflow ? halve(slide) : null;
  return (
    <>
      <div className="canvas">
        <SlideView slide={slide} width={width} asset={asset} onOverflow={setOverflow} follow={follow} />
        <Pieces {...{ slide, width, follow, drag }} update={(patch, key) => store.update(slide.id, patch, key)} everyTitle={(title) => store.updateAll((s) => ({ looks: { ...s.looks, title } }))} />
      </div>
      {overflow && (
        <div className="over" role="status">
          <span>超出畫面</span>
          {halves && <button onClick={() => store.split(slide.id, halves)}>拆成兩頁</button>}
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
            const name = k === "color" ? "文字色" : "底色";
            const value = slide[k] ?? (k === "color" ? "#1d1e1a" : "#ffffff");
            return (
              <label key={k} className={k} title={name} style={{ "--now": value, "--paper": slide.background ?? "#ffffff" } as React.CSSProperties}>
                <input type="color" aria-label={name} value={value} onChange={(e) => set({ [k]: e.target.value }, k)} />
              </label>
            );
          })}
          {(slide.color || slide.background) && <button onClick={() => set({ color: undefined, background: undefined })}>原色</button>}
          {others && <button onClick={() => store.updateAll({ color: slide.color, background: slide.background })}>每頁都用</button>}
        </div>
      </div>
      <input
        className="title"
        autoFocus={!slide.title && !contentOf(slide) && !media.length}
        aria-label={slide.layout === "quote" ? "出處" : "標題"}
        placeholder={slide.layout === "quote" ? "出處" : "標題"}
        value={slide.title}
        onChange={(e) => set({ title: e.target.value }, "title")}
      />
      {!(slide.mode === "pick" && slide.source?.block_type === "heading") && (
        <textarea
          rows={3}
          aria-label="內容"
          placeholder="內容"
          value={contentOf(slide)}
          // 原文上屏的頁一動手改，就成為自己的內容；原文收進備註，仍追蹤它的更新
          onChange={(e) =>
            set({ body: e.target.value, ...(slide.mode === "pick" && { mode: "distill", notes: slide.notes || slide.snapshot }) }, "body")
          }
        />
      )}
      {slice && <Slice key={`${slice.from}-${slice.to}`} info={slice} apply={(r) => set({ source: { ...slide.source!, slice: r } })} />}
      <div className="media">
        {usesMedia &&
          media.map((m, i) => (
            <span key={i} className="chip">
              <img src={asset(m) ?? ""} alt={m} />
              <button aria-label={`移除圖片 ${i + 1}`} onClick={() => setMedia(media.filter((_, j) => j !== i))}>
                ✕
              </button>
            </span>
          ))}
        {(media.length < 4 || !usesMedia) && (
          <button className="outlined" onClick={() => void addMedia()}>
            加入圖片
          </button>
        )}
      </div>
      <textarea
        className="notes"
        rows={2}
        aria-label="備註"
        placeholder="備註"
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
      顯示第 {field("起始行", a, setA)} 至 {field("結束行", b, setB)} 行，共 {count} 行
    </div>
  );
}

/** 原文變了：左邊是這頁現在的，右邊是正文新的，點哪塊用哪塊 */
function Drift({ store, slide, link, blocks, relinking, relink }: ToolsProps) {
  const status = link && STATUS[link.status];
  const block = link?.block != null ? blocks[link.block] : undefined;
  if (!status) return null;
  const update = (patch: Partial<Slide>) => store.update(slide.id, patch);
  if (!block)
    return (
      <div className="bar danger" role="status">
        <span>{status}</span>
        <button aria-pressed={relinking} onClick={relink}>重新關聯</button>
        <button onClick={() => update(detach(slide))}>保留</button>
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
      names={["保留這頁的內容", second ? "採用新的正文，拆成兩頁" : "採用新的正文"]}
      choose={(n) => (n ? adopt() : update(repinSource(slide, block)))}
    />
  );
}
