import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Analysis, type Block, type Link } from "./api";
import { Pair } from "./Beside";
import { useBonds } from "./bonds";
import {
  ALIGN_NAME, LAYOUT_NAME, VALIGN_NAME, adoptSource, contentOf, detach, distillCard, halve, holds, inject, mediaOf, pickCard, repinSource, sliceInfo, sourceOf,
  type DeckStore, type Density, type Layout, type Slide,
} from "./deck";
import type { Editor } from "./editor";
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
  follow: (href: string) => void;
  fail: (e: unknown) => void;
};

/** 還沒上投影片的段落，編號從這裡起算；較小的是頁的序號 */
const LOOSE = 1e6;

/**
 * 正文右邊的投影片。一段正文放進哪一頁，就和那一頁連成一塊；
 * 還沒放進去的段落旁邊有「＋」，點一下新增一頁，也可以拖到某一頁裡。
 */
export function Slides({ store, editor, analysis, asset, current, select, follow, fail }: Props) {
  const { slides } = store;
  const { blocks } = analysis;
  /** 正在為哪一頁重新選擇來源 */
  const [relinking, setRelinking] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ page: string } | { block: number } | null>(null);
  const [target, setTarget] = useState<number | null>(null);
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

  /** 每一段所在的頁：先看哪頁取自這一段（原文改過的也算），再看哪頁含有它；都有時目前這頁優先 */
  const pages = useMemo(
    () =>
      blocks.map((b, i) => {
        for (const on of [(s: Slide) => linkOf(s.id)?.block === i, (s: Slide) => holds(s, b)]) {
          const at = slide && on(slide) ? index : slides.findIndex(on);
          if (at >= 0) return at;
        }
        return -1;
      }),
    [analysis, slides, index],
  );
  /** 連續幾段在同一頁就是一塊 */
  const groups = useMemo(() => {
    const out: { id: number; block: number; start: number; end: number; differs: [number, number][] | null; label?: string }[] = [];
    blocks.forEach((b, i) => {
      if (!TYPE.has(b.block_type)) return;
      const loose = pages[i] < 0 || relinking !== null;
      const last = out.at(-1);
      if (!loose && last?.id === pages[i]) last.end = b.end_line;
      else out.push({ id: loose ? LOOSE + i : pages[i], block: i, start: b.start_line, end: b.end_line, differs: loose ? null : [], label: loose ? undefined : String(pages[i] + 1) });
    });
    return out;
  }, [blocks, pages, relinking]);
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
    targets: (p) => (p.id < LOOSE ? [card(p.id)] : []),
    deps: [analysis, slides, current, width, groups],
    place: (boxes, area) => {
      const at = new Map(boxes.map((b) => [b.id, b]));
      for (const e of plugs.current!.children as unknown as HTMLElement[]) {
        const b = at.get(Number(e.dataset.id));
        const seen = !!b && b.top >= area.top - 4 && b.top < area.bottom - 24;
        e.style.visibility = seen ? "visible" : "hidden";
        if (seen) e.style.transform = `translate(${area.right - 36}px, ${b.top + Math.min(b.bottom - b.top, 30) / 2 - 13}px)`;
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
  const pick = (n: number) => {
    if (slides[n].id === slide?.id) return;
    anchor.current = { id: slides[n].id, top: card(n)!.getBoundingClientRect().top };
    setCursor(null);
    select(slides[n].id);
  };

  const add = (page: Partial<Slide>) => select(store.insert([page], slide?.id));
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
  const drop = (n: number) => {
    if (drag && "page" in drag) store.move(drag.page, n);
    else if (drag) {
      store.update(slides[n].id, inject(slides[n], blocks[drag.block]));
      pick(n);
    }
    setDrag(null);
    setTarget(null);
  };

  return (
    <section
      className="slides"
      aria-label="投影片"
      tabIndex={-1}
      // 讓 ⌘Z 在點過這一欄之後作用於投影片
      onPointerDown={(e) => !(e.target as Element).closest("input, textarea, button") && e.currentTarget.focus({ preventScroll: true })}
    >
      <svg className="bonds" ref={bonds} aria-hidden />
      <div className="plugs" ref={plugs} data-relinking={relinking !== null || undefined}>
        {loose.map((g) => (
          <div key={g.id} data-id={g.id} onPointerEnter={() => setOver(g.id)} onPointerLeave={() => setOver(null)}>
            <button
              aria-label={relinking ? "改用這一段" : "新增一頁"}
              title={relinking ? "改用這一段" : "新增一頁"}
              draggable={!relinking}
              onDragStart={(e) => (setDrag({ block: g.block }), e.dataTransfer.setData("text/plain", ""))}
              onDragEnd={() => (setDrag(null), setTarget(null))}
              onClick={() => addPage(g.block)}
            >
              ＋
            </button>
          </div>
        ))}
      </div>
      <div className="deck" ref={pane}>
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
                onDragOver={(e) => drag && (e.preventDefault(), setTarget(i))}
                onDragLeave={() => setTarget(null)}
                onDrop={(e) => (e.preventDefault(), drop(i))}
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
                    if (e.key === "Enter" || e.key === " ") pick(i);
                    else if (by && e.altKey) store.move(s.id, i + by);
                    else if (by && slides[i + by]) (pick(i + by), card(i + by)?.querySelector<HTMLElement>(".thumb")?.focus());
                    else return;
                    e.preventDefault();
                  }}
                >
                  <span className="number">{i + 1}</span>
                  {width > 0 && !on && <SlideView slide={s} width={Math.round(width * 0.5)} asset={asset} />}
                  {width > 0 && on && <Current {...{ store, asset, follow, width }} slide={s} />}
                </div>
                {on && (
                  <Tools
                    {...{ store, asset, fail, link, blocks }}
                    slide={s}
                    relinking={relinking === s.id}
                    relink={() => setRelinking(relinking ? null : s.id)}
                    remove={() => (select((slides[i + 1] ?? slides[i - 1])?.id ?? null), store.remove(s.id))}
                  />
                )}
              </li>
            );
          })}
        </ol>
        <button className="add" aria-label="新增空白頁" onClick={() => add(slides.length ? {} : { layout: "cover", valign: "middle" })}>
          ＋
        </button>
      </div>
    </section>
  );
}

