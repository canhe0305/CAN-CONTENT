import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type Comparison } from "../shared/api";
import { marks } from "../shared/arrange";
import { useBonds } from "../editor/bonds";
import { compareDecks, slidesIn, type Slide } from "../slides/deck";
import type { Editor } from "../editor/editor";
import { glide } from "../shared/glide";
import { plainText, renderMarkdown, tokenize, type Asset } from "../shared/render";
import { SlideView } from "../slides/SlideView";
import { say, useLanguage } from "../shared/language";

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
  /** 目前的投影片內容 */
  deck: string;
  asset: Asset;
  /** 這是別的程式改動之前的內容：只列出改過的地方，← 就換回原本那段 */
  before?: boolean;
  /** 一打開就到第一個不同的地方 */
  lead?: boolean;
  /** 改之前的和現在又一樣了，沒有東西可看 */
  same?: () => void;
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

/** 參考內容抄進正文前，把它用到的圖片寫進專案 */
export async function bring(text: string, images: Reference["images"]): Promise<string> {
  for (const [path, image] of images ?? [])
    if (text.includes(path)) text = text.replaceAll(path, await api.importBytes(new Uint8Array(await image.arrayBuffer())));
  return text;
}

/** 看完刪掉的段落。只是不再顯示，檔案與歷史都不動；切換分頁再回來仍然記得。 */
const cleared = new Map<string, number[]>();

/**
 * 正文旁邊的參考欄。左邊始終是正在寫的內容，這裡隨著它的改動即時變化。
 * 只有兩條規則：連在一起的就是對應的；紅字就是不同的字。整段都是新的或幾乎重寫的，墨色保持深黑。看完的可以刪掉，也可以放著不管。
 */
