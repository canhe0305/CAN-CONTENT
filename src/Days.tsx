import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, assetUrl } from "./api";
import { useDrag } from "./drag";
import type { Editor } from "./editor";
import { Round } from "./Mini";
import { plainText, renderMarkdown, tokenize } from "./render";
import { chunksOf, MARK, useToday, type Keep } from "./today";

type Props = Keep & {
  editor: Editor;
  revision: number;
  open: () => void;
  round: () => void;
  fail: (e: unknown) => void;
};
type Piece = { key?: string; raw: string; /** 這一段是日期 */ date?: string };
/** 一次畫這麼多段 */
const STEP = 40;

const asset = (href: string) => assetUrl(`~daily/${href.replace(/^\.\//, "")}`, () => 0);

/**
 * 正文旁邊的 Daily：一份一直往下接的文件，打開就在最新的地方，接著寫。
 * 丟進來、貼上都接在最後；拖進正文是抄一份過去，Daily 裡的不動
 */
export function Days({ editor, revision, open, round, add, back, clear, fail }: Props) {
  const mark = useRef<HTMLDivElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const { text, draft, busy, problem, last, over, undo, empty, catches, field } = useToday({ add, back, clear }, revision);

  const put = async (text: string, line: number) => {
    const doc = editor.text();
    for (const path of new Set(text.match(/_assets\/[^)\s"'<>]+/g))) text = text.replaceAll(path, await api.dailyUse(path));
    // 存圖片的時候正文又變了，就放到游標那裡
    editor.insert(editor.text() === doc ? line : editor.here(), text);
  };
  const grab = useDrag<string>({
    pane: () => editor.scroller,
    spot: (e, y) => {
      const at = e?.closest(".editor") ? editor.gap(y) : null;
      const el = mark.current!;
      el.hidden = !at;
      if (at) Object.assign(el.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${at.y}px` });
      return at && at.line;
    },
    over: (what) => what || (mark.current!.hidden = true),
    drop: (what, at) => typeof at === "number" && void put(what, at).catch(fail),
  });

  // 一直往下接會很長：只解析、只畫最新的，往上捲才補更早的
  const [want, setWant] = useState(STEP);
  const chunks = useMemo(() => chunksOf(text.replace(/^# .*\n*/, "")), [text]);
  const made = useRef(new Map<string, Piece[]>());
  const { pieces, from } = useMemo(() => {
    const kept = new Map<string, Piece[]>();
    let out: Piece[] = [];
    let from = chunks.length;
    while (from && out.length < want) {
      const chunk = chunks[--from];
      const list = made.current.get(chunk) ?? tokenize(chunk).map((t): Piece => {
        const raw = t.raw.trim();
        const d = MARK.exec(raw);
        return { raw, date: d ? `${+d[1] === new Date().getFullYear() ? "" : `${d[1]} 年 `}${d[2]} 月 ${d[3]} 日` : undefined };
      });
      kept.set(chunk, list);
      out = [...list.map((p, k) => ({ ...p, key: `${from}:${k}` })), ...out];
    }
    made.current = kept;
    return { pieces: out, from };
  }, [chunks, want]);
  /** 從這個日期到下一個日期之前 */
  const under = (i: number) => {
    const next = pieces.findIndex((p, k) => k > i && p.date);
    return pieces.slice(i + 1, next < 0 ? undefined : next).map((p) => p.raw).join("\n\n");
  };

  const end = useRef(true);
  const was = useRef({ height: 0, from: 0 });
  const settle = useCallback(() => {
    const el = shelf.current!;
    if (end.current) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => void (last && ((end.current = true), settle())), [last, settle]);
  useLayoutEffect(() => {
    const el = shelf.current!;
    if (end.current) settle();
    else if (from < was.current.from) el.scrollTop += el.scrollHeight - was.current.height;
    was.current = { height: el.scrollHeight, from };
  }, [pieces, from, settle]);
  useEffect(() => {
    const el = shelf.current!;
    el.addEventListener("load", settle, true);
    return () => el.removeEventListener("load", settle, true);
  }, [settle]);

  return (
    <aside className="beside days" aria-label="Daily" tabIndex={-1} data-over={over || undefined} {...catches}>
      <div className="page-name">
        <button onClick={open}>打開</button>
        {pieces.length > 0 && <button onClick={empty}>清空</button>}
        <span />
        <Round round={round} />
      </div>
      <div className="passages" ref={shelf} onScroll={(e) => {
        const el = e.currentTarget;
        end.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        if (from && el.scrollTop < 800) setWant(pieces.length + STEP);
      }}>
        {pieces.map((p, i) => {
          if (p.date)
            return <div key={p.key} className="day" onPointerDown={(e) => under(i) && grab(e, under(i), p.date!)}>{p.date}</div>;
          return (
            <div key={p.key} className="passage" data-kind="only" onPointerDown={(e) => !(e.target as Element).closest("button") && grab(e, p.raw, plainText(p.raw) || "圖片")}>
              <button className="take" aria-label="放進正文" title="放進正文" onClick={() => void put(p.raw, editor.here()).catch(fail)}>←</button>
              <Text raw={p.raw} />
            </div>
          );
        })}
      </div>
      {problem && <p role="status">{problem}</p>}
      <footer>
        <textarea {...field} data-busy={busy || undefined} />
        {last && !draft && <button onClick={() => void undo()}>收回</button>}
      </footer>
      <div className="landing" ref={mark} hidden />
    </aside>
  );
}

/** 沒變的段落不重新轉換 */
const Text = memo(function Text({ raw }: { raw: string }) {
  const html = useMemo(() => ({ __html: renderMarkdown(raw, asset) }), [raw]);
  return <div className="text prose" onClick={(e) => (e.target as Element).closest("a") && e.preventDefault()} onDragStart={(e) => e.preventDefault()} dangerouslySetInnerHTML={html} />;
});
