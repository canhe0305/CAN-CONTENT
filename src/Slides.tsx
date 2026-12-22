import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api, type Analysis, type Block, type Link } from "./api";
import { CompareTexts } from "./Compare";
import {
  ALIGN_NAME, LAYOUT_NAME, VALIGN_NAME, adoptSource, detach, distillCard, halve, holds, inject, mediaOf, pickCard, repinSource, sliceInfo, sourceOf,
  type DeckStore, type Density, type Slide,
} from "./deck";
import { SlideView } from "./SlideView";
import { plainText, type Asset } from "./render";

const DENSITY: Record<Density, string> = { auto: "自動", L: "大", M: "中", S: "小" };
const TYPE: Partial<Record<Block["block_type"], string>> = {
  heading: "標題", paragraph: "段落", list: "列表", code: "程式碼", table: "表格", quote: "引用", image: "圖片",
};
const BADGE: Partial<Record<Link["status"], string>> = {
  modified: "原文已更新", split: "原文已拆段", missing: "源段落已移除",
};

function Choice<T extends string>(p: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <label className="choice">
      {p.label}
      <select value={p.value} onChange={(e) => p.onChange(e.target.value as T)}>
        {(Object.keys(p.options) as T[]).map((k) => (
          <option key={k} value={k}>
            {p.options[k]}
          </option>
        ))}
      </select>
    </label>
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
  const showPicker = picking || relinking !== null;

  const add = (card: Partial<Slide>) => select(store.insert([card], slide?.id));
  const choose = (b: Block, how: How) => {
    const target = relinking && slides.find((s) => s.id === relinking);
    if (target) {
      store.update(target.id, { ...adoptSource(target, b), source: sourceOf(b) });
      setRelinking(null);
    } else if (how === "here" && slide) store.update(slide.id, inject(slide, b));
    else add(how === "distill" ? distillCard(b) : pickCard(b));
  };

  return (
    <div className="slides">
      <nav className="rail" aria-label="投影片">
        <div className="tabs" role="group">
          <button aria-pressed={!showPicker} onClick={() => (setPicking(false), setRelinking(null))}>
            頁面
          </button>
          <button aria-pressed={showPicker} onClick={() => setPicking(true)}>
            從正文加入
          </button>
        </div>
        {showPicker ? (
          <Picker blocks={analysis.blocks} slides={slides} current={slide} relinking={relinking !== null} choose={choose} select={select} />
        ) : (
          <>
            <ol>
              {slides.map((s, i) => {
                const badge = BADGE[linkOf(s.id)?.status ?? "matched"];
                return (
                  <li
                    key={s.id}
                    draggable
                    onDragStart={(e) => (setDrag(s.id), e.dataTransfer.setData("text/plain", s.id))}
                    onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => drag && e.preventDefault()}
                    onDrop={(e) => (e.preventDefault(), drag && store.move(drag, i), setDrag(null))}
                  >
                    <button
                      className="thumb"
                      aria-current={s === slide}
                      aria-label={`第 ${i + 1} 頁 ${s.title}`}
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
                    {badge && <span className={`badge ${linkOf(s.id)!.status}`}>{badge}</span>}
                  </li>
                );
              })}
            </ol>
            <button className="add" onClick={() => add(slides.length ? {} : { layout: "cover", valign: "middle" })}>
              新增空白頁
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
          <h1>還沒有投影片</h1>
          <p>從正文挑段落上屏，或先放一頁空白封面。加入第一頁後才會建立 slides.json。</p>
          <button className="primary" onClick={() => setPicking(true)} disabled={!analysis.blocks.length}>
            從正文加入
          </button>{" "}
          <button className="outlined" onClick={() => add({ layout: "cover", valign: "middle" })}>
            新增封面
          </button>
        </div>
      )}
    </div>
  );
}

type How = "here" | "new" | "distill";
type PickerProps = {
  blocks: Block[];
  slides: Slide[];
  current?: Slide;
  relinking: boolean;
  choose: (b: Block, how: How) => void;
  select: (id: string) => void;
};

