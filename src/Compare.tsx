import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Comparison } from "./api";
import { arrange, marks, NO_CHOICE, type Choice, type Mode } from "./arrange";
import { renderMarkdown, type Asset } from "./render";

type Props = {
  data: Comparison;
  names: [string, string];
  asset: Asset;
  /** 省略代表只供閱讀 */
  edit?: { choice: Choice; set: (c: Choice) => void } & Mode;
  /** 內容是已整理好的文字，不當 Markdown 處理 */
  plain?: boolean;
  children?: ReactNode;
};

const Text = memo(function Text({ text, asset, plain }: { text: string; asset: Asset; plain?: boolean }) {
  if (plain) return <div className="text plain">{text}</div>;
  return <div className="text" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, asset) }} />;
});

/**
 * 兩個版面並排：左邊是正文，並直接呈現套用後的樣子；右邊是拿來對照的那一份。
 * 捲動時互相跟隨，點一段會把另一邊對應的段落帶到同一高度。
 */
export function Panes({ data, names, asset, edit, plain, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const leader = useRef<"left" | "right">("left");
  const [focus, setFocus] = useState<number | null>(null);
  const { left, right } = data;
  const mode = edit ?? { choice: NO_CHOICE, all: false, inline: true };
  const now = useMemo(() => arrange(data, mode.choice, mode), [data, mode.choice, mode.all, mode.inline]);
  const back = useMemo(() => {
    const m = new Map<number, number>();
    right.forEach((r, j) => r.link !== null && !m.has(r.link) && m.set(r.link, j));
    return m;
  }, [right]);
  useEffect(() => setFocus(null), [data]);

  const kind = (j: number) => (right[j].same ? "same" : right[j].link !== null ? "similar" : "only");
  const kindLeft = (i: number) => (back.has(i) ? kind(back.get(i)!) : "only");
  const count = (k: string) => right.filter((_, j) => kind(j) === k).length;
  const counts = { same: count("same"), similar: count("similar"), right: count("only"), left: left.length - new Set(back.keys()).size };

  const pane = (side: "left" | "right") => box.current!.querySelector<HTMLElement>(`.pane.${side}`)!;
  const find = (side: "left" | "right", n: number) => pane(side).querySelector<HTMLElement>(`[data-${side}="${n}"]`);

  // 改寫過的段落標出不同的字；不改動 DOM，因此粗體、連結照常顯示
  useLayoutEffect(() => {
    if (!CSS.highlights) return;
    const ranges: Range[][] = [[], []];
    right.forEach((r, j) => {
      if (r.same || r.link === null) return;
      const pair = [find("left", r.link), find("right", j)].map((e) => e?.querySelector(".text"));
      if (!pair[0] || !pair[1]) return;
      marks(pair[0].textContent!, pair[1].textContent!).forEach((parts, side) => {
        let at = 0;
        for (const [s, mark] of parts) {
          if (mark) ranges[side].push(...rangesIn(pair[side]!, at, at + s.length));
          at += s.length;
        }
      });
    });
    CSS.highlights.set("only-left", new Highlight(...ranges[0]));
    CSS.highlights.set("only-right", new Highlight(...ranges[1]));
    return () => {
      CSS.highlights.delete("only-left");
      CSS.highlights.delete("only-right");
    };
  }, [data, now, plain, asset]);

  /** 兩邊對得上的段落就是錨點，錨點之間按比例換算 */
  const follow = (from: "left" | "right") => {
    if (leader.current !== from) return;
    const to = from === "left" ? "right" : "left";
    const [a, b] = [pane(from), pane(to)];
    const eye = a.clientHeight * 0.3;
    const y = a.scrollTop + eye;
    const points: [number, number][] = [[0, 0]];
    right.forEach((r, j) => {
      if (r.link === null || r.moved) return;
      const [l, q] = [find("left", r.link), find("right", j)];
      if (l && q) points.push(from === "left" ? [l.offsetTop, q.offsetTop] : [q.offsetTop, l.offsetTop]);
    });
    points.push([a.scrollHeight, b.scrollHeight]);
    const k = Math.max(1, points.findIndex((p) => p[0] > y));
    const [p, q] = [points[k - 1], points[k]];
    b.scrollTop = p[1] + ((y - p[0]) / Math.max(1, q[0] - p[0])) * (q[1] - p[1]) - eye;
  };

  /** 指到一段，另一邊與它有關的段落一起亮起來 */
  const echo = (at: Element | null) => {
    const e = at?.closest<HTMLElement>(".passage");
    const { left: l, right: q, incoming } = e?.dataset ?? {};
    const j = q ?? incoming;
    const link = l !== undefined ? Number(l) : j !== undefined ? right[Number(j)].link : null;
    const related = new Set<Element | null>(e ? [e] : []);
    if (link !== null && back.has(link)) right.forEach((r, k) => r.link === link && related.add(find("right", k)).add(find("left", link)));
    if (incoming !== undefined) related.add(find("right", Number(incoming)));
    if (q !== undefined) related.add(box.current!.querySelector(`[data-incoming="${q}"]`));
    if (l !== undefined && !back.has(Number(l))) related.clear();
    box.current!.querySelectorAll("[data-hot]").forEach((x) => related.has(x) || x.removeAttribute("data-hot"));
    related.forEach((x) => x?.setAttribute("data-hot", ""));
  };

  const click = (side: "left" | "right", n: number, e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    if (target.closest("a")) e.preventDefault();
    if (target.closest("button") || !getSelection()?.isCollapsed) return;
    const link = side === "left" ? (back.has(n) ? n : null) : right[n].link;
    setFocus(link === focus ? null : link);
    if (link === null) return;
    const other = side === "left" ? find("right", back.get(n)!) : find("left", link);
    const rest = pane(side === "left" ? "right" : "left");
    if (other) rest.scrollTop = other.offsetTop - (e.currentTarget.offsetTop - pane(side).scrollTop);
  };

  /** 跳到右邊下一處不同 */
  const step = (by: 1 | -1) => {
    leader.current = "right";
    const p = pane("right");
    const eye = p.scrollTop + p.clientHeight * 0.3;
    const spots = right.flatMap((_, j) => (kind(j) === "same" ? [] : [find("right", j)!]));
    // 連續幾段都不同時，只停在第一段
    const heads = spots.filter((e) => !(e.previousElementSibling as HTMLElement | null)?.matches("[data-kind=only], [data-kind=similar]"));
    const next = by > 0 ? heads.find((e) => e.offsetTop > eye + 2) : heads.findLast((e) => e.offsetTop < eye - 2);
    next?.scrollIntoView({ block: "start" });
    if (next) p.scrollTop = next.offsetTop - p.clientHeight * 0.3;
  };

  const save = (drop: [number, boolean][], take: [number, boolean][]) => {
    const { choice, set } = edit!;
    const gone = new Set(choice.drop);
    drop.forEach(([i, v]) => (v ? gone.add(now.leftKeys[i]) : gone.delete(now.leftKeys[i])));
    set({ drop: [...gone], take: { ...choice.take, ...Object.fromEntries(take.map(([j, v]) => [now.rightKeys[j], v])) } });
  };
  const similar = right.flatMap((r, j) => (r.link !== null && !r.same ? [{ i: r.link, j }] : []));
  const only = right.flatMap((r, j) => (r.link === null ? [j] : []));
  /** 相似的兩段怎麼留 */
  const keep = (which: "left" | "right" | "both", pairs: typeof similar) =>
    save(pairs.map(({ i }) => [i, which === "right"]), pairs.map(({ j }) => [j, which !== "left"]));
  const kept = (i: number, j: number) => (now.dropped[i] ? (now.taken[j] ? "right" : "none") : now.taken[j] ? "both" : "left");

  return (
    <div className="panes" ref={box} onPointerOver={(e) => echo(e.target as Element)} onPointerLeave={() => echo(null)}>
      <div className="legend">
        <span data-kind="same">相同 {counts.same}</span>
        <span data-kind="similar">改寫過 {counts.similar}</span>
        <span data-kind="only">只在右邊 {counts.right}</span>
        <span>只在左邊 {counts.left}</span>
        <button disabled={!counts.similar && !counts.right} onClick={() => step(-1)}>
          上一處不同
        </button>
        <button disabled={!counts.similar && !counts.right} onClick={() => step(1)}>
          下一處不同
        </button>
        {edit && similar.length > 0 && (
          <span className="bulk" role="group" aria-label="所有改寫過的段落">
            改寫過的全部
            {(["left", "right", "both"] as const).map((w) => (
              <button key={w} aria-pressed={similar.every(({ i, j }) => kept(i, j) === w)} onClick={() => keep(w, similar)}>
                {{ left: "留左邊", right: "換成右邊", both: "都留" }[w]}
              </button>
            ))}
          </span>
        )}
        {edit && only.length > 0 && (
          <span className="bulk">
            {only.every((j) => now.taken[j]) ? (
              <button onClick={() => save([], only.map((j) => [j, false]))}>右邊獨有的都不要</button>
            ) : (
              <button onClick={() => save([], only.map((j) => [j, true]))}>右邊獨有的全部遷入</button>
            )}
          </span>
        )}
        {children}
      </div>
      <div className="names">
        <div>{names[0]}</div>
        <div>{names[1]}</div>
      </div>
      <div
        className="pane left"
        tabIndex={0}
        aria-label={names[0]}
        onPointerMove={() => (leader.current = "left")}
        onFocus={() => (leader.current = "left")}
        onScroll={() => follow("left")}
      >
        {now.items.map(({ side, index }) =>
          side === "left" ? (
            <div
              key={`l${index}`}
              className="passage"
              data-left={index}
              data-kind={kindLeft(index)}
              data-gone={now.dropped[index] || undefined}
              data-focus={focus === index || undefined}
              onClick={(e) => click("left", index, e)}
            >
              <Text text={left[index].text} asset={asset} plain={plain} />
              {edit && (
                <div className="acts quiet">
                  <button onClick={() => save([[index, !now.dropped[index]]], [])}>{now.dropped[index] ? "留下" : "刪除"}</button>
                </div>
              )}
            </div>
          ) : (
            <div key={`r${index}`} className="passage" data-incoming={index} data-kind={kind(index)}>
              <Text text={right[index].text} asset={asset} plain={plain} />
              <div className="acts quiet">
                <button onClick={() => save([], [[index, false]])}>不要</button>
              </div>
            </div>
          ),
        )}
        {!now.items.length && <p className="empty">沒有內容</p>}
      </div>
      <div
        className="pane right"
        tabIndex={0}
        aria-label={names[1]}
        onPointerMove={() => (leader.current = "right")}
        onFocus={() => (leader.current = "right")}
        onScroll={() => follow("right")}
      >
        {right.map((r, j) => (
          <div
            key={j}
            className="passage"
            data-right={j}
            data-kind={kind(j)}
            data-focus={(focus !== null && r.link === focus) || undefined}
            onClick={(e) => click("right", j, e)}
          >
            {edit && (
              <div className={`acts${now.taken[j] && r.link === null ? " quiet" : ""}`}>
                {kind(j) === "similar" &&
                  (["left", "right", "both"] as const).map((w) => (
                    <button key={w} aria-pressed={kept(r.link!, j) === w} onClick={() => keep(w, [{ i: r.link!, j }])}>
                      {{ left: "留左邊", right: "換成這段", both: "都留" }[w]}
                    </button>
                  ))}
                {kind(j) === "only" && (
                  <button className="outlined" onClick={() => save([], [[j, !now.taken[j]]])}>
                    {now.taken[j] ? "不要" : "遷入"}
                  </button>
                )}
              </div>
            )}
            <div className="body">
              <Text text={r.text} asset={asset} plain={plain} />
              {r.moved && <small>左邊在別處，點擊可對齊</small>}
            </div>
          </div>
        ))}
        {!right.length && <p className="empty">沒有內容</p>}
      </div>
    </div>
  );
}

/** 元素純文字的 [from, to) 對應的範圍 */
function rangesIn(el: Element, from: number, to: number): Range[] {
  const out: Range[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let n = walk.nextNode() as Text | null; n && at < to; n = walk.nextNode() as Text | null) {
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

type TextsProps = { left: string; right: string; names: [string, string]; asset: Asset; fail: (e: unknown) => void };

/** 直接給兩段 Markdown，只供閱讀 */
export function CompareTexts({ left, right, names, asset, fail }: TextsProps) {
  const [data, setData] = useState<Comparison | null>(null);
  useEffect(() => {
    let live = true;
    api.compare(left, right).then((r) => live && setData(r), fail);
    return () => void (live = false);
  }, [left, right]);
  return data && <Panes data={data} names={names} asset={asset} />;
}