export function Beside({ item, view, editor, deck, asset, before, lead, same, fail }: Props) {
  const speaking = useLanguage();
  const doc = view === "doc";
  const pane = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<{ text: string; data: Comparison } | null>(null);
  const pages = useMemo(() => (doc ? null : compareDecks(deck, item.slides ?? "")), [doc, deck, item]);
  const then = useMemo(() => (doc ? [] : slidesIn(item.slides ?? "")), [doc, item]);
  const data = doc ? live?.data : pages!;
  const right = data?.right ?? [];
  /** 後來才有的段落（正文或頁的序號），依順序插在右邊各段之間；key 是它前面那一段 */
  const added = useMemo(() => {
    const out = new Map<number, number[]>();
    if (!before || !data) return out;
    const linked = new Map(data.right.flatMap((r, j) => (r.link === null ? [] : [[r.link, j] as const])));
    let after = -1;
    data.left.forEach((_, i) => (linked.has(i) ? (after = linked.get(i)!) : out.set(after, [...(out.get(after) ?? []), i])));
    return out;
  }, [before, data]);
  const settled = before && item.slides === undefined && !!live && !added.size && live.data.right.every((r) => r.same);
  useEffect(() => {
    if (settled && editor.text() === live!.text) same?.();
  }, [settled]);
  const now = useMemo(() => (doc || !before ? [] : slidesIn(deck)), [doc, before, deck]);

  /** 還在比對時先給看開頭幾段，不留白 */
  const opening = useMemo(
    () => (!doc || before || live ? [] : tokenize(item.text.slice(0, 6000)).filter((t) => t.type !== "space" && t.type !== "def").slice(0, 30).map((t) => t.raw)),
    [doc, before, live === null, item],
  );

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
  // 名字在頂欄，正文裡沒有這一段，游標不算在它上面
  const named = doc && cursor === 0 && /^\s*# /.test(live?.text ?? "");
  const hot = over ?? (named ? null : cursor);

  // 只換標記，不必把每一段重畫一次
  useLayoutEffect(() => {
    if (hot === null) return;
    const on = pane.current!.querySelectorAll<HTMLElement>(`[data-link="${hot}"]`);
    on.forEach((e) => (e.dataset.hot = ""));
    return () => on.forEach((e) => delete e.dataset.hot);
  });

  const find = (j: number) => pane.current?.querySelector<HTMLElement>(`[data-index="${j}"]`) ?? null;
  /** 後來才有的那些，收起時記成負數 */
  const mark = (i: number) => -1 - i;

  // 一打開就帶到第一處改動
  const led = useRef(false);
  const middle = (r: DOMRect) => (r.top + r.bottom) / 2;
  /** 右邊這一段滑到正中，太長的從頭看起；正文對應的那段跟到同一高度 */
  const go = (j: number, link = live?.data.right[j]?.link ?? null) => {
    glide(pane.current!, () => {
      const [box, area] = [find(j)?.getBoundingClientRect(), pane.current?.getBoundingClientRect()];
      return box && area ? box.top - Math.max(middle(area) - box.height / 2, area.top + 24) : 0;
    });
    const p = doc && link !== null ? live?.data.left[link] : null;
    if (!p || editor.text() !== live!.text) return;
    glide(editor.scroller, () => {
      const box = find(j)?.getBoundingClientRect();
      return box && editor.text() === live!.text ? editor.away(p.start, p.end, middle(box)) : 0;
    });
  };
  /** 右邊這一段滑到和正文第 i 段同一高度 */
  const level = (j: number, i: number) =>
    glide(pane.current!, () => {
      const box = find(j)?.getBoundingClientRect();
      const p = live!.data.left[i];
      return box && p && editor.text() === live!.text ? -editor.away(p.start, p.end, middle(box)) : 0;
    });
  /** 內容自己滑到游標底下不算；游標真的動了才算 */
  const resting = useRef("");
  const hover = (e: React.PointerEvent, link: number | null) => {
    const at = `${e.screenX},${e.screenY}`;
    if (at === resting.current) return;
    resting.current = "";
    setOver(link);
  };

  useEffect(() => {
    if (!(before || lead) || !live || led.current) return;
    led.current = true;
    const { left, right } = live.data;
    if (!before) {
      // 還在開頭就看第一處改動；已經寫到某處就讓右邊過來，正在寫的這邊不動
      const line = editor.watching();
      const i = line === null ? -1 : left.findIndex((p) => p.start <= line && line <= p.end);
      const j = right.findIndex((r) => (i < 0 ? !r.same : r.link === i));
      if (i < 0 && j >= 0) go(j);
      else if (i >= 0) level(j >= 0 ? j : mark(i), i);
      return;
    }
    const same = new Set(right.flatMap((r) => (r.same && r.link !== null ? [r.link] : [])));
    const first = left.findIndex((_, i) => !same.has(i));
    // 正在看別處就不帶走；按右邊的任何一段才過去
    if (first >= 0 && editor.watching() === null) editor.show(left[first].start);
  }, [before, live, editor]);

  // 正文一改就重新比對
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    let timer = 0;
    const run = () => {
      const text = editor.text();
      api.compare(text, item.text).then((data) => alive && editor.text() === text && startTransition(() => setLive({ text, data })), fail);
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

  // 游標走到哪一段，右邊對應的段落就亮起來，滑到同一高度；正在寫的這邊不動
  useEffect(() => {
    if (!doc || !live) return;
    const locate = () => {
      const line = editor.line();
      const i = live.data.left.findIndex((p) => p.start <= line && line <= p.end);
      setCursor(i < 0 ? null : i);
      return i;
    };
    let last = locate();
    return editor.watch((edited) => {
      if (edited) return;
      const i = locate();
      if (i === last) return;
      last = i;
      const j = i < 0 ? -1 : live.data.right.findIndex((r) => r.link === i);
      if (i >= 0) level(j >= 0 ? j : mark(i), i);
    });
  }, [doc, editor, live]);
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
  /** 大半都不同時逐字標示只會滿版紅，看不出重點 */
  const rewritten = (a: string, b: string) =>
    differing(a, b).flat().reduce((n, [from, to]) => n + to - from, 0) > (a.length + b.length) / 2;
  useEffect(() => {
    if (!doc || !live || editor.text() !== live.text) return;
    const { left } = live.data;
    editor.relate([
      ...[...added.values()].flat().flatMap((i) => (gone.includes(mark(i)) ? [] : [{ id: i, start: left[i].start, end: left[i].end, differs: [[0, left[i].text.length]] as [number, number][] }])),
      ...right.flatMap((r, j) => {
        if (r.link === null || gone.includes(j) || (before && r.same)) return [];
        const { start, end, text } = left[r.link];
        return [{ id: r.link, start, end, differs: r.same ? null : rewritten(text, r.text) ? [] : differing(text, r.text)[0] }];
      }),
    ]);
  }, [doc, editor, live, gone]);
  useEffect(() => {
    if (doc) editor.light(hot, over !== null);
  }, [doc, editor, hot, over, live]);

  // 右邊不同的字；不改動 DOM，因此粗體、連結照常顯示
  useLayoutEffect(() => {
    if (!doc || !data || typeof CSS === "undefined" || !CSS.highlights) return;
    const all = new Map([...pane.current!.children].map((e) => [(e as HTMLElement).dataset.index, e]));
    const ranges = right.flatMap((r, j) => {
      const e = r.link !== null && !r.same && all.get(String(j))?.querySelector(".text");
      if (!e || rewritten(data.left[r.link!].text, r.text)) return [];
      return differing(plainText(data.left[r.link!].text), e.textContent!)[1].flatMap(([a, b]) => rangesIn(e, a, b));
    });
    CSS.highlights.set("differs", new Highlight(...ranges));
    return () => void CSS.highlights.delete("differs");
  }, [data, gone, asset]);

  const bonds = useBonds({
    editor,
    pane,
    hot,
    targets: (p) => (doc ? right.flatMap((r, j) => (r.link === p.id ? [find(j)] : [])).concat(find(mark(p.id))) : []),
    deps: [live, gone, asset],
  });

  /** 把這段抄進正文，接在它對應或前一段的後面；正文原有的字一個都不動 */
  const insert = async (j: number) => {
    const text = await bring(right[j].text, item.images);
    const now = editor.text();
    const { left, right: there } = now === live!.text ? live!.data : await api.compare(now, item.text);
    const above = there.slice(0, j + 1).findLast((r) => r.link !== null && !r.moved);
    const after = there.slice(j).find((r) => r.link !== null && !r.moved);
    const own = there[j].link;
    if (before && own !== null) editor.swap(left[own].start, left[own].end, text);
    else if (own !== null) editor.insert(left[own].end, text);
    else if (above) editor.insert(left[above.link!].end, text);
    else if (after) editor.insert(left[after.link!].start - 1, text);
    else editor.insert(Infinity, text);
    editor.focus();
  };

  /** 後來才有的段落 */
  const extra = (after: number) =>
    (added.get(after) ?? []).map((i) =>
      gone.includes(mark(i)) ? null : (
        <div
          key={`+${i}`}
          className="passage"
          data-index={mark(i)}
          data-kind={doc ? "added" : "only"}
          data-link={doc ? i : undefined}
          onPointerMove={(e) => doc && hover(e, i)}
          onClick={(e) => !(e.target as Element).closest("button") && touch(e, mark(i), i)}
        >
          {doc && (
            <button className="take" aria-label={say.dropAdded} title={say.dropAdded} onClick={() => editor.text() === live!.text && (editor.swap(data!.left[i].start, data!.left[i].end, ""), editor.focus())}>
              ←
            </button>
          )}
          {doc ? <div className="text">＋ {plainText(data!.left[i].text)}</div> : <Page slide={now[i]} asset={asset} notes />}
          <button className="clear" aria-label={say.delete} title={say.delete} onClick={() => keep([...gone, mark(i)])}>
            ✕
          </button>
        </div>
      ),
    );

  const touch = (e: React.MouseEvent, j: number, link: number | null) => {
    if (!getSelection()?.isCollapsed) return;
    resting.current = `${e.screenX},${e.screenY}`;
    if (doc) setOver(link);
    go(j, link);
  };

  // 游標換一段時內容沒變，三千段也不重畫
  const list = useMemo(
    () => [
      extra(-1),
      ...right.map((r, j) => [
        gone.includes(j) || (before && r.same) ? null : (
          <div
            key={j}
            className="passage"
            data-index={j}
            data-kind={r.same ? "same" : r.link !== null ? "similar" : "only"}
            data-rewritten={(doc && r.link !== null && !r.same && rewritten(data!.left[r.link].text, r.text)) || undefined}
            data-link={r.link ?? undefined}
            onPointerMove={(e) => hover(e, r.link)}
            onClick={(e) => {
              if ((e.target as Element).closest("a")) e.preventDefault();
              if (!(e.target as Element).closest("button")) touch(e, j, r.link);
            }}
          >
            {doc && !r.same && (
              <button className="take" aria-label={before ? say.putBack : say.copyToText} title={before ? say.putBack : say.copyToText} onClick={() => void insert(j).catch(fail)}>
                ←
              </button>
            )}
            {doc ? <Text text={r.text} asset={asset} /> : <Page slide={then[j]} asset={asset} notes={!r.same} />}
            <button className="clear" aria-label={say.delete} title={say.delete} onClick={() => keep([...gone, j])}>
              ✕
            </button>
          </div>
        ),
        ...extra(j),
      ]),
    ],
    [live, data, gone, added, item, asset, before, doc, editor, now, then, speaking],
  );

  return (
    <>
    <svg className="bonds" ref={bonds} aria-hidden />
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
      {opening.map((text, i) => (
        <div key={`o${i}`} className="passage" data-kind="same">
          <Text text={text} asset={asset} />
        </div>
      ))}
      {list}
    </div>
    </>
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
