import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type Comparison } from "./api";
import { marks } from "./arrange";
import { compareDecks, slidesIn, type Slide } from "./deck";
import type { Editor } from "./editor";
import { plainText, renderMarkdown, type Asset } from "./render";
import { SlideView } from "./SlideView";

/** 放在旁邊參考的一份內容：某個歷史版本，或匯入時和正文相近的舊稿 */
export type Reference = {
  id: string;
  name: string;
  text: string;
  /** 只有歷史版本才有投影片 */
  slides?: string | null;
  /** 還沒進到專案裡的圖片，用到時才寫入 */
  images?: Map<string, Blob>;
};

type Props = {
  item: Reference;
  view: "doc" | "slides";
  editor: Editor;
  /** 目前的投影片內容與選中的頁 */
  deck: string;
  current: number;
  select: (page: number) => void;
  asset: Asset;
  fail: (e: unknown) => void;
};

const Text = memo(function Text({ text, asset }: { text: string; asset: Asset }) {
  return <div className="text" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, asset) }} />;
});

/** 投影片直接給看頁面；備註不在畫面上，有變動時才附上 */
const Page = memo(function Page({ slide, asset, notes }: { slide: Slide; asset: Asset; notes: boolean }) {
  return (
    <>
      <SlideView slide={slide} width={228} asset={asset} />
      {notes && slide.notes && <p>{slide.notes}</p>}
    </>
  );
});

/** 看完刪掉的段落。只是不再顯示，檔案與歷史都不動；切換分頁再回來仍然記得。 */
const cleared = new Map<string, number[]>();

/**
 * 正文旁邊的參考欄。左邊始終是正在寫的內容，這裡隨著它的改動即時變化：
 * 已經寫進正文的退淡，寫法不同的淡色，正文沒有的實色。看完的可以刪掉，也可以放著不管。
 */
