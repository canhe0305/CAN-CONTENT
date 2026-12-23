import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Analysis, type Block, type Link } from "./api";
import { Pair } from "./Beside";
import {
  ALIGN_NAME, LAYOUT_NAME, VALIGN_NAME, adoptSource, contentOf, detach, distillCard, halve, holds, inject, mediaOf, pickCard, repinSource, sliceInfo, sourceOf,
  type DeckStore, type Density, type Layout, type Slide,
} from "./deck";
import { SlideView } from "./SlideView";
import { plainText, renderMarkdown, type Asset } from "./render";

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
  analysis: Analysis;
  asset: Asset;
  current: string | null;
  select: (id: string | null) => void;
  follow: (href: string) => void;
  present: () => void;
  fail: (e: unknown) => void;
};

export function Slides({ store, analysis, asset, current, select, follow, present, fail }: Props) {
  const { slides } = store;
  const [picking, setPicking] = useState(false);
  /** 正在為哪一頁重新選擇來源 */
  const [relinking, setRelinking] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const index = Math.max(0, slides.findIndex((s) => s.id === current));
  const slide = slides[index] as Slide | undefined;
  const linkOf = (id: string) => analysis.links.find((l) => l.id === id);
  const showPicker = picking || relinking !== null || (!slides.length && analysis.blocks.length > 0);

  const add = (card: Partial<Slide>) => select(store.insert([card], slide?.id));
  const choose = (b: Block, how: How) => {
    const target = relinking && slides.find((s) => s.id === relinking);
    if (target) {
      store.update(target.id, { ...adoptSource(target, b), source: sourceOf(b) });
      setRelinking(null);
    } else if (how === "here" && slide) store.update(slide.id, inject(slide, b));
    else add(pickCard(b));
  };

  return (
    <div className="slides">
      <nav className="rail" aria-label="投影片">
        <div className="tabs" role="group">
          <button aria-pressed={!showPicker} onClick={() => (setPicking(false), setRelinking(null))}>
            頁面
          </button>
          <button aria-pressed={showPicker} onClick={() => setPicking(true)}>
            正文
          </button>
        </div>
        {showPicker ? (
          <Picker blocks={analysis.blocks} slides={slides} current={slide} asset={asset} relinking={relinking !== null} choose={choose} select={select} />
        ) : (
          <>
            <ol>
              {slides.map((s, i) => {
                const status = linkOf(s.id)?.status;
                const news = status && STATUS[status];
                return (
                  <li
                    key={s.id}
                    data-status={news ? status : undefined}
                    draggable
                    onDragStart={(e) => (setDrag(s.id), e.dataTransfer.setData("text/plain", s.id))}
                    onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => drag && e.preventDefault()}
                    onDrop={(e) => (e.preventDefault(), drag && store.move(drag, i), setDrag(null))}
                  >
                    <button
                      className="thumb"
                      aria-current={s === slide}
                      aria-label={[`第 ${i + 1} 頁`, s.title, news].filter(Boolean).join("，")}
                      title={news}
                      onClick={() => select(s.id)}
                      onKeyDown={(e) => {
                        const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
                        if (!by) return;
                        e.preventDefault();
                        if (e.altKey) store.move(s.id, i + by);
                        else {
                          const next = slides[i + by];
                          if (next) select(next.id);
                          const li = e.currentTarget.closest("ol")!.children[i + by];
                          li?.querySelector("button")?.focus();
                        }
                      }}
                    >
                      <span className="number">{i + 1}</span>
                      <SlideView slide={s} width={176} asset={asset} />
                    </button>
                  </li>
                );
              })}
            </ol>
            <button className="add" aria-label="新增空白頁" onClick={() => add(slides.length ? {} : { layout: "cover", valign: "middle" })}>
              ＋
            </button>
          </>
        )}
      </nav>
      {slide ? (
        <Workspace
          key={slide.id}
          {...{ store, slide, asset, follow, present, fail }}
          position={`${index + 1} / ${slides.length}`}
          link={linkOf(slide.id)}
          blocks={analysis.blocks}
          relink={() => setRelinking(slide.id)}
          removed={() => select((slides[index + 1] ?? slides[index - 1])?.id ?? null)}
          select={select}
        />
      ) : (
        <div className="welcome">
          <button className="primary" onClick={() => add({ layout: "cover", valign: "middle" })}>
            新增封面
          </button>
        </div>
      )}
    </div>
  );
}

type How = "here" | "new";
type PickerProps = {
  blocks: Block[];
  slides: Slide[];
  current?: Slide;
  asset: Asset;
  relinking: boolean;
  choose: (b: Block, how: How) => void;
  select: (id: string) => void;
};