function Picker({ blocks, slides, current, relinking, choose, select }: PickerProps) {
  const items = blocks.filter((b) => TYPE[b.block_type]);
  if (!items.length) return <p className="empty">正文還沒有內容</p>;
  return (
    <>
      <p className="empty">
        {relinking ? "選一個段落作為新的來源" : current ? `目前在第 ${slides.indexOf(current) + 1} 頁` : "選一段作為第一頁"}
      </p>
      <ul className="picker">
        {items.map((b, i) => {
          const here = !!current && holds(current, b);
          const at = here ? slides.indexOf(current) : slides.findIndex((s) => holds(s, b));
          return (
            <li key={i} data-type={b.block_type}>
              <small>
                {TYPE[b.block_type]}
                {at >= 0 && (here ? "，已在這一頁" : `，已在第 ${at + 1} 頁`)}
              </small>
              <span>{b.heading?.text ?? plainText(b.source).slice(0, 90)}</span>
              <div>
                {relinking ? (
                  <button onClick={() => choose(b, "here")}>選這段</button>
                ) : (
                  <>
                    {current && !here && <button onClick={() => choose(b, "here")}>加入這一頁</button>}
                    {at < 0 && <button onClick={() => choose(b, "new")}>另開新頁</button>}
                    {at >= 0 && !here && <button onClick={() => select(slides[at].id)}>前往該頁</button>}
                    {at < 0 && ["paragraph", "list", "quote"].includes(b.block_type) && (
                      <button onClick={() => choose(b, "distill")} title="另開新頁，原文放進備註，自己寫上屏要點">
                        提煉
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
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
        <Choice label="布局" value={slide.layout} options={LAYOUT_NAME} onChange={(layout) => set({ layout })} />
        <Choice label="水平" value={slide.align} options={ALIGN_NAME} onChange={(align) => set({ align })} />
        <Choice label="垂直" value={slide.valign} options={VALIGN_NAME} onChange={(valign) => set({ valign })} />
        <Choice label="字號" value={slide.density} options={DENSITY} onChange={(density) => set({ density })} />
        <span className="position">{p.position}</span>
        <button onClick={() => (p.removed(), store.remove(slide.id))}>刪除</button>
        <button className="primary" onClick={p.present}>
          放映
        </button>
      </div>
      <Drift {...p} />
      {overflow && (
        <div className="bar warn" role="status">
          <span>內容超出畫面。{slide.density === "auto" ? "字號已到 18pt 下限，不會再縮小。" : "目前鎖定了字號。"}</span>
          {halves ? (
            <button onClick={() => store.split(slide.id, halves)}>拆成兩頁</button>
          ) : (
            slide.mode === "pick" &&
            !slice && (
              <button
                onClick={() => set({ mode: "distill", notes: slide.notes || slide.snapshot, body: "" })}
                title="原文移到備註，自己寫上屏要點"
              >
                改為提煉
              </button>
            )
          )}
        </div>
      )}
      <div className="canvas" ref={canvas}>
        {width > 0 && (
          <SlideView slide={slide} width={width} asset={asset} onOverflow={setOverflow} follow={p.follow} />
        )}
      </div>
      <div className="fields">
        <label>
          {slide.layout === "quote" ? "出處" : "標題"}
          <input value={slide.title} onChange={(e) => set({ title: e.target.value }, "title")} />
        </label>
        {slide.mode !== "pick" && (
          <label>
            內容
            <textarea
              rows={4}
              value={slide.body}
              placeholder={
                slide.mode === "distill" ? "用 1 至 3 條短句寫出要點，原文在備註裡" : "支援 Markdown；卡片布局中每個列表項是一張卡"
              }
              onChange={(e) => set({ body: e.target.value }, "body")}
            />
          </label>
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
        <label>
          備註
          <textarea rows={2} value={slide.notes} onChange={(e) => set({ notes: e.target.value }, "notes")} />
        </label>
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

function Drift({ store, slide, asset, link, blocks, relink, fail }: WorkspaceProps) {
  const [comparing, setComparing] = useState(false);
  const badge = link && BADGE[link.status];
  const block = link?.block != null ? blocks[link.block] : undefined;
  const second = link?.status === "split" ? blocks[link.block! + 1] : undefined;
  const now = [block?.source, second?.source].filter(Boolean).join("\n\n");
  useEffect(() => setComparing(false), [slide.id, link?.status]);
  if (!badge) return null;
  const update = (patch: Partial<Slide>) => store.update(slide.id, patch);

  return (
    <>
      <div className={`bar ${link.status === "missing" ? "danger" : "warn"}`} role="status">
        <span>{badge}。{link.status === "missing" ? "畫面保留最後的內容。" : ""}</span>
        {link.status === "missing" && (
          <>
            <button onClick={relink}>重新關聯</button>
            <button onClick={() => update(detach(slide))}>轉為獨立頁</button>
          </>
        )}
        {block && (
          <button onClick={() => setComparing(!comparing)}>{comparing ? "收起對照" : "對照"}</button>
        )}
        {link.status === "modified" && block && (
          <button onClick={() => update(adoptSource(slide, block))}>採用新原文</button>
        )}
        {second && block && (
          <button
            onClick={() =>
              store.split(slide.id, [
                adoptSource(slide, block),
                slide.mode === "distill" ? { ...distillCard(second), title: slide.title, body: "" } : adoptSource(slide, second),
              ])
            }
          >
            拆成兩頁
          </button>
        )}
        {block && <button onClick={() => update(repinSource(slide, block))}>保留目前卡片</button>}
      </div>
      {comparing && block && (
        <div className="drift-diff">
          <CompareTexts left={now} right={slide.snapshot} names={["現在的正文", "這頁採用的原文"]} asset={asset} fail={fail} />
        </div>
      )}
    </>
  );
}