export function Beside({ item, view, editor, deck, current, select, asset, fail }: Props) {
  const doc = view === "doc";
  const pane = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<{ text: string; data: Comparison } | null>(null);
  const pages = useMemo(() => (doc ? null : compareDecks(deck, item.slides ?? "")), [doc, deck, item]);
  const then = useMemo(() => (doc ? [] : slidesIn(item.slides ?? "")), [doc, item]);
  const data = doc ? live?.data : pages!;
  const right = data?.right ?? [];

  const key = `${item.id}:${view}`;
  const [gone, setGone] = useState<number[]>(() => cleared.get(key) ?? []);
  const keep = (next: number[]) => {
    cleared.set(key, next);
    setGone(next);
    pane.current!.focus({ preventScroll: true });
  };

  /** 滑鼠指著的，或游標所在的左邊段落 */
  const [over, setOver] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const hot = over ?? (doc ? cursor : current);

  const find = (j: number) => pane.current?.querySelector<HTMLElement>(`[data-index="${j}"]`) ?? null;

  // 正文一改就重新比對
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    let timer = 0;
    const run = () => {
      const text = editor.text();
      api.compare(text, item.text).then((data) => alive && editor.text() === text && setLive({ text, data }), fail);
    };
    const off = editor.watch((edited) => {
      if (!edited) return;
      clearTimeout(timer);
      timer = window.setTimeout(run, 150);
    });
    run();
    return () => {
      alive = false;
      clearTimeout(timer);
      off();
      editor.relate([]);
    };
  }, [doc, editor, item, fail]);

  // 游標走到哪一段，右邊對應的段落就亮起來，不在畫面裡就捲過去
  useEffect(() => {
    if (!doc || !live) return;
    const locate = () => {
      const line = editor.line();
      const i = live.data.left.findIndex((p) => p.start <= line && line <= p.end);
      setCursor(i < 0 ? null : i);
    };
    locate();
    return editor.watch((edited) => !edited && locate());
  }, [doc, editor, live]);
  useEffect(() => {
    if (cursor === null) return;
    const e = find(right.findIndex((r, j) => r.link === cursor && !gone.includes(j)));
    const p = pane.current!;
    if (e && (e.offsetTop + 40 > p.scrollTop + p.clientHeight || e.offsetTop + e.offsetHeight < p.scrollTop + 40))
      p.scrollTop = e.offsetTop - p.clientHeight * 0.3;
  }, [cursor]);

  // 左邊的顏色
  const cache = useRef(new Map<string, [number, number][][]>());
  const differing = (a: string, b: string) => {
    const k = `${a}\u0000${b}`;
    if (!cache.current.has(k)) {
      if (cache.current.size > 400) cache.current.clear();
      cache.current.set(
        k,
        marks(a, b).map((parts) => {
          let at = 0;
          return parts.flatMap(([s, mark]): [number, number][] => ((at += s.length), mark ? [[at - s.length, at]] : []));
        }),
      );
    }
    return cache.current.get(k)!;
  };
  useEffect(() => {
    if (!doc || !live || editor.text() !== live.text) return;
    const { left } = live.data;
    editor.relate(
      right.flatMap((r, j) => {
        if (r.link === null || gone.includes(j)) return [];
        const { start, end, text } = left[r.link];
        return [{ id: r.link, start, end, differs: r.same ? null : differing(text, r.text)[0] }];
      }),
    );
  }, [doc, editor, live, gone]);
  useEffect(() => {
    if (doc) editor.light(hot);
  }, [doc, editor, hot, live]);

  // 右邊不同的字；不改動 DOM，因此粗體、連結照常顯示
  useLayoutEffect(() => {
    if (!doc || !data || typeof CSS === "undefined" || !CSS.highlights) return;
    const ranges = right.flatMap((r, j) => {
      const e = r.link !== null && !r.same && find(j)?.querySelector(".text");
      if (!e) return [];
      return differing(plainText(data.left[r.link!].text), e.textContent!)[1].flatMap(([a, b]) => rangesIn(e, a, b));
    });
    CSS.highlights.set("differs", new Highlight(...ranges));
    return () => void CSS.highlights.delete("differs");
  }, [data, gone, asset]);

  // 兩邊一起捲：對得上的段落是錨點，錨點之間按比例換算
  useEffect(() => {
    if (!doc || !live) return;
    const [a, b] = [editor.scroller, pane.current!];
    let leader: Element | null = null;
    const lead = (e: Event) => (leader = e.currentTarget as Element);
    const follow = (e: Event) => {
      const from = e.currentTarget as HTMLElement;
      if (leader !== from) return;
      const to = from === a ? b : a;
      const eye = from.clientHeight * 0.3;
      const y = from.scrollTop + eye;
      const points: [number, number][] = [[0, 0]];
      right.forEach((r, j) => {
        const e = r.link !== null && !r.moved && find(j);
        if (!e) return;
        const at = [editor.top(live.data.left[r.link!].start), e.offsetTop];
        points.push(from === a ? [at[0], at[1]] : [at[1], at[0]]);
      });
      points.push([from.scrollHeight, to.scrollHeight]);
      const k = Math.max(1, points.findIndex((p) => p[0] > y));
      const [p, q] = [points[k - 1], points[k]];
      to.scrollTop = p[1] + ((y - p[0]) / Math.max(1, q[0] - p[0])) * (q[1] - p[1]) - eye;
    };
    for (const e of [a, b]) {
      e.addEventListener("wheel", lead, { passive: true });
      e.addEventListener("pointerdown", lead);
      e.addEventListener("scroll", follow);
    }
    return () => {
      for (const e of [a, b]) {
        e.removeEventListener("wheel", lead);
        e.removeEventListener("pointerdown", lead);
        e.removeEventListener("scroll", follow);
      }
    };
  }, [doc, editor, live, gone]);

  /** 把這段抄進正文，接在它對應或前一段的後面；正文原有的字一個都不動 */
  const insert = async (j: number) => {
    let { text } = right[j];
    for (const [path, image] of item.images ?? []) {
      if (!text.includes(path)) continue;
      text = text.replaceAll(path, await api.importBytes(new Uint8Array(await image.arrayBuffer())));
    }
    const now = editor.text();
    const { left, right: there } = now === live!.text ? live!.data : await api.compare(now, item.text);
    const before = there.slice(0, j + 1).findLast((r) => r.link !== null && !r.moved);
    const after = there.slice(j).find((r) => r.link !== null && !r.moved);
    const own = there[j].link;
    if (own !== null) editor.insert(left[own].end, text);
    else if (before) editor.insert(left[before.link!].end, text);
    else if (after) editor.insert(left[after.link!].start - 1, text);
    else editor.insert(Infinity, text);
  };

  const touch = (j: number) => {
    const { link } = right[j];
    if (link === null || !getSelection()?.isCollapsed) return;
    if (!doc) return select(link);
    const e = find(j)!;
    editor.scroller.scrollTop = editor.top(data!.left[link].start) - (e.offsetTop - pane.current!.scrollTop);
  };

  return (
    <div
      className="passages"
      ref={pane}
      tabIndex={-1}
      onPointerLeave={() => setOver(null)}
      onKeyDown={(e) => {
        if (e.key.toLowerCase() !== "z" || e.shiftKey || !(e.metaKey || e.ctrlKey)) return;
        e.preventDefault();
        e.stopPropagation();
        if (gone.length) keep(gone.slice(0, -1));
      }}
    >
      {right.map((r, j) =>
        gone.includes(j) ? null : (
          <div
            key={j}
            className="passage"
            data-index={j}
            data-kind={r.same ? "same" : r.link !== null ? "similar" : "only"}
            data-hot={(r.link !== null && r.link === hot) || undefined}
            onPointerEnter={() => setOver(r.link)}
            onClick={(e) => {
              if ((e.target as Element).closest("a")) e.preventDefault();
              if (!(e.target as Element).closest("button")) touch(j);
            }}
          >
            {doc && !r.same && (
              <button className="take" aria-label="抄進正文" title="抄進正文" onClick={() => void insert(j).catch(fail)}>
                ←
              </button>
            )}
            {doc ? <Text text={r.text} asset={asset} /> : <Page slide={then[j]} asset={asset} notes={!r.same} />}
            <button className="clear" aria-label="刪除" title="刪除" onClick={() => keep([...gone, j])}>
              ✕
            </button>
          </div>
        ),
      )}
    </div>
  );
}

