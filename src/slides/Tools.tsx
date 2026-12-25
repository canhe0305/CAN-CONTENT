import { useState, type ReactNode, type RefObject } from "react";
import type { Block, Link } from "../shared/api";
import { say } from "../shared/language";
import { Pair } from "../shared/Pair";
import { plainText, type Asset } from "../shared/render";
import { addImages, adoptBoth, adoptPart, adoptSource, detach, distillCard, keepPart, mediaOf, repinSource, shownPart, sliceInfo, type Change, type DeckStore, type Layout, type Slide } from "./deck";
import type { Adder } from "./Pieces";

const DENSITY = { S: "small", M: "medium", L: "large" } as const;
const LAYOUT = { cover: "cover", text: "textOnly", split: "split", grid: "grid", quote: "quote" } as const;
/** 原文怎麼了；沒事就沒有 */
export const news = (status?: Link["status"]) => (status === "modified" ? say.sourceModified : status === "split" ? say.sourceSplit : status === "missing" ? say.sourceMissing : undefined);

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

type ToolsProps = {
  store: DeckStore;
  slide: Slide;
  link?: Link;
  /** 後來放進這一頁、原文又改過的段落 */
  changes: Change[];
  blocks: Block[];
  asset: Asset;
  pickImages: () => Promise<string[]>;
  adder: RefObject<Adder | null>;
  relinking: boolean;
  relink: () => void;
  fail: (e: unknown) => void;
};

/** 目前這頁下方的文字與版面 */
export function Tools(p: ToolsProps) {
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
      {p.changes.map((c) => (
        <Pair
          key={slide.parts!.indexOf(c.part)}
          left={plainText(shownPart(slide, c.part))}
          right={c.to.map((b) => plainText(b.source)).join("\n\n")}
          names={[say.keepSlide, say.takeNew]}
          choose={(n) => set((n ? adoptPart : keepPart)(slide, c))}
        />
      ))}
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
  const both = second && adoptBoth(slide, block, second);
  const adopt = () => {
    if (!second || both) return update(both || adoptSource(slide, block));
    store.split(slide.id, [
      adoptSource(slide, block),
      slide.mode === "distill" ? { ...distillCard(second), title: slide.title, body: "" } : adoptSource(slide, second),
    ]);
  };
  return (
    <Pair
      left={plainText(slide.snapshot)}
      right={[block, second].flatMap((b) => (b ? [plainText(b.source)] : [])).join("\n\n")}
      names={[say.keepSlide, second && !both ? say.takeNewSplit : say.takeNew]}
      choose={(n) => (n ? adopt() : update(repinSource(slide, block)))}
    />
  );
}