/** 目前這頁：連結可以點，內容太多時可以拆開 */
function Current({ store, slide, width, asset, follow }: { store: DeckStore; slide: Slide; width: number; asset: Asset; follow: (href: string) => void }) {
  const [overflow, setOverflow] = useState(false);
  const halves = overflow ? halve(slide) : null;
  return (
    <>
      <SlideView slide={slide} width={width} asset={asset} onOverflow={setOverflow} follow={follow} />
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
  relinking: boolean;
  relink: () => void;
  remove: () => void;
  fail: (e: unknown) => void;
};

/** 目前這頁下方的文字與版面 */
function Tools(p: ToolsProps) {
  const { store, slide, asset } = p;
  const set = (patch: Partial<Slide>, key?: string) => store.update(slide.id, patch, key);
  const slice = sliceInfo(slide);
  const media = mediaOf(slide);
  const usesMedia = slide.layout === "split" || slide.layout === "grid";
  const maxMedia = slide.layout === "grid" ? 4 : 1;
  const setMedia = (list: string[]) => set({ media: list.length > 1 ? list : list[0] });

  const addMedia = async () => {
    try {
      const path = await pickFile({
        title: "選擇圖片",
        filters: [{ name: "圖片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
      });
      if (!path) return;
      const name = await api.importFile(path);
      setMedia(maxMedia === 1 ? [name] : [...media, name]);
    } catch (e) {
      p.fail(e);
    }
  };

  return (
    <div className="fields">
      <Drift {...p} />
      <div className="tools">
        <Look slide={slide} set={set} />
        <button className="remove" onClick={p.remove}>
          刪除
        </button>
      </div>
      <input
        className="title"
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
      {usesMedia && (
        <div className="media">
          {media.map((m, i) => (
            <span key={i} className="chip">
              <img src={asset(m) ?? ""} alt={m} />
              <button aria-label={`移除圖片 ${i + 1}`} onClick={() => setMedia(media.filter((_, j) => j !== i))}>
                ✕
              </button>
            </span>
          ))}
          {(media.length < maxMedia || maxMedia === 1) && (
            <button className="outlined" onClick={() => void addMedia()}>
              {maxMedia === 1 && media.length ? "更換圖片" : "加入圖片"}
            </button>
          )}
        </div>
      )}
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