/** 參考內容裡的圖片：還沒進專案的先用暫時網址顯示 */
export function useImages(images: Map<string, Blob> | undefined, asset: Asset): Asset {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const made = new Map([...(images ?? [])].map(([path, blob]) => [path, URL.createObjectURL(blob)]));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [images]);
  return useCallback((href) => urls.get(href) ?? asset(href), [urls, asset]);
}

/** 元素純文字的 [from, to) 對應的範圍 */
function rangesIn(el: Element, from: number, to: number): Range[] {
  const out: Range[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let n = walk.nextNode() as globalThis.Text | null; n && at < to; n = walk.nextNode() as globalThis.Text | null) {
    const [a, b] = [Math.max(from, at), Math.min(to, at + n.length)];
    if (a < b) {
      const r = document.createRange();
      r.setStart(n, a - at);
      r.setEnd(n, b - at);
      out.push(r);
    }
    at += n.length;
  }
  return out;
}

/** 兩段文字的色塊，點哪塊就用哪塊 */
export function Pair({ left, right, names, choose }: { left: string; right: string; names: [string, string]; choose: (side: 0 | 1) => void }) {
  const parts = useMemo(() => marks(left, right), [left, right]);
  return (
    <div className="pair">
      {parts.map((side, n) => (
        <button key={n} data-tone={n ? "theirs" : "mine"} aria-label={names[n]} title={names[n]} onClick={() => choose(n as 0 | 1)}>
          {side.map(([text, mark], i) => (mark ? <mark key={i}>{text}</mark> : text))}
        </button>
      ))}
    </div>
  );
}