/** 點一段就放進目前這頁；有顏色的已經在這頁上，數字是它所在的別頁 */
function Picker({ blocks, slides, current, asset, relinking, choose, select }: PickerProps) {
  return (
    <ul className="picker">
      {blocks.filter((b) => TYPE.has(b.block_type)).map((b, i) => {
        const here = !relinking && !!current && holds(current, b);
        const at = here || relinking ? -1 : slides.findIndex((s) => holds(s, b));
        return (
          <li key={i} data-type={b.block_type} data-on={here || undefined}>
            <button className="block" disabled={here} onClick={() => choose(b, current ? "here" : "new")}>
              {b.block_type === "image" ? (
                <div dangerouslySetInnerHTML={{ __html: renderMarkdown(b.source, asset) }} />
              ) : (
                <span>{b.heading?.text ?? plainText(b.source).slice(0, 90)}</span>
              )}
            </button>
            {at >= 0 && (
              <button className="corner" aria-label={`前往第 ${at + 1} 頁`} onClick={() => select(slides[at].id)}>
                {at + 1}
              </button>
            )}
            {at < 0 && !here && !relinking && current && (
              <button className="corner" aria-label="另開新頁" title="另開新頁" onClick={() => choose(b, "new")}>
                ＋
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type WorkspaceProps = {
  store: DeckStore;
  slide: Slide;
  link?: Link;
  blocks: Block[];
  asset: Asset;
  position: string;
  follow: (href: string) => void;
  present: () => void;
  relink: () => void;
  removed: () => void;
  select: (id: string) => void;
  fail: (e: unknown) => void;
};

function Workspace(p: WorkspaceProps) {
  const { store, slide, asset } = p;
  const [overflow, setOverflow] = useState(false);
  const [width, setWidth] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<Slide>, key?: string) => store.update(slide.id, patch, key);

  useEffect(() => {
    const el = canvas.current!;
    const fit = () => setWidth(Math.max(200, Math.floor(Math.min(el.clientWidth, (el.clientHeight * 16) / 9))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const halves = overflow ? halve(slide) : null;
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
    <section className="workspace">
      <div className="tools">
        <Look slide={slide} set={set} />
        <span className="position">{p.position}</span>
        <button onClick={() => (p.removed(), store.remove(slide.id))}>刪除</button>
        <button className="primary" onClick={p.present}>
          放映
        </button>
      </div>
      <Drift {...p} />
      {overflow && (
        <div className="bar warn" role="status">
          <span>超出畫面</span>
          {halves && <button onClick={() => store.split(slide.id, halves)}>拆成兩頁</button>}
        </div>
      )}
      <div className="canvas" ref={canvas}>
        {width > 0 && (
          <SlideView slide={slide} width={width} asset={asset} onOverflow={setOverflow} follow={p.follow} />
        )}
      </div>
      <div className="fields">
        <input
          className="title"
          aria-label={slide.layout === "quote" ? "出處" : "標題"}
          placeholder={slide.layout === "quote" ? "出處" : "標題"}
          value={slide.title}
          onChange={(e) => set({ title: e.target.value }, "title")}
        />
        {!(slide.mode === "pick" && slide.source?.block_type === "heading") && (
          <textarea
            rows={4}
            aria-label="內容"
            placeholder="內容"
            value={contentOf(slide)}
            // 原文上屏的頁一動手改，就成為自己的內容；原文收進備註，仍追蹤它的更新
            onChange={(e) =>
              set({ body: e.target.value, ...(slide.mode === "pick" && { mode: "distill", notes: slide.notes || slide.snapshot }) }, "body")
            }
          />
        )}
        {slice && (
          <Slice key={`${slice.from}-${slice.to}`} info={slice} apply={(r) => set({ source: { ...slide.source!, slice: r } })} />
        )}
        {usesMedia && (
          <div className="media">
            圖片
            {media.map((m, i) => (
              <span key={i} className="chip">
                <img src={asset(m) ?? ""} alt={m} />
                <button aria-label={`移除圖片 ${i + 1}`} onClick={() => setMedia(media.filter((_, j) => j !== i))}>
                  移除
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
    </section>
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
function Drift({ store, slide, link, blocks, relink }: WorkspaceProps) {
  const status = link && STATUS[link.status];
  const block = link?.block != null ? blocks[link.block] : undefined;
  if (!status) return null;
  const update = (patch: Partial<Slide>) => store.update(slide.id, patch);
  if (!block)
    return (
      <div className="bar danger" role="status">
        <span>{status}</span>
        <button onClick={relink}>重新關聯</button>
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
